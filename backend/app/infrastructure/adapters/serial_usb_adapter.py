"""SerialUsbAdapter: ESP32 conectada por cable USB al equipo del backend (PySerial). SÓLO LECTURA.

Evidencia (3 dic 2026, firmware local `main.c` + salida real a 115200 baudios): el firmware instalado es
AUTÓNOMO y sólo TRANSMITE un bloque de texto por segundo; no lee nada del puerto serie. Por eso:
  · no existe ningún camino de escritura hacia el puerto: `send_command`/`send_config` rechazan SIEMPRE y el
    adaptador jamás abre el puerto en modo escritura útil (nunca se llama a `write`);
  · no se simulan confirmaciones: el estado de bomba/luz es el REPORTADO por el firmware, sin más;
  · el firmware sigue siendo la única autoridad sobre los actuadores.

Formato real (un bloque completo por segundo):

    ========== JARDIN INTELIGENTE ==========
    [Tanque] 5.48 cm                       | [Tanque] Sin lectura valida
    [Suelo] ADC=4095 | Media=3971.1 | 6.21 %   | [Suelo] Lectura no disponible
    [LDR] ADC=301 | Media=216.0 | 5.27 %        | [LDR] Lectura no disponible
    [DHT11] 22 C | Humedad aire 72 %           | [DHT11] Sin lectura valida
    [Bomba] OFF | Bloqueo por tiempo: NO
    [Iluminacion] OFF
    [Indicadores] ROJO | Buzzer: ON | Emergencia: SI
    =======================================

Reglas del parser (ver `parse_block`): una lectura «no disponible» es `None` (nunca 0); un bloque sólo se
acepta si trae las tres líneas de estado de actuadores (`Bomba`, `Iluminacion`, `Indicadores`), porque un
actuador desconocido no puede declararse «apagado»; las líneas de sensor ausentes o ilegibles quedan en `None`.

Firmware con protocolo bidireccional (rama `feature/serial-bidireccional`, ver contracts/serial-bidireccional.md):
si emite líneas JSON (`hello`/`tel`) el adaptador las usa (identidad REAL `boot`/`seq`, modos efectivos), consulta
`caps.get` (consulta inocua) y SÓLO SI `SERIAL_COMMANDS_ENABLED=true` y el firmware declara órdenes en `caps` envía
`cmd` con CRC y latidos `hb`; las confirmaciones salen únicamente de los `ack` del firmware. Con el firmware anterior
(sólo texto) NUNCA se escribe en el puerto y el dispositivo es de sólo lectura.

Identidad: el firmware no informa sesión de arranque ni secuencia ni hora UTC. El adaptador sintetiza
`sesion_arranque = adp-…` (marcada `es_sintetica` en la base de datos) y una secuencia monótona; detecta el
reinicio de la placa por el banner de la ROM (`rst:`/`ets `) y abre una sesión nueva. Sin `recorded_at`, rige la
política de procedencia: `fecha_medicion = NULL` y la hora de recepción como referencia.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import re
import sys
import threading
import time
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, Protocol
from uuid import uuid4

from app.domain.models import (
    AdapterHealth,
    AdapterKind,
    CommandKind,
    ConfigValues,
    DeviceCommand,
    Reason,
    utcnow,
)
from app.infrastructure.adapters import serial_protocol as sp
from app.infrastructure.adapters.base import AdapterError, AdapterSink, DeviceAdapter
from app.settings import Settings

log = logging.getLogger(__name__)

START_RE = re.compile(r"^=+\s*JARDIN INTELIGENTE\s*=+$")
END_RE = re.compile(r"^={20,}$")
RESET_RE = re.compile(r"^(rst:0x|ets \w{3}\s+\d+\s+\d{4}|ESP-ROM:|boot:0x)")
FRAME_MAX_AGE_S = 5.0  # un bloque abierto que no se cierra en este tiempo se descarta

_NUM = r"(\d{1,6}(?:\.\d{1,3})?)"


def _analog(label: str) -> re.Pattern[str]:
    return re.compile(rf"^\[{label}\] ADC=(\d{{1,4}}) \| Media={_NUM} \| {_NUM} %$")


LINE_RES: dict[str, re.Pattern[str]] = {
    "Tanque": re.compile(rf"^\[Tanque\] {_NUM} cm$"),
    "Suelo": _analog("Suelo"),
    "LDR": _analog("LDR"),
    "DHT11": re.compile(r"^\[DHT11\] (-?\d{1,3}) C \| Humedad aire (\d{1,3}) %$"),
    "Bomba": re.compile(r"^\[Bomba\] (ON|OFF) \| Bloqueo por tiempo: (SI|NO)$"),
    "Iluminacion": re.compile(r"^\[Iluminacion\] (ON|OFF)$"),
    "Indicadores": re.compile(
        r"^\[Indicadores\] (VERDE|AMARILLO|ROJO) \| Buzzer: (ON|OFF) \| Emergencia: (SI|NO)$"
    ),
}
# Marcas con las que el firmware declara explícitamente «sin dato»
UNAVAILABLE = {
    "Tanque": "[Tanque] Sin lectura valida",
    "Suelo": "[Suelo] Lectura no disponible",
    "LDR": "[LDR] Lectura no disponible",
    "DHT11": "[DHT11] Sin lectura valida",
}
SENSOR_SECTIONS = ("Tanque", "Suelo", "LDR", "DHT11")
ACTUATOR_SECTIONS = ("Bomba", "Iluminacion", "Indicadores")
LABEL_RE = re.compile(r"^\[(\w+)\]")


class FrameRejected(ValueError):
    """El bloque no es utilizable (falta estado de actuadores, duplicado de sección, etc.)."""


@dataclass
class ParsedFrame:
    data: dict[str, Any]
    #: secciones de sensor ausentes o ilegibles (no «no disponible» declarado): bloque parcial
    degraded: list[str] = field(default_factory=list)


def parse_block(lines: list[str]) -> ParsedFrame:
    """Convierte un bloque completo de líneas al diccionario de telemetría del contrato v1.

    No inventa valores: toda lectura no disponible, ausente o ilegible es `None`. Lanza `FrameRejected` si
    el estado de los actuadores no puede determinarse con certeza.
    """
    sections: dict[str, str] = {}
    for line in lines:
        m = LABEL_RE.match(line)
        if not m or m.group(1) not in LINE_RES:
            continue  # línea desconocida: se ignora (firmware con líneas extra)
        label = m.group(1)
        if label in sections:
            raise FrameRejected(f"sección repetida: {label}")
        sections[label] = line

    degraded: list[str] = []
    data: dict[str, Any] = {
        "schema_version": 1,
        "recorded_at": None,
        "transporte_fisico": "USB_SERIAL",
        "mensaje_serial": "\n".join(lines),
        "distancia_tanque_cm": None,
        "adc_suelo_crudo": None,
        "adc_suelo": None,
        "humedad_suelo": None,
        "adc_luz_crudo": None,
        "adc_luz": None,
        "iluminacion_pct": None,
        "temperatura_ambiente": None,
        "humedad_ambiente": None,
    }

    def sensor(label: str) -> re.Match[str] | None:
        line = sections.get(label)
        if line is None:
            degraded.append(label)
            return None
        if line == UNAVAILABLE[label]:
            return (
                None  # el firmware declara que no hay lectura: es None, no es un fallo del enlace
            )
        m = LINE_RES[label].match(line)
        if m is None:
            degraded.append(label)
        return m

    if m := sensor("Tanque"):
        data["distancia_tanque_cm"] = float(m[1])
    for label, key, pct in (("Suelo", "suelo", "humedad_suelo"), ("LDR", "luz", "iluminacion_pct")):
        if m := sensor(label):
            data[f"adc_{key}_crudo"] = int(m[1])
            data[f"adc_{key}"] = round(float(m[2]))
            data[pct] = float(m[3])
    if m := sensor("DHT11"):
        data["temperatura_ambiente"] = int(m[1])
        data["humedad_ambiente"] = int(m[2])

    missing = [a for a in ACTUATOR_SECTIONS if a not in sections]
    if missing:
        raise FrameRejected(f"falta el estado de: {', '.join(missing)}")
    parsed = {a: LINE_RES[a].match(sections[a]) for a in ACTUATOR_SECTIONS}
    bad = [a for a, m in parsed.items() if m is None]
    if bad:
        raise FrameRejected(f"línea ilegible: {', '.join(bad)}")
    bomba, luz, ind = (parsed[a] for a in ACTUATOR_SECTIONS)
    assert bomba and luz and ind
    data["bomba"] = bomba[1] == "ON"
    data["bloqueo_tiempo"] = bomba[2] == "SI"
    data["iluminacion"] = luz[1] == "ON"
    data["indicador"] = ind[1]
    data["buzzer"] = ind[2] == "ON"
    data["emergencia"] = ind[3] == "SI"
    return ParsedFrame(data, degraded)


# ------------------------------------------------------------------------------ ensamblador
@dataclass
class Emit:
    kind: str  # "frame" | "discard" | "reset" | "json"
    frame: ParsedFrame | None = None
    reason: str | None = None
    obj: dict | None = (
        None  # línea JSON del protocolo bidireccional ya validada (CRC, versión, tipo)
    )


class FrameAssembler:
    """Convierte bytes del puerto en bloques completos. Puro y sin E/S (probable con tramas grabadas)."""

    def __init__(self, *, max_line_bytes: int = 512, max_frame_lines: int = 24) -> None:
        self.max_line_bytes = max_line_bytes
        self.max_frame_lines = max_frame_lines
        self._buf = bytearray()
        self._skipping = False  # descartando el resto de una línea demasiado larga
        self._frame: list[str] | None = None
        self._frame_opened = 0.0

    def feed(self, chunk: bytes, now: float | None = None) -> list[Emit]:
        now = time.monotonic() if now is None else now
        out: list[Emit] = []
        for b in chunk:
            if b == 0x0A:  # \n
                if self._skipping:
                    self._skipping = False
                else:
                    self._line(bytes(self._buf), now, out)
                self._buf.clear()
            elif not self._skipping:
                self._buf.append(b)
                if len(self._buf) > self.max_line_bytes:
                    self._buf.clear()
                    self._skipping = True
                    self._drop(out, "linea_demasiado_larga")
        self.tick(now, out)
        return out

    def tick(self, now: float, out: list[Emit] | None = None) -> list[Emit]:
        out = [] if out is None else out
        if self._frame is not None and now - self._frame_opened > FRAME_MAX_AGE_S:
            self._drop(out, "trama_incompleta_caducada")
        return out

    def reset(self) -> None:
        self._buf.clear()
        self._skipping = False
        self._frame = None

    def _drop(self, out: list[Emit], reason: str) -> None:
        if self._frame is not None or reason == "linea_demasiado_larga":
            out.append(Emit("discard", reason=reason))
        self._frame = None

    def _line(self, raw: bytes, now: float, out: list[Emit]) -> None:
        text = raw.decode("utf-8", errors="replace").replace("\r", "").strip()
        text = "".join(ch for ch in text if ch.isprintable())
        if not text:
            return
        if RESET_RE.match(text):  # la placa se reinició: sesión nueva y bloque abierto inválido
            self._drop(out, "reinicio_del_dispositivo")
            out.append(Emit("reset"))
            return
        if text.startswith(
            "{"
        ):  # protocolo bidireccional: una línea JSON completa (fuera del bloque de texto)
            try:
                out.append(Emit("json", obj=sp.parse_line(text)))
            except sp.ProtocolError as exc:
                out.append(Emit("discard", reason=f"json_invalido: {exc}"))
            return
        if START_RE.match(text):
            if self._frame is not None:
                out.append(Emit("discard", reason="trama_incompleta"))  # el anterior nunca se cerró
            self._frame = []
            self._frame_opened = now
            return
        if self._frame is None:
            return  # texto de arranque/otros fuera de un bloque
        if END_RE.match(text):
            lines, self._frame = self._frame, None
            try:
                out.append(Emit("frame", frame=parse_block(lines)))
            except FrameRejected as exc:
                out.append(Emit("discard", reason=f"trama_invalida: {exc}"))
            return
        self._frame.append(text)
        if len(self._frame) > self.max_frame_lines:
            self._drop(out, "trama_demasiado_larga")


# ------------------------------------------------------------------------------ puerto
class SerialLink(Protocol):
    """Lo mínimo que el adaptador necesita del puerto. `write` sólo se usa con el protocolo bidireccional."""

    def read(self, max_bytes: int) -> bytes: ...  # b"" si venció el tiempo de espera
    def write(self, data: bytes) -> None: ...
    def close(self) -> None: ...


def open_serial_port(
    port: str, baudrate: int, read_timeout_s: float, exclusive: bool
) -> SerialLink:
    """Abre el puerto en modo lectura segura.

    DTR y RTS se fijan en bajo ANTES de abrir y se reafirman después: en las placas con circuito de
    auto-reset (CP210x/CH340) esas líneas gobiernan EN/GPIO0, por lo que abrir el puerto con el estado
    por defecto reiniciaría la placa. Aun así un reinicio es seguro (el firmware deja todas las salidas
    apagadas al arrancar y exige 2 muestras seguras y reposo antes de regar), y el adaptador lo detecta.
    """
    import serial  # noqa: PLC0415 — dependencia opcional hasta que se usa el adaptador

    ser = serial.Serial()
    ser.port = port
    ser.baudrate = baudrate
    ser.timeout = read_timeout_s
    ser.write_timeout = 1.0  # sólo se escribe con el protocolo bidireccional habilitado
    ser.dtr = False
    ser.rts = False
    if exclusive and sys.platform != "win32":
        ser.exclusive = True
    ser.open()
    ser.dtr = False
    ser.rts = False
    ser.reset_input_buffer()

    class _Link:
        def read(self, max_bytes: int) -> bytes:
            return ser.read(max(1, min(max_bytes, ser.in_waiting or 1)))

        def write(self, data: bytes) -> None:
            ser.write(data)
            ser.flush()

        def close(self) -> None:
            with contextlib.suppress(Exception):
                ser.close()

    return _Link()


def list_serial_ports() -> list[dict[str, Any]]:
    """Enumera los puertos del equipo (sólo lectura de metadatos; no abre ninguno)."""
    from serial.tools import list_ports  # noqa: PLC0415

    out = []
    for p in sorted(list_ports.comports(), key=lambda x: x.device):
        out.append(
            {
                "device": p.device,
                "description": p.description if p.description != "n/a" else None,
                "manufacturer": p.manufacturer,
                "vid": f"{p.vid:04X}" if p.vid is not None else None,
                "pid": f"{p.pid:04X}" if p.pid is not None else None,
                "usb": p.vid is not None,
            }
        )
    return out


# ------------------------------------------------------------------------------ adaptador
class SerialUsbAdapter(DeviceAdapter):
    kind = AdapterKind.SERIAL_USB

    def __init__(
        self,
        device_id: str,
        settings: Settings,
        *,
        opener: Callable[[], SerialLink] | None = None,
        sleep: Callable[[float], bool | None] | None = None,
        clock: Callable[[], float] | None = None,
    ) -> None:
        super().__init__(device_id)
        self.s = settings
        if not settings.serial_port.strip():
            raise AdapterError("ADAPTADOR_SIN_CONFIGURAR", "SERIAL_PORT no definido")
        self._opener = opener or (
            lambda: open_serial_port(
                settings.serial_port,
                settings.serial_baudrate,
                settings.serial_read_timeout_s,
                settings.serial_exclusive,
            )
        )
        self._thread: threading.Thread | None = None
        self._stop_evt = threading.Event()
        self._consumer: asyncio.Task | None = None
        self._queue: asyncio.Queue[tuple[str, Any]] = asyncio.Queue(maxsize=256)
        self._loop: asyncio.AbstractEventLoop | None = None
        self._link: SerialLink | None = None
        self._wait = sleep or self._stop_evt.wait
        self._clock = clock or time.monotonic
        self._stats: Counter[str] = Counter()
        self._discards: Counter[str] = Counter()
        self._port_open = False
        self._backoff_s = settings.serial_backoff_initial_s
        self._last_frame_at: float | None = None
        self._last_byte_at: float | None = None
        self._opened_at: float | None = None
        self._was_down = False
        # --- protocolo bidireccional (sólo si el firmware lo habla)
        self._write_lock = asyncio.Lock()
        self._heartbeat: asyncio.Task | None = None
        self._proto_seen_at: float | None = None  # último `tel` JSON recibido
        self._proto_boot: str | None = None
        self._caps: sp.Capabilities | None = None
        self._caps_asked_at: float | None = None
        self._modes: dict[str, str | None] = {"modo_bomba": None, "modo_iluminacion": None}
        self._pending: dict[str, DeviceCommand] = {}
        self._sent = Counter[str]()
        self.note = (
            "USB serial de SÓLO LECTURA mientras el firmware no declare órdenes (el firmware anterior sólo transmite). "
            "Sin protocolo: identidad de sesión/secuencia sintetizadas y sin hora UTC del dispositivo."
        )

    # ------------------------------------------------------------------ capacidades negociadas
    @property
    def protocol_active(self) -> bool:
        """¿El firmware habla el protocolo JSON? (un `tel` válido en los últimos 5 s)."""
        return self._proto_seen_at is not None and self._clock() - self._proto_seen_at <= 5.0

    @property
    def read_only(self) -> bool:  # type: ignore[override]
        """Sólo lectura salvo que el operador lo habilite Y el firmware declare órdenes en `caps`."""
        return not (self.s.serial_commands_enabled and self._caps is not None and self._caps.cmds)

    def supported_commands(self) -> set[CommandKind]:
        if self.read_only or self._caps is None:
            return set()
        return set(self._caps.cmds)

    # ------------------------------------------------------------------ ciclo de vida
    async def start(self, sink: AdapterSink) -> None:
        self.sink = sink
        self._loop = asyncio.get_running_loop()
        self._stop_evt.clear()
        self._state = "running"
        self._consumer = asyncio.create_task(
            self._consume(), name=f"serial-consumer-{self.device_id}"
        )
        self._thread = threading.Thread(
            target=self._reader, name=f"serial-reader-{self.device_id}", daemon=True
        )
        self._thread.start()
        # consulta de capacidades (inocua) siempre; los latidos sólo con las órdenes habilitadas
        self._heartbeat = asyncio.create_task(
            self._heartbeat_loop(), name=f"serial-hb-{self.device_id}"
        )

    async def stop(self) -> None:
        self._state = "stopped"
        self._connected = False
        self._stop_evt.set()
        link = self._link
        if link is not None:
            link.close()  # desbloquea la lectura en curso y libera el puerto
        if self._thread is not None:
            await asyncio.to_thread(self._thread.join, self.s.serial_read_timeout_s + 3)
        for t in (self._heartbeat, self._consumer):
            if t is not None:
                t.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await t

    # ------------------------------------------------------------------ órdenes (sólo con protocolo + habilitación)
    async def _write(self, data: bytes) -> None:
        link = self._link
        if link is None:
            raise AdapterError(Reason.DISPOSITIVO_DESCONECTADO, "Puerto serial cerrado")
        async with self._write_lock:
            try:
                await asyncio.to_thread(link.write, data)
            except Exception as exc:  # noqa: BLE001
                self._error(f"escritura: {type(exc).__name__}: {exc}")
                raise AdapterError(
                    Reason.ERROR_DE_ENVIO, "No se pudo escribir en el puerto"
                ) from exc

    async def send_command(self, cmd: DeviceCommand) -> None:
        if self.read_only or self._caps is None:
            raise AdapterError(
                Reason.COMANDO_NO_SOPORTADO,
                "Enlace USB serial de sólo lectura: el firmware no declara órdenes o no están habilitadas.",
            )
        if not self.protocol_active:
            raise AdapterError(Reason.DISPOSITIVO_DESCONECTADO, "El firmware no responde por USB")
        if cmd.comando not in self._caps.cmds:
            raise AdapterError(Reason.COMANDO_NO_SOPORTADO, "El firmware no soporta esta orden")
        if sp.UUID_RE.match(cmd.command_id) is None:
            raise AdapterError(Reason.ERROR_DE_ENVIO, "El identificador de la orden no es un UUID")
        if cmd.estado not in sp.STATES[cmd.comando]:
            raise AdapterError(Reason.COMANDO_NO_SOPORTADO, f"Estado inválido: {cmd.estado}")
        ttl_ms = int((cmd.expires_at - utcnow()).total_seconds() * 1000)
        if ttl_ms < 500:
            raise AdapterError(Reason.COMANDO_EXPIRADO, "La orden caducó antes de enviarse")
        body: dict[str, Any] = {
            "v": sp.PROTOCOL_VERSION,
            "t": "cmd",
            "id": cmd.command_id,
            "k": cmd.comando.value,
            "estado": cmd.estado,
            "ttl_ms": min(ttl_ms, self._caps.ttl_max_ms),
        }
        if cmd.comando is CommandKind.RIEGO_MANUAL and cmd.estado == "ON":
            dur = cmd.duracion_s
            if dur is None or not 1 <= dur <= self._caps.bomba_max_s:
                raise AdapterError(
                    Reason.DURACION_INVALIDA, "Duración fuera del límite del firmware"
                )
            body["dur_s"] = dur
        self._pending[cmd.command_id] = cmd
        try:
            await self._write(sp.encode_line(body))
        except AdapterError:
            self._pending.pop(cmd.command_id, None)
            raise
        self._sent["cmd"] += 1

    async def send_config(self, version: int, values: ConfigValues) -> None:
        raise AdapterError(
            Reason.COMANDO_NO_SOPORTADO,
            "Enlace USB serial: el firmware no admite configuración remota de umbrales.",
        )

    async def _heartbeat_loop(self) -> None:
        """Latido mientras un modo sea MANUAL (si no llega, el firmware vuelve solo a AUTO) y consulta de capacidades."""
        beat = self.s.serial_heartbeat_s
        while True:
            await asyncio.sleep(beat)
            try:
                if not self.protocol_active:
                    continue
                if self._caps is None and (
                    self._caps_asked_at is None or self._clock() - self._caps_asked_at >= 5.0
                ):
                    self._caps_asked_at = self._clock()
                    await self._write(sp.encode_line({"v": sp.PROTOCOL_VERSION, "t": "caps.get"}))
                elif (
                    self.s.serial_commands_enabled
                    and self._caps is not None
                    and "MANUAL" in self._modes.values()
                ):
                    await self._write(sp.encode_line({"v": sp.PROTOCOL_VERSION, "t": "hb"}))
                    self._sent["hb"] += 1
            except AdapterError:
                pass  # el puerto cayó: el reintento lo gobierna el lector
            except Exception:  # pragma: no cover
                log.exception("latido serial")

    # ------------------------------------------------------------------ hilo lector
    def _post(self, kind: str, payload: Any = None) -> None:
        loop = self._loop
        if loop is None or loop.is_closed():
            return

        def put() -> None:
            if self._queue.full():
                with contextlib.suppress(asyncio.QueueEmpty):
                    self._queue.get_nowait()  # nunca se bloquea el lector: se descarta lo más viejo
            self._queue.put_nowait((kind, payload))

        with contextlib.suppress(RuntimeError):
            loop.call_soon_threadsafe(put)

    def _reader(self) -> None:
        s = self.s
        backoff = s.serial_backoff_initial_s
        asm = FrameAssembler(
            max_line_bytes=s.serial_max_line_bytes, max_frame_lines=s.serial_max_frame_lines
        )
        first = True
        while not self._stop_evt.is_set():
            try:
                link = self._opener()
            except Exception as exc:  # noqa: BLE001 — puerto ocupado, ausente o sin permisos
                self._post(
                    "down", f"no se pudo abrir {s.serial_port}: {type(exc).__name__}: {exc}"[:300]
                )
                if self._wait(backoff):
                    break
                backoff = min(s.serial_backoff_max_s, backoff * 2)
                self._backoff_s = backoff
                continue
            self._link = link
            self._port_open = True
            self._opened_at = self._last_byte_at = self._clock()
            if not first:
                self._stats["reconnects"] += 1
            first = False
            self._post("open")
            asm.reset()
            reason = "puerto cerrado"
            try:
                while not self._stop_evt.is_set():
                    chunk = link.read(256)
                    now = self._clock()
                    if chunk:
                        self._last_byte_at = now
                        self._stats["bytes"] += len(chunk)
                    elif now - (self._last_byte_at or now) > s.serial_stall_timeout_s:
                        reason = f"sin datos durante {s.serial_stall_timeout_s:g} s"
                        raise TimeoutError(reason)
                    for e in asm.feed(chunk, now) if chunk else asm.tick(now):
                        if e.kind == "frame":
                            backoff = (
                                s.serial_backoff_initial_s
                            )  # enlace sano: se reinicia el retardo
                            self._last_frame_at = now
                        self._post(e.kind, e)
            except Exception as exc:  # noqa: BLE001 — desconexión USB, E/S, estancamiento
                reason = f"{type(exc).__name__}: {exc}"[:300]
            finally:
                self._port_open = False
                self._link = None
                link.close()
            if self._stop_evt.is_set():
                break
            self._post("down", reason)
            if self._wait(backoff):
                break
            backoff = min(s.serial_backoff_max_s, backoff * 2)
            self._backoff_s = backoff

    # ------------------------------------------------------------------ consumidor (asyncio)
    async def _consume(self) -> None:
        assert self.sink is not None
        while True:
            kind, payload = await self._queue.get()
            try:
                if kind == "frame":
                    await self._on_frame(payload.frame)
                elif kind == "discard":
                    self._counters["invalid"] += 1
                    self._discards[(payload.reason or "?").split(":")[0]] += 1
                    self._error(f"bloque descartado: {payload.reason}")
                elif kind == "json":
                    await self._on_json(payload.obj or {})
                elif kind == "reset":
                    self._on_device_reset()
                elif kind == "open":
                    self._last_error = None
                elif kind == "down":
                    self._proto_seen_at = None  # tras una caída se renegocian capacidades
                    self._caps = None
                    self._connected = False
                    self._error(str(payload))
                    if not self._was_down:
                        self._was_down = True
                        await self.sink.on_connectivity(False, str(payload))
            except Exception:  # pragma: no cover — un fallo de ingesta no debe matar la lectura
                log.exception("adaptador serial")

    async def _on_json(self, obj: dict[str, Any]) -> None:
        assert self.sink is not None
        t = obj.get("t")
        if t == "tel":
            data = sp.tel_to_telemetry(obj, self.device_id)
            if self._proto_boot is not None and data["sesion_arranque"] != self._proto_boot:
                self._stats["resets"] += 1  # otro `boot`: la placa se reinició
                self._caps = None  # se renegocia
                self._caps_asked_at = None
                self._pending.clear()
            self._proto_boot = data["sesion_arranque"]
            self._proto_seen_at = self._clock()
            self._modes = {
                "modo_bomba": data.get("modo_bomba"),
                "modo_iluminacion": data.get("modo_iluminacion"),
            }
            if self._was_down:
                self._was_down = False
                self._counters["reconnects"] += 1
            self._connected = True
            self._last_frame_at = self._clock()
            self._touch()
            await self.sink.on_telemetry(data)
        elif t == "hello":
            self._proto_seen_at = self._proto_seen_at or self._clock()
        elif t == "caps":
            self._caps = sp.parse_caps(obj)
        elif t == "ack":
            ack = sp.ack_to_domain(obj)
            self._stats["acks"] += 1
            if ack is not None:
                self._pending.pop(ack.command_id, None)
                await self.sink.on_ack(ack)
        elif t == "nack":
            self._stats["nacks"] += 1
            self._error(f"nack del firmware: {obj.get('why')}")
        # otros tipos (futuras versiones menores) se ignoran

    def _on_device_reset(self) -> None:
        self._synthetic_session = f"adp-{uuid4().hex[:10]}"
        self._synthetic_seq = 0
        self._stats["resets"] += 1

    async def _on_frame(self, frame: ParsedFrame) -> None:
        assert self.sink is not None
        if (
            self.protocol_active
        ):  # el firmware ya envía `tel` JSON con identidad real: el bloque de texto es redundante
            self._stats["text_frames_ignored"] += 1
            return
        if self._was_down:
            self._was_down = False
            self._counters["reconnects"] += 1
        self._connected = True
        self._touch()
        if frame.degraded:
            self._stats["partial_frames"] += 1
        data = frame.data
        data["device_id"] = self.device_id
        await self.sink.on_telemetry(self.stamp_identity(data))

    # ------------------------------------------------------------------ diagnóstico
    def health(self) -> AdapterHealth:
        h = super().health()
        now = self._clock()
        h.read_only = self.read_only
        h.details = {
            "transport": "USB_SERIAL",
            "port": self.s.serial_port,
            "baudrate": self.s.serial_baudrate,
            "exclusive": self.s.serial_exclusive,
            "port_open": self._port_open,
            "frames_ok": self._counters["messages"],
            "frames_partial": self._stats["partial_frames"],
            "frames_discarded": self._counters["invalid"],
            "discard_reasons": dict(self._discards),
            "bytes_received": self._stats["bytes"],
            "device_resets": self._stats["resets"],
            "reconnects": self._stats["reconnects"],
            "last_frame_age_s": None
            if self._last_frame_at is None
            else round(now - self._last_frame_at, 1),
            "backoff_s": self._backoff_s,
            "session_synthetic": self._synthetic_session,
            "identity": "real: `boot`/`seq` del firmware"
            if self.protocol_active
            else "sintetizada por el adaptador (el firmware no informa sesión ni secuencia)",
            "device_clock": "ausente: fecha de medición NULL, rige la hora de recepción",
            "protocol": {
                "active": self.protocol_active,
                "version": sp.PROTOCOL_VERSION if self._proto_seen_at is not None else None,
                "commands_enabled": self.s.serial_commands_enabled,
                "capabilities": self._caps.public() if self._caps else None,
                "modes": dict(self._modes),
                "commands_sent": self._sent["cmd"],
                "heartbeats_sent": self._sent["hb"],
                "acks_received": self._stats["acks"],
                "nacks_received": self._stats["nacks"],
                "text_frames_ignored": self._stats["text_frames_ignored"],
                "pending_commands": len(self._pending),
            },
        }
        if self._state == "running" and not self._connected and self._last_error:
            h.state = "error"
        return h
