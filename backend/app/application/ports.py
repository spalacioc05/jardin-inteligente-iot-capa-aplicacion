"""Puertos (interfaces) que la capa de aplicación necesita del exterior."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Protocol

from app.domain.models import (
    Command,
    ConfigState,
    ConfigValues,
    DeviceCommand,
    Event,
    QualityError,
    Telemetry,
)


@dataclass(frozen=True)
class Principal:
    actor: str
    role: str  # admin | operator | viewer
    mode: str = "local"  # local_demo | token | cloud


class Publisher(Protocol):
    """Salida de datos hacia terceros (WebSocket local, cola de sincronización cloud...)."""

    async def telemetry(self, t: Telemetry, persisted: bool) -> None: ...
    async def event(self, e: Event) -> None: ...
    async def quality(self, q: QualityError) -> None: ...
    async def command(self, c: Command) -> None: ...
    async def config(self, c: ConfigState) -> None: ...
    async def status(self, status: dict[str, Any]) -> None: ...


class DeviceGateway(Protocol):
    """Acceso a los adaptadores activos desde los casos de uso."""

    async def send_command(self, device_id: str, cmd: DeviceCommand) -> None: ...
    async def send_config(self, device_id: str, version: int, values: ConfigValues) -> None: ...


class CompositePublisher:
    def __init__(self, *targets: Publisher) -> None:
        self.targets = list(targets)

    def add(self, target: Publisher) -> None:
        self.targets.append(target)

    async def telemetry(self, t: Telemetry, persisted: bool) -> None:
        for p in self.targets:
            await p.telemetry(t, persisted)

    async def event(self, e: Event) -> None:
        for p in self.targets:
            await p.event(e)

    async def quality(self, q: QualityError) -> None:
        for p in self.targets:
            await p.quality(q)

    async def command(self, c: Command) -> None:
        for p in self.targets:
            await p.command(c)

    async def config(self, c: ConfigState) -> None:
        for p in self.targets:
            await p.config(c)

    async def status(self, status: dict[str, Any]) -> None:
        for p in self.targets:
            await p.status(status)
