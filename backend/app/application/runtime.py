"""DeviceManager: ciclo de vida de adaptadores, enrutamiento de mensajes y tareas de fondo."""

from __future__ import annotations

import asyncio
import contextlib
import logging
from datetime import timedelta

from app.application.command_service import CommandService
from app.application.config_service import ConfigService
from app.application.ingest import IngestService
from app.domain.catalog import MessageType
from app.domain.models import (
    AdapterHealth,
    AdapterKind,
    CommandAck,
    CommandKind,
    ConfigValues,
    DeviceCommand,
    DeviceInfo,
    Event,
    Reason,
    utcnow,
)
from app.infrastructure.adapters.base import AdapterError, AdapterSink, DeviceAdapter
from app.infrastructure.persistence.repository import Repository
from app.settings import Settings

log = logging.getLogger(__name__)


class _Sink(AdapterSink):
    """Puente entre un adaptador y los casos de uso, acotado a un único dispositivo."""

    def __init__(self, manager: DeviceManager, device_id: str) -> None:
        self.m = manager
        self.device_id = device_id

    async def on_telemetry(self, raw: dict) -> None:
        res = await self.m.ingest.handle_telemetry(self.device_id, raw)
        adapter = self.m.adapters.get(self.device_id)
        if adapter:
            adapter._last_message_at = utcnow()
            if res.invalid:
                adapter._counters["invalid"] += 1
                adapter._error(f"telemetría inválida: {res.invalid}")
            if res.duplicate:
                adapter._counters["duplicates"] += 1

    async def on_event(self, event: Event) -> None:
        await self.m.ingest.record_raw(
            self.device_id, MessageType.EVENTO, event.model_dump(mode="json")
        )
        await self.m.ingest.handle_event(self.device_id, event)

    async def on_ack(self, ack: CommandAck) -> None:
        await self.m.commands.handle_ack(self.device_id, ack)

    async def on_config_state(self, applied, version, ok, reason=None) -> None:
        await self.m.config.handle_device_config(self.device_id, applied, version, ok, reason)

    async def on_connectivity(self, connected: bool, reason: str | None = None) -> None:
        await self.m.ingest.set_connectivity(self.device_id, connected, reason)


class DeviceManager:
    """Implementa el puerto `DeviceGateway`."""

    def __init__(self, settings: Settings, repo: Repository, ingest: IngestService) -> None:
        self.settings = settings
        self.repo = repo
        self.ingest = ingest
        self.adapters: dict[str, DeviceAdapter] = {}
        self.config: ConfigService  # asignados por el contenedor de dependencias
        self.commands: CommandService
        self._tasks: list[asyncio.Task] = []

    # ------------------------------------------------------------------ adaptadores
    def build_adapter(self, kind: AdapterKind, device_id: str) -> DeviceAdapter:
        s = self.settings
        if kind is AdapterKind.SIMULATOR:
            from app.infrastructure.adapters.simulator import SimulatorAdapter

            return SimulatorAdapter(
                device_id, seed=s.simulator_seed, latency_s=s.simulator_latency_s
            )
        if kind is AdapterKind.HTTP:
            from app.infrastructure.adapters.http_adapter import DirectHttpAdapter

            return DirectHttpAdapter(device_id, s)
        if kind is AdapterKind.MQTT:
            from app.infrastructure.adapters.mqtt_adapter import MqttAdapter

            return MqttAdapter(device_id, s)
        if kind is AdapterKind.RAINMAKER:
            from app.infrastructure.adapters.rainmaker_adapter import RainMakerAdapter

            return RainMakerAdapter(device_id, s)
        if kind is AdapterKind.SERIAL_USB:
            from app.infrastructure.adapters.serial_usb_adapter import SerialUsbAdapter

            return SerialUsbAdapter(device_id, s)
        raise AdapterError("ADAPTADOR_NO_SOPORTADO", f"Adaptador no soportado: {kind}")

    def available_real_adapters(self) -> dict[str, str | None]:
        """Adaptadores reales y qué variable de entorno falta para activarlos (None = listo)."""
        s = self.settings
        return {
            "http": None if s.device_http_base_url else "DEVICE_HTTP_BASE_URL",
            "mqtt": None if s.mqtt_host else "MQTT_HOST",
            "rainmaker": None
            if (s.rainmaker_refresh_token.get_secret_value() and s.rainmaker_node_id)
            else "RAINMAKER_REFRESH_TOKEN / RAINMAKER_NODE_ID",
            "serial_usb": None if s.serial_port.strip() else "SERIAL_PORT",
        }

    async def attach(self, info: DeviceInfo, adapter: DeviceAdapter | None) -> None:
        await self.ingest.register_device(info)
        await self.config.get(info.id)
        if adapter is not None:
            old = self.adapters.pop(info.id, None)
            if old:
                await old.stop()
            self.adapters[info.id] = adapter
            await adapter.start(_Sink(self, info.id))

    async def switch_real_adapter(self, kind: AdapterKind) -> DeviceInfo:
        """Cambia la fuente del dispositivo REAL (nunca convierte datos simulados en reales)."""
        if kind in (AdapterKind.SIMULATOR, AdapterKind.NONE):
            raise AdapterError(
                "ADAPTADOR_NO_SOPORTADO",
                "El simulador es un dispositivo independiente y siempre está identificado como simulado.",
            )
        missing = self.available_real_adapters().get(kind.value)
        if missing:
            raise AdapterError("ADAPTADOR_SIN_CONFIGURAR", f"Falta configurar: {missing}")
        info = DeviceInfo(
            id=self.settings.device_id,
            name=self.settings.device_name,
            adapter=kind,
            simulated=False,
            description="Nodo ESP32 físico (datos reales)",
            created_at=utcnow(),
        )
        await self.attach(info, self.build_adapter(kind, info.id))
        return info

    def is_read_only(self, device_id: str) -> bool:
        """¿La fuente de este dispositivo sólo transmite (p. ej. USB serial con el firmware actual)?"""
        a = self.adapters.get(device_id)
        return bool(a and a.read_only)

    def supports_command(self, device_id: str, kind: CommandKind) -> bool:
        """¿La fuente puede entregar esta orden ahora? (USB serial: sólo lo que el firmware declaró)."""
        a = self.adapters.get(device_id)
        fn = getattr(a, "supported_commands", None)
        return kind in fn() if callable(fn) else True

    def command_ttl_cap_ms(self, device_id: str) -> int | None:
        a = self.adapters.get(device_id)
        return getattr(a, "command_ttl_cap_ms", None)

    def scenario(self, device_id: str) -> str | None:
        a = self.adapters.get(device_id)
        return getattr(a, "scenario", None)

    def health(self) -> list[AdapterHealth]:
        return [a.health() for a in self.adapters.values()]

    # ------------------------------------------------------------------ DeviceGateway
    async def send_command(self, device_id: str, cmd: DeviceCommand) -> None:
        a = self.adapters.get(device_id)
        if a is None:
            raise AdapterError(Reason.DISPOSITIVO_DESCONECTADO, "Sin adaptador activo")
        await a.send_command(cmd)

    async def send_config(self, device_id: str, version: int, values: ConfigValues) -> None:
        a = self.adapters.get(device_id)
        if a is None:
            raise AdapterError(Reason.DISPOSITIVO_DESCONECTADO, "Sin adaptador activo")
        await a.send_config(version, values)

    # ------------------------------------------------------------------ tareas de fondo
    def start_background(self) -> None:
        self._tasks = [
            asyncio.create_task(self._watchdog(), name="watchdog"),
            asyncio.create_task(self._expirer(), name="command-expirer"),
            asyncio.create_task(self._retention(), name="retention"),
        ]

    async def stop(self) -> None:
        for t in self._tasks:
            t.cancel()
        for t in self._tasks:
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await t
        for a in list(self.adapters.values()):
            with contextlib.suppress(Exception):
                await a.stop()

    async def _watchdog(self) -> None:
        while True:
            await asyncio.sleep(2)
            for device_id in list(self.adapters):
                try:
                    await self.ingest.check_staleness(device_id)
                except Exception:  # pragma: no cover
                    log.exception("watchdog")

    async def _expirer(self) -> None:
        while True:
            await asyncio.sleep(1)
            try:
                await self.commands.expire_due()
            except Exception:  # pragma: no cover
                log.exception("expirador de órdenes")

    async def _retention(self) -> None:
        while True:
            try:
                cutoff = utcnow() - timedelta(days=self.settings.retention_days)
                n = await self.repo.prune_telemetry(cutoff)
                m = await self.repo.prune_events(
                    cutoff - timedelta(days=self.settings.retention_days)
                )
                raw = await self.repo.prune_raw(
                    utcnow() - timedelta(days=self.settings.raw_retention_days)
                )
                if n or m or raw:
                    log.info(
                        "retención: %s telemetrías, %s eventos y %s mensajes crudos eliminados",
                        n,
                        m,
                        raw,
                    )
            except Exception:  # pragma: no cover
                log.exception("retención")
            await asyncio.sleep(self.settings.retention_run_every_s)
