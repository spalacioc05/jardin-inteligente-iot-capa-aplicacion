"""Protocolo serial bidireccional v1 (lado aplicación): CRC, análisis, órdenes, confirmaciones, latido y seguridad.

Ningún puerto real: un «firmware» falso responde a las líneas que el adaptador escribe. El contrato es
contracts/serial-bidireccional.md.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import threading
import time
from datetime import timedelta
from uuid import uuid4

import pytest

from app.domain.models import CommandKind, DeviceCommand, Reason, utcnow
from app.infrastructure.adapters import serial_protocol as sp
from app.infrastructure.adapters.base import AdapterError
from app.infrastructure.adapters.serial_usb_adapter import FrameAssembler, SerialUsbAdapter
from tests.conftest import make_settings
from tests.test_serial_usb import FULL, Sink, block

BOOT = "a1b2c3d4"
CAPS = {
    "v": 1, "t": "caps", "dev": "ESP32", "boot": BOOT, "seq": 2, "proto": 1, "fw": "jardin-1.1-serial",
    "cmds": ["RIEGO_MANUAL", "ILUMINACION_MANUAL", "MODO_BOMBA", "MODO_ILUMINACION"], "cfg": [],
    "limits": {"bomba_max_s": 30, "reposo_s": 5, "latido_s": 5, "ttl_max_ms": 20000},
    "ack_exec": True, "clock": False, "persist": False,
}  # fmt: skip


def tel(seq=1, boot=BOOT, **over):
    d = {
        "v": 1, "t": "tel", "dev": "ESP32", "boot": boot, "seq": seq, "up_ms": 1000,
        "distancia_tanque_cm": 3.2, "adc_suelo_crudo": 3000, "adc_suelo": 2999, "humedad_suelo": 45.2,
        "adc_luz_crudo": 1000, "adc_luz": 1010, "iluminacion_pct": 24.66, "temperatura_ambiente": 24,
        "humedad_ambiente": 60, "bomba": False, "bloqueo_tiempo": False, "iluminacion": False,
        "indicador": "VERDE", "buzzer": False, "emergencia": False,
        "modo_bomba": "AUTO", "modo_iluminacion": "AUTO", "manual_bomba_restante_s": 0, "latido_ok": False,
    }  # fmt: skip
    d.update(over)
    return d


def line(obj) -> bytes:
    return (json.dumps(obj, separators=(",", ":")) + "\n").encode()


# ------------------------------------------------------------------------------ funciones puras
def test_crc_vector_matches_contract_and_roundtrips():
    raw = sp.encode_line({"v": 1, "t": "hb"}).decode()
    assert raw == '{"v":1,"t":"hb","crc":"34493d02"}\n'
    assert sp.crc_ok(raw.strip()) is True
    assert sp.crc_ok(raw.strip().replace("34493d02", "34493d03")) is False
    assert sp.crc_ok('{"v":1,"t":"hb"}') is None  # sin crc: opcional


def test_parse_line_rejects_bad_crc_version_type_and_size():
    with pytest.raises(sp.ProtocolError, match="CRC"):
        sp.parse_line('{"v":1,"t":"hb","crc":"00000000"}')
    with pytest.raises(sp.ProtocolError, match="versión"):
        sp.parse_line('{"v":2,"t":"tel"}')
    with pytest.raises(sp.ProtocolError, match="tipo"):
        sp.parse_line('{"v":1}')
    with pytest.raises(sp.ProtocolError, match="JSON"):
        sp.parse_line('{"v":1,"t":"tel"')
    with pytest.raises(sp.ProtocolError, match="larga"):
        sp.parse_line('{"v":1,"t":"x","p":"' + "a" * 600 + '"}')
    assert sp.parse_line('{"v":1,"t":"tel"}')["t"] == "tel"


def test_tel_maps_to_telemetry_with_real_identity_and_nulls():
    d = sp.tel_to_telemetry(tel(distancia_tanque_cm=None, humedad_suelo=None), "ESP32")
    assert (
        d["sesion_arranque"] == BOOT
        and d["secuencia"] == 1
        and not d["sesion_arranque"].startswith("adp-")
    )
    assert d["distancia_tanque_cm"] is None and d["humedad_suelo"] is None  # nunca 0
    assert (
        d["modo_bomba"] == "AUTO"
        and d["transporte_fisico"] == "USB_SERIAL"
        and d["recorded_at"] is None
    )


@pytest.mark.parametrize(
    "bad",
    [
        {"boot": "XYZ"},
        {"seq": -1},
        {"seq": True},
        {"dev": "OTRO"},
        {"bomba": None},
        {"iluminacion": "ON"},
    ],
)
def test_tel_with_invalid_identity_or_actuator_state_is_rejected(bad):
    with pytest.raises(sp.ProtocolError):
        sp.tel_to_telemetry(tel(**bad), "ESP32")


def test_ack_mapping_never_invents_a_confirmation():
    cid = str(uuid4())
    assert sp.ack_to_domain({"id": cid, "r": "ACCEPTED"}) is None  # recibida ≠ ejecutada
    ok = sp.ack_to_domain({"id": cid, "r": "EXECUTED", "obs": {"bomba": True}})
    assert ok and ok.estado == "CONFIRMADO" and ok.bomba is True
    rej = sp.ack_to_domain({"id": cid, "r": "REJECTED", "why": "EMERGENCIA_TANQUE"})
    assert rej and rej.estado == "RECHAZADO" and rej.motivo == Reason.EMERGENCIA_TANQUE.value
    tech = sp.ack_to_domain({"id": cid, "r": "REJECTED", "why": "CRC_INVALIDO"})
    assert tech and tech.estado == "FALLIDO" and tech.motivo == Reason.ERROR_DE_ENVIO.value
    exp = sp.ack_to_domain({"id": cid, "r": "EXPIRED"})
    assert exp and exp.estado == "EXPIRADO"
    with pytest.raises(sp.ProtocolError):
        sp.ack_to_domain({"id": "no-uuid", "r": "EXECUTED"})
    with pytest.raises(sp.ProtocolError):
        sp.ack_to_domain({"id": cid, "r": "TAL_VEZ"})


def test_assembler_emits_json_lines_and_reports_bad_ones_without_breaking_text_blocks():
    asm = FrameAssembler()
    raw = (block(*FULL) + line(tel()).decode() + '{"v":1,"t":"tel"' + "\n" + block(*FULL)).encode()
    kinds = [(e.kind, (e.reason or "").split(":")[0]) for e in asm.feed(raw)]
    assert kinds == [("frame", ""), ("json", ""), ("discard", "json_invalido"), ("frame", "")]


# ------------------------------------------------------------------------------ adaptador + firmware falso
class FwPort:
    """Puerto del «firmware»: entrega lo que el test encola y registra lo que el adaptador escribe."""

    def __init__(self):
        self.inbox: list[bytes] = []
        self.written: list[dict] = []
        self.closed = False
        self._stop = threading.Event()
        self.on_write = None

    def feed(self, data: bytes):
        self.inbox.append(data)

    def read(self, n):
        if self.closed:
            raise OSError("cerrado")
        if self.inbox:
            return self.inbox.pop(0)
        self._stop.wait(0.01)
        return b""

    def write(self, data: bytes):
        text = data.decode().strip()
        assert sp.crc_ok(text) is True, "toda orden saliente lleva CRC válido"
        obj = json.loads(text)
        self.written.append(obj)
        if self.on_write:
            self.on_write(obj)

    def close(self):
        self.closed = True


async def until(pred, limit=3.0):
    end = asyncio.get_running_loop().time() + limit
    while not pred():
        assert asyncio.get_running_loop().time() < end, "tiempo agotado"
        await asyncio.sleep(0.01)


def cmd(kind=CommandKind.RIEGO_MANUAL, estado="ON", dur=10, ttl=15, cid=None):
    return DeviceCommand(
        command_id=cid or str(uuid4()), device_id="ESP32", comando=kind, estado=estado,
        duracion_s=dur if kind is CommandKind.RIEGO_MANUAL and estado == "ON" else None,
        expires_at=utcnow() + timedelta(seconds=ttl),
    )  # fmt: skip


async def started(tmp_path, port, **kw):
    s = make_settings(tmp_path, serial_port="/dev/fake", serial_heartbeat_s=0.5, **kw)
    a = SerialUsbAdapter("ESP32", s, opener=lambda: port)
    sink = Sink()
    sink.acks = []

    async def on_ack(ack):
        sink.acks.append(ack)

    sink.on_ack = on_ack  # type: ignore[method-assign]
    await a.start(sink)
    return a, sink


async def test_protocol_telemetry_uses_real_identity_and_ignores_redundant_text(tmp_path):
    port = FwPort()
    a, sink = await started(tmp_path, port)
    port.feed(line({"v": 1, "t": "hello", "boot": BOOT, "seq": 1, "proto": 1}))
    port.feed(line(tel(1)))
    await until(lambda: len(sink.telemetry) == 1)
    port.feed(
        block(*FULL).encode()
    )  # el bloque de texto sigue llegando: ya no se ingiere dos veces
    port.feed(line(tel(2, modo_bomba="MANUAL")))
    await until(lambda: len(sink.telemetry) == 2)
    await a.stop()
    t0, t1 = sink.telemetry
    assert t0["sesion_arranque"] == BOOT and (t0["secuencia"], t1["secuencia"]) == (1, 2)
    assert t1["modo_bomba"] == "MANUAL"
    d = a.health().details["protocol"]
    assert d["active"] and d["text_frames_ignored"] == 1 and d["modes"]["modo_bomba"] == "MANUAL"


async def test_old_firmware_text_only_never_writes_and_stays_read_only(tmp_path):
    port = FwPort()
    a, sink = await started(
        tmp_path, port, serial_commands_enabled=True
    )  # aunque se habiliten las órdenes
    port.feed(block(*FULL).encode())
    await until(lambda: len(sink.telemetry) == 1)
    await asyncio.sleep(1.2)  # más de un periodo de latido
    assert port.written == []  # sin protocolo, NUNCA se escribe
    assert a.read_only and a.supported_commands() == set()
    with pytest.raises(AdapterError) as e:
        await a.send_command(cmd())
    assert e.value.reason == "COMANDO_NO_SOPORTADO"
    await a.stop()


async def test_caps_are_negotiated_but_commands_stay_disabled_by_default(tmp_path):
    port = FwPort()
    port.on_write = lambda o: o["t"] == "caps.get" and port.feed(line(CAPS))
    a, sink = await started(tmp_path, port)  # serial_commands_enabled = False
    port.feed(line(tel(1)))
    await until(lambda: a.health().details["protocol"]["capabilities"] is not None)
    assert a.health().details["protocol"]["capabilities"]["cmds"][0] in {
        c.value for c in CommandKind
    }
    assert [w["t"] for w in port.written] == ["caps.get"]  # sólo la consulta inocua
    assert a.read_only
    with pytest.raises(AdapterError):
        await a.send_command(cmd())
    assert [w["t"] for w in port.written] == ["caps.get"]  # ninguna orden salió
    await a.stop()


async def enabled(tmp_path, caps=CAPS):
    port = FwPort()
    port.on_write = lambda o: o["t"] == "caps.get" and port.feed(line(caps))
    a, sink = await started(tmp_path, port, serial_commands_enabled=True)
    port.feed(line(tel(1)))
    await until(lambda: not a.read_only)
    return a, sink, port


async def test_command_roundtrip_accepted_then_executed_confirms_only_on_firmware_ack(tmp_path):
    a, sink, port = await enabled(tmp_path)
    c = cmd(dur=12)
    await a.send_command(c)
    sent = next(w for w in port.written if w["t"] == "cmd")
    assert sent["id"] == c.command_id and sent["k"] == "RIEGO_MANUAL" and sent["estado"] == "ON"
    assert sent["dur_s"] == 12 and 0 < sent["ttl_ms"] <= 15000 and sent["v"] == 1
    port.feed(
        line({"v": 1, "t": "ack", "boot": BOOT, "seq": 3, "id": c.command_id, "r": "ACCEPTED"})
    )
    await asyncio.sleep(0.1)
    assert sink.acks == []  # recibida ≠ ejecutada: la orden NO se confirma
    port.feed(
        line(
            {
                "v": 1,
                "t": "ack",
                "boot": BOOT,
                "seq": 4,
                "id": c.command_id,
                "r": "EXECUTED",
                "obs": {"bomba": True},
            }
        )
    )
    await until(lambda: len(sink.acks) == 1)
    assert sink.acks[0].estado == "CONFIRMADO" and sink.acks[0].bomba is True
    assert a.health().details["protocol"]["pending_commands"] == 0
    await a.stop()


async def test_firmware_rejection_is_propagated_with_its_reason(tmp_path):
    a, sink, port = await enabled(tmp_path)
    c = cmd()
    await a.send_command(c)
    port.feed(
        line(
            {
                "v": 1,
                "t": "ack",
                "boot": BOOT,
                "seq": 5,
                "id": c.command_id,
                "r": "REJECTED",
                "why": "SUELO_HUMEDO",
            }
        )
    )
    await until(lambda: len(sink.acks) == 1)
    assert (sink.acks[0].estado, sink.acks[0].motivo) == ("RECHAZADO", "SUELO_HUMEDO")
    await a.stop()


async def test_local_validation_blocks_what_the_firmware_does_not_declare_or_limits(tmp_path):
    limited = {**CAPS, "cmds": ["MODO_BOMBA", "RIEGO_MANUAL"]}
    a, _sink, port = await enabled(tmp_path, limited)
    n0 = len(port.written)
    for bad, reason in [
        (cmd(CommandKind.ILUMINACION_MANUAL, "ON"), "COMANDO_NO_SOPORTADO"),  # no declarada
        (cmd(CommandKind.RIEGO_MANUAL, "ON", dur=31), "DURACION_INVALIDA"),  # > tope del firmware
        (cmd(CommandKind.RIEGO_MANUAL, "ON", dur=0), "DURACION_INVALIDA"),
        (cmd(CommandKind.MODO_BOMBA, "TAL_VEZ"), "COMANDO_NO_SOPORTADO"),
        (cmd(ttl=0), "COMANDO_EXPIRADO"),
        (cmd(cid="no-es-uuid"), "ERROR_DE_ENVIO"),
    ]:
        with pytest.raises(AdapterError) as e:
            await a.send_command(bad)
        assert e.value.reason == reason
    assert len(port.written) == n0  # nada de esto llegó al cable
    await a.stop()


async def test_no_command_is_sent_when_the_firmware_stopped_talking(tmp_path):
    a, _s, _p = await enabled(tmp_path)
    a._clock = lambda: time.monotonic() + 1000.0  # el último `tel` quedó muy atrás
    with pytest.raises(AdapterError) as e:
        await a.send_command(cmd())
    assert e.value.reason == Reason.DISPOSITIVO_DESCONECTADO.value
    await a.stop()


async def test_heartbeat_is_sent_only_while_a_mode_is_manual(tmp_path):
    a, _s, port = await enabled(tmp_path)
    await asyncio.sleep(1.1)
    assert not [w for w in port.written if w["t"] == "hb"]  # todo en AUTO: sin latidos
    port.feed(line(tel(2, modo_iluminacion="MANUAL")))
    await until(lambda: len([w for w in port.written if w["t"] == "hb"]) >= 2, limit=4)
    port.feed(line(tel(3)))  # vuelve a AUTO
    await asyncio.sleep(0.7)
    n = len([w for w in port.written if w["t"] == "hb"])
    await asyncio.sleep(1.1)
    assert len([w for w in port.written if w["t"] == "hb"]) == n  # dejó de latir
    await a.stop()


async def test_new_boot_id_counts_a_reset_and_renegotiates_capabilities(tmp_path):
    a, sink, port = await enabled(tmp_path)
    port.on_write = lambda o: o["t"] == "caps.get" and port.feed(line({**CAPS, "boot": "deadbeef"}))
    port.feed(line(tel(2, boot="deadbeef")))
    await until(lambda: len(sink.telemetry) == 2)
    assert sink.telemetry[1]["sesion_arranque"] == "deadbeef"
    assert a.health().details["device_resets"] == 1
    await until(lambda: a.health().details["protocol"]["capabilities"] is not None)  # renegociadas
    await a.stop()


async def test_garbage_and_invalid_json_do_not_break_the_link_or_send_anything(tmp_path):
    port = FwPort()
    a, sink = await started(tmp_path, port)
    port.feed(b'\xff\xfe{"v":1,"t":"tel"\n{"v":9,"t":"tel"}\n{"v":1,"t":"hb","crc":"00000000"}\n')
    port.feed(line(tel(1)))
    await until(lambda: len(sink.telemetry) == 1)
    assert (
        a.health().invalid_messages >= 2
    )  # la línea con basura al inicio se ignora, las otras dos se cuentan
    await a.stop()
    with contextlib.suppress(Exception):
        assert all(w["t"] in {"caps.get"} for w in port.written)


async def test_send_config_is_always_rejected(tmp_path):
    a, _s, _p = await enabled(tmp_path)
    with pytest.raises(AdapterError):
        await a.send_config(1, None)  # type: ignore[arg-type]
    await a.stop()


async def test_caps_and_ack_of_other_boot_cannot_unlock_or_confirm(tmp_path):
    a, sink, port = await enabled(tmp_path)
    try:
        c = cmd()
        await a.send_command(c)
        wrong_session = {
            "v": 1,
            "t": "ack",
            "boot": "bad0cafe",
            "seq": 3,
            "id": c.command_id,
            "r": "EXECUTED",
            "obs": {"bomba": True},
        }
        port.feed(line(wrong_session))
        port.feed(line({**wrong_session, "boot": BOOT, "obs": {}}))
        await until(lambda: a.health().invalid_messages >= 1)
        assert not sink.acks
        port.on_write = None
        port.feed(line({"v": 1, "t": "hello", "boot": "deadbeef", "seq": 1, "proto": 1}))
        await until(lambda: a.read_only)
        port.feed(line(CAPS))
        port.feed(line(tel(2, boot="deadbeef")))
        await until(lambda: len(sink.telemetry) == 2)
        assert a.read_only
        assert not sink.acks
    finally:
        await a.stop()
