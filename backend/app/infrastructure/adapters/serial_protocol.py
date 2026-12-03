"""Protocolo serial bidireccional v1 (ver contracts/serial-bidireccional.md). Funciones PURAS, sin E/S.

Lado aplicación del contrato común con el firmware: codificación de órdenes con CRC-32, análisis de las líneas
JSON que emite el firmware (`hello`, `tel`, `caps`, `ack`, `nack`) y su traducción a los modelos de dominio.
Nada de aquí inventa estados: una confirmación sólo existe si el firmware envió un `ack` correlacionado por UUID.
"""

from __future__ import annotations

import json
import re
import zlib
from dataclasses import dataclass
from typing import Any

from app.domain.models import CommandAck, CommandKind, Reason

PROTOCOL_VERSION = 1
MAX_LINE_BYTES = 512  # `tel` mide ≈ 470 B; las órdenes salientes son mucho más cortas
TTL_MAX_MS = 20_000
UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")

#: estados admitidos por orden (el firmware los vuelve a validar)
STATES: dict[CommandKind, tuple[str, ...]] = {
    CommandKind.RIEGO_MANUAL: ("ON", "OFF"),
    CommandKind.ILUMINACION_MANUAL: ("ON", "OFF"),
    CommandKind.MODO_BOMBA: ("AUTO", "MANUAL"),
    CommandKind.MODO_ILUMINACION: ("AUTO", "MANUAL"),
}

#: campos de `tel` que pasan tal cual al contrato de telemetría v1 (mismos nombres)
TEL_FIELDS = (
    "distancia_tanque_cm", "adc_suelo_crudo", "adc_suelo", "humedad_suelo",
    "adc_luz_crudo", "adc_luz", "iluminacion_pct", "temperatura_ambiente", "humedad_ambiente",
    "bomba", "bloqueo_tiempo", "iluminacion", "indicador", "buzzer", "emergencia",
    "modo_bomba", "modo_iluminacion",
)  # fmt: skip
TEL_BOOLS = (
    "bomba",
    "bloqueo_tiempo",
    "iluminacion",
    "buzzer",
)  # obligatorios: un actuador desconocido no es «apagado»


class ProtocolError(ValueError):
    """Línea o mensaje que no respeta el contrato (se descarta y se cuenta)."""


def crc32_hex(data: bytes) -> str:
    return f"{zlib.crc32(data) & 0xFFFFFFFF:08x}"


def encode_line(body: dict[str, Any]) -> bytes:
    """Serializa sin espacios, añade `crc` (CRC-32 del JSON sin ese campo) y termina en `\\n`."""
    raw = json.dumps(body, separators=(",", ":"), ensure_ascii=True)
    crc = crc32_hex(raw.encode("ascii"))
    line = (raw[:-1] + f',"crc":"{crc}"}}').encode("ascii") + b"\n"
    if len(line) > MAX_LINE_BYTES:
        raise ProtocolError("línea demasiado larga")
    return line


def crc_ok(line: str) -> bool | None:
    """None si la línea no trae `crc`; True/False según coincida (mismo cálculo que el firmware)."""
    marker = ',"crc":"'
    i = line.rfind(marker)
    if i < 0 or not line.endswith('"}') or len(line) - i != len(marker) + 8 + 2:
        return None
    return (
        crc32_hex((line[:i] + "}").encode("utf-8")) == line[i + len(marker) : i + len(marker) + 8]
    )


def parse_line(text: str) -> dict[str, Any]:
    """Objeto JSON del firmware. Versión distinta, tipo ausente o CRC malo → `ProtocolError`."""
    if len(text.encode("utf-8")) > MAX_LINE_BYTES:
        raise ProtocolError("línea demasiado larga")
    try:
        obj = json.loads(text)
    except ValueError as exc:
        raise ProtocolError("JSON inválido") from exc
    if not isinstance(obj, dict) or not isinstance(obj.get("t"), str):
        raise ProtocolError("falta el tipo de mensaje")
    if "crc" in obj and crc_ok(text) is not True:
        raise ProtocolError("CRC inválido")
    if type(obj.get("v")) is not int or obj["v"] != PROTOCOL_VERSION:
        raise ProtocolError(f"versión de protocolo no soportada: {obj.get('v')!r}")
    return obj


def tel_to_telemetry(obj: dict[str, Any], device_id: str) -> dict[str, Any]:
    """`tel` → telemetría del contrato v1 con la identidad REAL del firmware (`boot`, `seq`)."""
    boot, seq = obj.get("boot"), obj.get("seq")
    if not isinstance(boot, str) or not re.fullmatch(r"[0-9a-f]{8}", boot):
        raise ProtocolError("`boot` inválido")
    if isinstance(seq, bool) or not isinstance(seq, int) or seq < 0:
        raise ProtocolError("`seq` inválido")
    if obj.get("dev") not in (None, device_id):
        raise ProtocolError("`dev` no coincide con el dispositivo configurado")
    for k in TEL_BOOLS:
        if not isinstance(obj.get(k), bool):
            raise ProtocolError(f"`{k}` ausente o no booleano")
    data: dict[str, Any] = {k: obj.get(k) for k in TEL_FIELDS if k in obj}
    data.update(
        schema_version=1,
        device_id=device_id,
        sesion_arranque=boot,  # identidad REAL (no `adp-…`)
        secuencia=seq,
        recorded_at=None,  # el firmware no tiene reloj UTC
        transporte_fisico="USB_SERIAL",
        protocolo=f"jardin-serial-v{PROTOCOL_VERSION}",
    )
    return data


@dataclass(frozen=True)
class Capabilities:
    fw: str
    cmds: frozenset[CommandKind]
    limits: dict[str, Any]
    ack_exec: bool

    @property
    def bomba_max_s(self) -> int:
        v = self.limits.get("bomba_max_s")
        return int(v) if isinstance(v, int) and not isinstance(v, bool) and v > 0 else 30

    @property
    def ttl_max_ms(self) -> int:
        v = self.limits.get("ttl_max_ms")
        return (
            min(TTL_MAX_MS, int(v))
            if isinstance(v, int) and not isinstance(v, bool) and v > 0
            else TTL_MAX_MS
        )

    def public(self) -> dict[str, Any]:
        return {
            "fw": self.fw,
            "cmds": sorted(c.value for c in self.cmds),
            "limits": self.limits,
            "ack_exec": self.ack_exec,
        }


def parse_caps(obj: dict[str, Any]) -> Capabilities:
    if type(obj.get("proto")) is not int or obj["proto"] != PROTOCOL_VERSION:
        raise ProtocolError("versión de capacidades no soportada")
    cmds_raw = obj.get("cmds")
    if not isinstance(cmds_raw, list):
        raise ProtocolError("`cmds` ausente")
    known = {c.value: c for c in CommandKind}
    cmds = frozenset(known[c] for c in cmds_raw if isinstance(c, str) and c in known)
    limits = obj.get("limits") if isinstance(obj.get("limits"), dict) else {}
    return Capabilities(
        fw=str(obj.get("fw", ""))[:40],
        cmds=cmds,
        limits=limits,
        ack_exec=obj.get("ack_exec") is True,
    )


# El catálogo de motivos de la aplicación es el de `Reason`; los códigos técnicos del enlace no están en él.
_TECHNICAL = {"VERSION_NO_SOPORTADA", "CRC_INVALIDO", "LINEA_LARGA", "ID_INVALIDO"}


def ack_to_domain(obj: dict[str, Any]) -> CommandAck | None:
    """`ack` del firmware → `CommandAck`. `ACCEPTED` no confirma nada (devuelve None: la orden sigue «enviada»)."""
    cid, r = obj.get("id"), obj.get("r")
    if not isinstance(cid, str) or not UUID_RE.match(cid):
        raise ProtocolError("`id` del ack inválido")
    obs = obj.get("obs") if isinstance(obj.get("obs"), dict) else {}
    pump = obs.get("bomba") if isinstance(obs.get("bomba"), bool) else None
    light = obs.get("iluminacion") if isinstance(obs.get("iluminacion"), bool) else None
    if r == "ACCEPTED":
        return None
    if r == "EXECUTED":
        return CommandAck(command_id=cid, estado="CONFIRMADO", bomba=pump, iluminacion=light)
    if r == "EXPIRED":
        return CommandAck(command_id=cid, estado="EXPIRADO", motivo=Reason.COMANDO_EXPIRADO.value)
    if r == "REJECTED":
        why = obj.get("why")
        valid = {x.value for x in Reason}
        if isinstance(why, str) and why in valid:
            return CommandAck(
                command_id=cid, estado="RECHAZADO", motivo=why, bomba=pump, iluminacion=light
            )
        if isinstance(why, str) and why in _TECHNICAL:
            return CommandAck(command_id=cid, estado="FALLIDO", motivo=Reason.ERROR_DE_ENVIO.value)
        return CommandAck(
            command_id=cid, estado="RECHAZADO", motivo=Reason.COMANDO_NO_SOPORTADO.value
        )
    raise ProtocolError(f"resultado de ack desconocido: {r!r}")
