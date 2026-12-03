"""Contrato común de los adaptadores de comunicación con el dispositivo.

Un adaptador encapsula: telemetría, estado, configuración, comandos, confirmaciones y
conectividad. Los adaptadores *empujan* sus datos al `AdapterSink` (la capa de aplicación);
la aplicación sólo conoce esta interfaz.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from datetime import datetime
from typing import Protocol
from uuid import uuid4

from app.domain.models import (
    AdapterHealth,
    AdapterKind,
    CommandAck,
    ConfigValues,
    DeviceCommand,
    Event,
    Reason,
    utcnow,
)


class AdapterError(Exception):
    """Fallo controlado del adaptador (nunca expone trazas internas al cliente)."""

    def __init__(self, reason: Reason | str, message: str = "") -> None:
        self.reason = reason.value if isinstance(reason, Reason) else reason
        super().__init__(message or self.reason)


class AdapterSink(Protocol):
    async def on_telemetry(self, raw: dict) -> None: ...
    async def on_event(self, event: Event) -> None: ...
    async def on_ack(self, ack: CommandAck) -> None: ...
    async def on_config_state(
        self,
        applied: ConfigValues | None,
        version: int | None,
        ok: bool,
        reason: str | None = None,
    ) -> None: ...
    async def on_connectivity(self, connected: bool, reason: str | None = None) -> None: ...


class DeviceAdapter(ABC):
    kind: AdapterKind
    simulated: bool = False
    #: ¿la fuente sólo transmite? Si es True no se aceptan órdenes ni configuración (ver `DeviceManager.is_read_only`).
    read_only: bool = False

    def __init__(self, device_id: str) -> None:
        self.device_id = device_id
        self.sink: AdapterSink | None = None
        self._state: str = "stopped"
        self._connected = False
        self._last_message_at: datetime | None = None
        self._last_error: str | None = None
        self._counters = {"messages": 0, "invalid": 0, "duplicates": 0, "reconnects": 0}
        self.note: str | None = None
        # sesión sintética: sólo se usa si el dispositivo no envía `sesion_arranque`/`secuencia`
        self._synthetic_session = f"adp-{uuid4().hex[:10]}"
        self._synthetic_seq = 0

    def stamp_identity(self, data: dict) -> dict:
        """Garantiza la identidad (sesión de arranque, secuencia) de un mensaje de telemetría.

        Si el dispositivo ya las envía se respetan (la deduplicación depende de ellas). Si no
        (p. ej. HTTP/RainMaker que sólo exponen el estado), el adaptador sintetiza una sesión
        propia con prefijo `adp-` — marcada `es_sintetica` en la base de datos — y una secuencia
        monótona. Un reinicio del adaptador crea otra sesión: nunca se confunde con un duplicado.
        """
        if data.get("sesion_arranque") is None or data.get("secuencia") is None:
            self._synthetic_seq += 1
            data["sesion_arranque"] = self._synthetic_session
            data["secuencia"] = self._synthetic_seq
        return data

    # -- ciclo de vida
    @abstractmethod
    async def start(self, sink: AdapterSink) -> None: ...

    @abstractmethod
    async def stop(self) -> None: ...

    # -- operaciones hacia el dispositivo
    @abstractmethod
    async def send_command(self, cmd: DeviceCommand) -> None:
        """Entrega la orden al enlace. Lanza `AdapterError` si no pudo entregarse.

        Que la orden se *envíe* no implica que se haya *ejecutado*: eso sólo lo confirma `on_ack`.
        """

    @abstractmethod
    async def send_config(self, version: int, values: ConfigValues) -> None: ...

    # -- diagnóstico
    def health(self) -> AdapterHealth:
        return AdapterHealth(
            device_id=self.device_id,
            kind=self.kind,
            simulated=self.simulated,
            state=self._state,  # type: ignore[arg-type]
            connected=self._connected,
            last_message_at=self._last_message_at,
            last_error=self._last_error,
            messages_received=self._counters["messages"],
            invalid_messages=self._counters["invalid"],
            duplicates=self._counters["duplicates"],
            reconnects=self._counters["reconnects"],
            note=self.note,
            read_only=self.read_only,
        )

    # -- utilidades para subclases
    def _touch(self) -> None:
        self._last_message_at = utcnow()
        self._counters["messages"] += 1

    def _error(self, message: str) -> None:
        self._last_error = message[:300]
