"""DirectHttpAdapter: conexión directa con la ESP32 por su IP local (HTTPX).

Contrato propuesto (NO verificado contra el firmware actual; ver contracts/http-api.md):
GET /api/status · GET /api/telemetry · GET /api/config · PUT /api/config · POST /api/commands
"""

from __future__ import annotations

import asyncio
import contextlib
import logging

import httpx
from pydantic import ValidationError

from app.domain.models import (
    AdapterKind,
    CommandAck,
    ConfigValues,
    DeviceCommand,
    Reason,
)
from app.infrastructure.adapters.base import AdapterError, AdapterSink, DeviceAdapter
from app.settings import Settings

log = logging.getLogger(__name__)

FAILURES_BEFORE_OFFLINE = 3
MAX_BACKOFF_S = 30.0


class DirectHttpAdapter(DeviceAdapter):
    kind = AdapterKind.HTTP

    def __init__(
        self, device_id: str, settings: Settings, *, client: httpx.AsyncClient | None = None
    ) -> None:
        super().__init__(device_id)
        self.s = settings
        if not settings.device_http_base_url:
            raise AdapterError("ADAPTADOR_SIN_CONFIGURAR", "DEVICE_HTTP_BASE_URL no definido")
        self._client = client
        self._owns_client = client is None
        self._task: asyncio.Task | None = None
        self._failures = 0
        self._was_down = False
        self._config_version_seen: int | None = None
        self.note = "Contrato HTTP propuesto: el firmware actual puede no implementarlo."

    # ------------------------------------------------------------------ ciclo de vida
    def _build_client(self) -> httpx.AsyncClient:
        s = self.s
        headers = {"accept": "application/json"}
        token = s.device_http_token.get_secret_value()
        if token:
            headers["authorization"] = f"Bearer {token}"
        auth = None
        if s.device_http_username:
            auth = httpx.BasicAuth(
                s.device_http_username, s.device_http_password.get_secret_value()
            )
        return httpx.AsyncClient(
            base_url=s.device_http_base_url.rstrip("/"),
            headers=headers,
            auth=auth,
            timeout=httpx.Timeout(
                s.device_http_timeout_s, connect=min(2.0, s.device_http_timeout_s)
            ),
            follow_redirects=False,
        )

    async def start(self, sink: AdapterSink) -> None:
        self.sink = sink
        self._client = self._client or self._build_client()
        self._state = "running"
        self._task = asyncio.create_task(self._poll_loop(), name=f"http-{self.device_id}")

    async def stop(self) -> None:
        self._state = "stopped"
        self._connected = False
        if self._task:
            self._task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._task
        if self._client and self._owns_client:
            await self._client.aclose()

    # ------------------------------------------------------------------ polling
    async def _poll_loop(self) -> None:
        delay = self.s.device_http_poll_s
        while True:
            ok = await self.poll_once()
            delay = (
                self.s.device_http_poll_s
                if ok
                else min(MAX_BACKOFF_S, max(delay, self.s.device_http_poll_s) * 2)
            )
            await asyncio.sleep(delay)

    async def _get_json(self, path: str) -> dict:
        assert self._client is not None
        r = await self._client.get(path)
        r.raise_for_status()
        data = r.json()
        if not isinstance(data, dict):
            raise ValueError("la respuesta no es un objeto JSON")
        return data

    async def poll_once(self) -> bool:
        """Una lectura de telemetría. Devuelve True si el dispositivo respondió y es válida."""
        assert self.sink is not None
        try:
            data = await self._get_json(self.s.device_http_path_telemetry)
        except (httpx.HTTPError, ValueError) as exc:
            self._failures += 1
            self._error(f"{type(exc).__name__}: {exc}")
            self._connected = False
            if self._failures >= FAILURES_BEFORE_OFFLINE and not self._was_down:
                self._was_down = True
                await self.sink.on_connectivity(
                    False, f"sin respuesta HTTP ({self._failures} fallos)"
                )
            return False
        self._failures = 0
        if self._was_down:
            self._counters["reconnects"] += 1
            self._was_down = False
        if not self._connected:
            self._connected = True
        self._touch()
        data.setdefault("device_id", self.device_id)
        await self.sink.on_telemetry(self.stamp_identity(data))
        await self._sync_config()
        return True

    async def _sync_config(self) -> None:
        try:
            data = await self._get_json(self.s.device_http_path_config)
            version = int(data["version"])
            if version == self._config_version_seen:
                return
            values = ConfigValues.model_validate(data["values"])
        except (httpx.HTTPError, ValueError, KeyError, ValidationError, TypeError):
            return  # la configuración es opcional en el contrato propuesto
        self._config_version_seen = version
        assert self.sink is not None
        await self.sink.on_config_state(values, version, True)

    # ------------------------------------------------------------------ operaciones
    async def send_command(self, cmd: DeviceCommand) -> None:
        assert self._client is not None
        try:
            r = await self._client.post(
                self.s.device_http_path_commands, json=cmd.model_dump(mode="json")
            )
        except httpx.HTTPError as exc:
            self._error(f"POST comandos: {exc}")
            raise AdapterError(Reason.ERROR_DE_ENVIO, "El dispositivo no respondió") from exc
        if r.status_code >= 400 and r.status_code not in (409, 422):
            raise AdapterError(Reason.ERROR_DE_ENVIO, f"HTTP {r.status_code}")
        # El dispositivo puede confirmar de forma síncrona; 202 sin cuerpo = sin ack aún.
        try:
            body = r.json() if r.content else None
            if isinstance(body, dict) and "estado" in body:
                body.setdefault("command_id", cmd.command_id)
                ack = CommandAck.model_validate(body)
                if ack.command_id == cmd.command_id and self.sink:
                    await self.sink.on_ack(ack)
        except (ValueError, ValidationError):
            self._counters["invalid"] += 1

    async def send_config(self, version: int, values: ConfigValues) -> None:
        assert self._client is not None
        payload = {"version": version, "values": values.model_dump()}
        try:
            r = await self._client.put(self.s.device_http_path_config, json=payload)
        except httpx.HTTPError as exc:
            raise AdapterError(Reason.ERROR_DE_ENVIO, "El dispositivo no respondió") from exc
        if r.status_code in (400, 409, 422):
            if self.sink:
                await self.sink.on_config_state(None, version, False, f"HTTP {r.status_code}")
            return
        if r.status_code >= 400:
            raise AdapterError(Reason.ERROR_DE_ENVIO, f"HTTP {r.status_code}")
        if self.sink:
            # sólo se confirma lo que el dispositivo declara aplicado (eco validado)
            try:
                body = r.json()
                applied = ConfigValues.model_validate(body["values"])
                await self.sink.on_config_state(applied, int(body["version"]), True)
                self._config_version_seen = int(body["version"])
            except (ValueError, KeyError, ValidationError, TypeError):
                pass  # sin eco válido: permanece PENDIENTE
