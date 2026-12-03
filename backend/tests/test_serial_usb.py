"""Adaptador USB serial: parser, ensamblador, reconexión, sólo lectura e integración con la ingesta.

Ninguna prueba abre un puerto real ni toca hardware: se usan tramas grabadas (anonimizadas, sin datos
personales) y puertos falsos. Tampoco hay sincronización con la nube.
"""

from __future__ import annotations

import asyncio
import threading
from pathlib import Path

import httpx
import pytest

from app.domain.models import AdapterKind, CommandKind, DeviceCommand, utcnow
from app.infrastructure.adapters import serial_usb_adapter as su
from app.infrastructure.adapters.base import AdapterError
from app.infrastructure.adapters.serial_usb_adapter import (
    FrameAssembler,
    FrameRejected,
    SerialUsbAdapter,
    parse_block,
)
from app.main import create_app
from tests.conftest import make_settings

FIXTURE = Path(__file__).parent / "fixtures" / "esp32_serial_captura_real.txt"
START = "========== JARDIN INTELIGENTE =========="
END = "======================================="


def block(*lines: str) -> str:
    return "\n".join([START, *lines, END]) + "\n"


FULL = [
    "[Tanque] 3.20 cm",
    "[Suelo] ADC=3000 | Media=2999.5 | 45.20 %",
    "[LDR] ADC=1000 | Media=1010.0 | 24.66 %",
    "[DHT11] 24 C | Humedad aire 60 %",
    "[Bomba] ON | Bloqueo por tiempo: NO",
    "[Iluminacion] ON",
    "[Indicadores] VERDE | Buzzer: OFF | Emergencia: NO",
]


def frames_of(text: str, **kw):
    asm = FrameAssembler(**kw)
    return asm.feed(text.encode())


# ------------------------------------------------------------------------------ parser
def test_real_capture_parses_every_block():
    emits = frames_of(FIXTURE.read_text(encoding="utf-8"))
    frames = [e.frame for e in emits if e.kind == "frame"]
    assert len(frames) == 6 and not [e for e in emits if e.kind == "discard"]
    for f in frames:
        d = f.data
        assert d["transporte_fisico"] == "USB_SERIAL" and d["recorded_at"] is None
        assert (
            5.0 < d["distancia_tanque_cm"] < 6.0 and d["emergencia"] is True
        )  # tanque fuera de rango seguro (real)
        assert d["indicador"] == "ROJO" and d["buzzer"] is True
        assert d["bomba"] is False and d["iluminacion"] is False and d["bloqueo_tiempo"] is False
        assert 0 <= d["humedad_suelo"] <= 100 and 0 <= d["adc_suelo_crudo"] <= 4095
        assert d["mensaje_serial"].startswith("[Tanque]")  # se conserva el texto original
        assert not f.degraded


def test_parse_full_block_maps_every_field():
    d = parse_block(FULL).data
    assert d["distancia_tanque_cm"] == 3.2
    assert (d["adc_suelo_crudo"], d["adc_suelo"], d["humedad_suelo"]) == (3000, 3000, 45.2)
    assert (d["adc_luz_crudo"], d["adc_luz"], d["iluminacion_pct"]) == (1000, 1010, 24.66)
    assert (d["temperatura_ambiente"], d["humedad_ambiente"]) == (24, 60)
    assert d["bomba"] and d["iluminacion"] and not d["buzzer"] and not d["emergencia"]
    assert d["indicador"] == "VERDE"


def test_declared_unavailable_readings_are_none_never_zero():
    lines = [
        "[Tanque] Sin lectura valida",
        "[Suelo] Lectura no disponible",
        "[LDR] Lectura no disponible",
        "[DHT11] Sin lectura valida",
        *FULL[4:],
    ]
    f = parse_block(lines)
    for k in (
        "distancia_tanque_cm", "adc_suelo", "adc_suelo_crudo", "humedad_suelo",
        "adc_luz", "adc_luz_crudo", "iluminacion_pct", "temperatura_ambiente", "humedad_ambiente",
    ):  # fmt: skip
        assert f.data[k] is None, k
    assert f.degraded == []  # «no disponible» lo declara el firmware: no es un fallo del enlace


def test_missing_or_garbled_sensor_line_is_none_and_marks_block_partial():
    garbled = ["[Tanque] 3.2#cm", FULL[1], *FULL[3:]]  # tanque ilegible, LDR ausente
    f = parse_block(garbled)
    assert f.data["distancia_tanque_cm"] is None and f.data["adc_luz"] is None
    assert f.data["humedad_suelo"] == 45.2  # lo demás se conserva
    assert sorted(f.degraded) == ["LDR", "Tanque"]


@pytest.mark.parametrize("drop", ["[Bomba]", "[Iluminacion]", "[Indicadores]"])
def test_block_without_actuator_state_is_rejected(drop):
    with pytest.raises(FrameRejected):
        parse_block(
            [ln for ln in FULL if not ln.startswith(drop)]
        )  # un actuador desconocido no es «OFF»


def test_garbled_actuator_line_and_repeated_section_are_rejected():
    with pytest.raises(FrameRejected):
        parse_block([*FULL[:4], "[Bomba] ON | Bloqueo por t", *FULL[5:]])
    with pytest.raises(FrameRejected):
        parse_block([*FULL, "[Iluminacion] OFF"])


def test_unknown_extra_lines_are_ignored():
    assert parse_block([*FULL, "[Futuro] algo nuevo", "texto suelto"]).data["bomba"] is True


# ------------------------------------------------------------------------------ ensamblador
def test_frame_split_in_arbitrary_chunks_and_crlf():
    raw = block(*FULL).replace("\n", "\r\n").encode()
    asm = FrameAssembler()
    out = []
    for i in range(0, len(raw), 7):  # trozos de 7 bytes, como un puerto lento
        out += asm.feed(raw[i : i + 7])
    assert [e.kind for e in out] == ["frame"] and out[0].frame.data["distancia_tanque_cm"] == 3.2


def test_incomplete_block_is_discarded_when_next_one_starts():
    text = START + "\n[Tanque] 3.20 cm\n[Suelo] ADC=3000 | Me\n" + block(*FULL)
    kinds = [(e.kind, e.reason) for e in frames_of(text)]
    assert kinds == [("discard", "trama_incompleta"), ("frame", None)]


def test_open_block_expires_if_never_closed():
    asm = FrameAssembler()
    asm.feed((START + "\n[Tanque] 3.20 cm\n").encode(), now=100.0)
    out = asm.tick(100.0 + su.FRAME_MAX_AGE_S + 0.1)
    assert [(e.kind, e.reason) for e in out] == [("discard", "trama_incompleta_caducada")]


def test_overlong_line_is_dropped_without_unbounded_memory():
    asm = FrameAssembler(max_line_bytes=128)
    junk = b"x" * 5000  # sin salto de línea: nunca crece el búfer por encima del límite
    out = asm.feed(START.encode() + b"\n" + junk)
    assert [e.reason for e in out] == ["linea_demasiado_larga"]
    assert len(asm._buf) <= 128
    # tras el salto de línea el flujo se recupera y el siguiente bloque completo se acepta
    out = asm.feed(b"\n" + block(*FULL).encode())
    assert [e.kind for e in out] == ["frame"]


def test_block_with_too_many_lines_is_discarded():
    text = START + "\n" + "[Tanque] 3.20 cm\n" * 40 + END + "\n"
    assert [e.reason for e in frames_of(text, max_frame_lines=24)] == ["trama_demasiado_larga"]


def test_binary_garbage_never_raises_and_does_not_produce_frames():
    asm = FrameAssembler()
    out = asm.feed(bytes(range(256)) * 20 + b"\n" + b"\xff\xfe\x00\x01" * 100 + b"\n")
    assert not [e for e in out if e.kind == "frame"]
    assert [e.kind for e in asm.feed(block(*FULL).encode())] == ["frame"]


def test_rom_boot_banner_signals_device_reset_and_drops_open_block():
    text = (
        START + "\n[Tanque] 3.20 cm\n" + "rst:0x1 (POWERON_RESET),boot:0x13 (SPI_FAST_FLASH_BOOT)\n"
    )
    kinds = [(e.kind, e.reason) for e in frames_of(text + block(*FULL))]
    assert kinds == [("discard", "reinicio_del_dispositivo"), ("reset", None), ("frame", None)]


def test_text_outside_blocks_is_ignored():
    text = "ets Jun  8 2016 00:22:57\nI (310) cpu_start: Starting scheduler\n" + block(*FULL)
    assert [e.kind for e in frames_of(text)] == ["reset", "frame"]


# ------------------------------------------------------------------------------ adaptador
class Sink:
    def __init__(self):
        self.telemetry, self.conn = [], []
        self.event = asyncio.Event()

    async def on_telemetry(self, raw):
        self.telemetry.append(dict(raw))
        self.event.set()

    async def on_event(self, e): ...
    async def on_ack(self, a): ...
    async def on_config_state(self, *a, **k): ...

    async def on_connectivity(self, c, r=None):
        self.conn.append((c, r))
        self.event.set()


class FakePort:
    """Puerto falso: entrega una lista de trozos y luego falla o espera. NO tiene `write` (sólo lectura)."""

    def __init__(self, chunks, then="block", stop: threading.Event | None = None):
        self.chunks = list(chunks)
        self.then = then
        self.closed = False
        self.stop = stop or threading.Event()

    def read(self, n):
        if self.closed:
            raise OSError("puerto cerrado")
        if self.chunks:
            return self.chunks.pop(0)
        if self.then == "disconnect":
            raise OSError("dispositivo desconectado (USB retirado)")
        self.stop.wait(0.02)  # simula el tiempo de espera de lectura
        return b""

    def close(self):
        self.closed = True


async def until(pred, sink, limit_s=3.0):
    loop = asyncio.get_running_loop()
    end = loop.time() + limit_s
    while not pred():
        sink.event.clear()
        left = end - loop.time()
        assert left > 0, "tiempo agotado esperando el evento"
        with __import__("contextlib").suppress(TimeoutError):
            await asyncio.wait_for(sink.event.wait(), min(left, 0.1))


def settings(tmp_path, **kw):
    return make_settings(tmp_path, serial_port="/dev/cu.fake", **kw)


def test_requires_port(tmp_path):
    with pytest.raises(AdapterError):
        SerialUsbAdapter("ESP32", make_settings(tmp_path))


async def test_adapter_ingests_frames_with_synthetic_identity_and_original_message(tmp_path):
    port = FakePort([block(*FULL).encode(), block(*FULL).encode()])
    a = SerialUsbAdapter("ESP32_Jardin_Nodo1", settings(tmp_path), opener=lambda: port)
    sink = Sink()
    await a.start(sink)
    await until(lambda: len(sink.telemetry) >= 2, sink)
    await a.stop()
    t0, t1 = sink.telemetry[:2]
    assert (
        t0["sesion_arranque"].startswith("adp-") and t0["sesion_arranque"] == t1["sesion_arranque"]
    )
    assert (t0["secuencia"], t1["secuencia"]) == (1, 2)
    assert t0["device_id"] == "ESP32_Jardin_Nodo1" and t0["mensaje_serial"].startswith("[Tanque]")
    h = a.health()
    assert h.kind is AdapterKind.SERIAL_USB and h.read_only and not h.simulated
    assert h.messages_received == 2 and h.details["port"] == "/dev/cu.fake"
    assert h.details["baudrate"] == 115200 and h.details["frames_ok"] == 2
    assert port.closed  # cierre limpio del puerto


async def test_adapter_never_writes_and_rejects_commands_and_config(tmp_path):
    port = FakePort([])
    assert not hasattr(
        port, "write"
    )  # si el adaptador intentara escribir, fallaría con AttributeError
    a = SerialUsbAdapter("ESP32", settings(tmp_path), opener=lambda: port)
    cmd = DeviceCommand(
        command_id="c" * 12, device_id="ESP32", comando=CommandKind.RIEGO_MANUAL, estado="ON",
        duracion_s=5, expires_at=utcnow(),
    )  # fmt: skip
    with pytest.raises(AdapterError) as e:
        await a.send_command(cmd)
    assert e.value.reason == "COMANDO_NO_SOPORTADO"
    with pytest.raises(AdapterError):
        await a.send_config(1, None)  # type: ignore[arg-type]


async def test_device_reset_opens_a_new_synthetic_session(tmp_path):
    reset = b"rst:0x1 (POWERON_RESET),boot:0x13 (SPI_FAST_FLASH_BOOT)\n"
    port = FakePort([block(*FULL).encode(), reset + block(*FULL).encode()])
    a = SerialUsbAdapter("ESP32", settings(tmp_path), opener=lambda: port)
    sink = Sink()
    await a.start(sink)
    await until(lambda: len(sink.telemetry) >= 2, sink)
    await a.stop()
    s0, s1 = sink.telemetry
    assert s0["sesion_arranque"] != s1["sesion_arranque"] and s1["secuencia"] == 1
    assert a.health().details["device_resets"] == 1


async def test_disconnect_reports_offline_then_reconnects_with_backoff(tmp_path):
    ports = [
        FakePort([block(*FULL).encode()], then="disconnect"),
        FakePort([block(*FULL).encode()]),
    ]
    waits: list[float] = []
    opened = []

    def opener():
        opened.append(1)
        if len(opened) == 2:  # el segundo intento falla (el cable aún no está)
            raise OSError("No such file or directory: '/dev/cu.fake'")
        return ports.pop(0)

    a = SerialUsbAdapter("ESP32", settings(tmp_path, serial_backoff_initial_s=0.5), opener=opener,
                         sleep=lambda s: (waits.append(s), False)[1])  # fmt: skip
    sink = Sink()
    await a.start(sink)
    await until(lambda: len(sink.telemetry) >= 2, sink)
    await a.stop()
    assert [c for c, _ in sink.conn] == [
        False
    ]  # un solo aviso de caída aunque haya varios reintentos
    assert "desconectado" in sink.conn[0][1] or "puerto" in sink.conn[0][1]
    assert waits[:2] == [
        0.5,
        1.0,
    ]  # backoff exponencial 0.5 → 1.0 (restablecido al volver a recibir)
    assert a.health().reconnects == 1
    assert (
        sink.telemetry[0]["sesion_arranque"] == sink.telemetry[1]["sesion_arranque"]
    )  # sin reinicio de placa


async def test_stalled_link_is_closed_and_reopened(tmp_path):
    ports = [FakePort([]), FakePort([block(*FULL).encode()])]
    tick = iter(float(x) for x in range(1, 10_000))  # reloj propio: cada lectura «avanza» 1 s
    a = SerialUsbAdapter(
        "ESP32", settings(tmp_path, serial_stall_timeout_s=3, serial_backoff_initial_s=1),
        opener=lambda: ports.pop(0), sleep=lambda s: False, clock=lambda: next(tick),
    )  # fmt: skip
    sink = Sink()
    await a.start(sink)
    await until(lambda: len(sink.telemetry) >= 1, sink)
    await a.stop()
    assert any("sin datos" in (r or "") for _, r in sink.conn)


async def test_invalid_blocks_are_counted_and_do_not_stop_the_flow(tmp_path):
    bad = block(*[ln for ln in FULL if not ln.startswith("[Bomba]")])
    port = FakePort([bad.encode(), block(*FULL).encode()])
    a = SerialUsbAdapter("ESP32", settings(tmp_path), opener=lambda: port)
    sink = Sink()
    await a.start(sink)
    await until(lambda: len(sink.telemetry) >= 1, sink)
    await a.stop()
    h = a.health()
    assert len(sink.telemetry) == 1 and h.invalid_messages == 1
    assert h.details["discard_reasons"] == {"trama_invalida": 1}


# ------------------------------------------------------------------------------ integración con la app
async def test_app_with_serial_adapter_marks_device_real_and_blocks_writes(tmp_path, monkeypatch):
    port = FakePort([block(*FULL).encode(), block(*FULL).encode()])
    monkeypatch.setattr(su, "open_serial_port", lambda *a, **k: port)
    s = make_settings(
        tmp_path, real_adapter="serial_usb", serial_port="/dev/cu.fake", simulator_latency_s=0.0
    )
    app = create_app(s, start_adapters=True)
    c = app.state.container
    await c.startup(start_adapters=True)
    try:
        client = httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://localhost"
        )
        dev = s.device_id
        for _ in range(100):
            rec = c.ingest.latest(dev)
            if rec and rec.telemetry:
                break
            await asyncio.sleep(0.05)
        assert rec and rec.telemetry
        t = rec.telemetry
        assert t.simulated is False and t.source is AdapterKind.SERIAL_USB
        assert (
            t.sesion_arranque.startswith("adp-") and t.recorded_at is None
        )  # procedencia: recepción
        assert t.distancia_tanque_cm == 3.2 and t.humedad_suelo == 45.2

        devices = {d["id"]: d for d in (await client.get("/api/v1/devices")).json()}
        assert devices[dev]["adapter"] == "serial_usb" and devices[dev]["simulated"] is False
        assert devices[s.simulator_device_id]["simulated"] is True  # identidades separadas

        r = await client.post(
            f"/api/v1/devices/{dev}/commands", json={"comando": "RIEGO_MANUAL", "estado": "ON"}
        )
        assert r.status_code == 409 and r.json()["error"]["code"] == "DEVICE_READ_ONLY"
        r = await client.post(
            f"/api/v1/devices/{dev}/commands", json={"comando": "RIEGO_MANUAL", "estado": "OFF"}
        )
        assert r.status_code == 409  # ni siquiera «detener»: la fuente es de sólo lectura
        r = await client.put(f"/api/v1/devices/{dev}/configuration", json={"version": 1})
        assert r.status_code in (409, 422)
        assert (await client.get(f"/api/v1/devices/{dev}/commands")).json()[
            "items"
        ] == []  # nada se registra

        sysinfo = (await client.get("/api/v1/system")).json()
        ad = next(a for a in sysinfo["adapters"] if a["device_id"] == dev)
        assert ad["read_only"] is True and ad["details"]["port"] == "/dev/cu.fake"
        assert sysinfo["real_adapter_options"]["serial_usb"] is None
        await client.aclose()
    finally:
        await c.shutdown()
    assert port.closed


def test_serial_catalog_entry_exists_and_settings_validate(tmp_path):
    from app.domain.catalog import CATALOG_IDS

    assert CATALOG_IDS["tbl_tipo_adaptador"][AdapterKind.SERIAL_USB] == 6
    s = make_settings(tmp_path, real_adapter="serial_usb", serial_port="/dev/ttyUSB0")
    assert s.serial_baudrate == 115200 and s.serial_exclusive is True
