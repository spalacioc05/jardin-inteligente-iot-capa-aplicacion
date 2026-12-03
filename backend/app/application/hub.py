"""Difusión WebSocket local con colas acotadas (un cliente lento nunca bloquea al resto)."""

from __future__ import annotations

import asyncio
import contextlib
import logging
from typing import Any

from fastapi import WebSocket

from app.domain.models import Command, ConfigState, Event, QualityError, Telemetry

log = logging.getLogger(__name__)


class _Client:
    def __init__(self, ws: WebSocket, devices: set[str] | None) -> None:
        self.ws = ws
        self.devices = devices
        self.queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=200)


class Hub:
    """Implementa el puerto `Publisher` para clientes WebSocket locales."""

    def __init__(self) -> None:
        self._clients: set[_Client] = set()

    @property
    def client_count(self) -> int:
        return len(self._clients)

    async def serve(self, ws: WebSocket, devices: set[str] | None = None) -> None:
        client = _Client(ws, devices)
        self._clients.add(client)
        sender = asyncio.create_task(self._sender(client))
        try:
            while True:
                msg = await ws.receive_text()  # sólo se atiende ping/keep-alive
                if msg == "ping":
                    client.queue.put_nowait({"type": "pong"})
        except Exception:  # desconexión del cliente
            log.debug("cliente WS desconectado")
        finally:
            self._clients.discard(client)
            sender.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await sender

    async def _sender(self, client: _Client) -> None:
        while True:
            msg = await client.queue.get()
            await client.ws.send_json(msg)

    def _broadcast(self, device_id: str | None, message: dict[str, Any]) -> None:
        for c in list(self._clients):
            if device_id and c.devices and device_id not in c.devices:
                continue
            try:
                c.queue.put_nowait(message)
            except asyncio.QueueFull:
                # cliente lento: se descarta el más antiguo y se avisa para que resincronice
                with contextlib.suppress(asyncio.QueueEmpty):
                    c.queue.get_nowait()
                with contextlib.suppress(asyncio.QueueFull):
                    c.queue.put_nowait({"type": "resync"})

    # -- Publisher
    async def telemetry(self, t: Telemetry, persisted: bool) -> None:
        self._broadcast(t.device_id, {"type": "telemetry", "data": t.model_dump(mode="json")})

    async def event(self, e: Event) -> None:
        self._broadcast(e.device_id, {"type": "event", "data": e.model_dump(mode="json")})

    async def quality(self, q: QualityError) -> None:
        return None  # los incidentes de calidad se consultan por REST; no se difunden

    async def command(self, c: Command) -> None:
        self._broadcast(c.device_id, {"type": "command", "data": c.model_dump(mode="json")})

    async def config(self, c: ConfigState) -> None:
        self._broadcast(c.device_id, {"type": "config", "data": c.model_dump(mode="json")})

    async def status(self, status: dict[str, Any]) -> None:
        self._broadcast(status.get("device_id"), {"type": "status", "data": status})
