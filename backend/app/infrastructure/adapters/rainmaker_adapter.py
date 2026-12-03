"""RainMakerAdapter: integración ESP RainMaker por REST (PENDIENTE DE VALIDACIÓN FÍSICA).

Endpoints verificados en el código fuente del cliente oficial `esp-rainmaker-cli`
(github.com/espressif/esp-rainmaker-cli, rmaker_lib/*.py), NO en un contrato formal:
  - POST {base}/login2            body {"refreshtoken": ...} → {"accesstoken", "idtoken"}
  - GET  {base}/user/nodes/params?nodeid=<id>
  - PUT  {base}/user/nodes/params  body [{"node_id": "<id>", "payload": {...}}]
  - GET  {base}/user/nodes/status?nodeid=<id>
  - cabecera `Authorization: <idtoken>` (sin prefijo Bearer)
NO verificado: login inicial con usuario/contraseña (es OAuth por navegador), forma exacta de las
respuestas de params/status, errores de nodo fuera de línea y límites de frecuencia. Por eso el
análisis es defensivo y el adaptador se declara `pending_validation`.
El mapeo parámetro→variable depende del firmware RainMaker y es configurable (RAINMAKER_PARAM_MAP).
"""

from __future__ import annotations

import asyncio
import base64
import contextlib
import json
import logging
import time
from typing import Any

import httpx

from app.domain.models import (
    AdapterKind,
    CommandAck,
    CommandKind,
    ConfigValues,
    DeviceCommand,
    Reason,
    utcnow,
)
from app.infrastructure.adapters.base import AdapterError, AdapterSink, DeviceAdapter
from app.settings import Settings

log = logging.getLogger(__name__)

# Supuesto por defecto (a reemplazar con los nombres reales del firmware RainMaker)
DEFAULT_PARAM_MAP: dict[str, list[str]] = {
    "humedad_suelo": ["Jardin", "Humedad suelo"],
    "distancia_tanque_cm": ["Jardin", "Distancia tanque"],
    "iluminacion_pct": ["Jardin", "Iluminacion ambiente"],
    "temperatura_ambiente": ["Jardin", "Temperatura"],
    "humedad_ambiente": ["Jardin", "Humedad aire"],
    "bomba": ["Jardin", "Bomba"],
    "iluminacion": ["Jardin", "Iluminacion"],
    "buzzer": ["Jardin", "Buzzer"],
    "bloqueo_tiempo": ["Jardin", "Bloqueo por tiempo"],
}


def _jwt_exp(token: str) -> float:
    try:
        body = token.split(".")[1]
        body += "=" * (-len(body) % 4)
        return float(json.loads(base64.urlsafe_b64decode(body))["exp"])
    except (IndexError, ValueError, KeyError):
        return 0.0


class RainMakerAdapter(DeviceAdapter):
    kind = AdapterKind.RAINMAKER

    def __init__(
        self, device_id: str, settings: Settings, *, client: httpx.AsyncClient | None = None
    ) -> None:
        super().__init__(device_id)
        self.s = settings
        if not (settings.rainmaker_refresh_token.get_secret_value() and settings.rainmaker_node_id):
            raise AdapterError(
                "ADAPTADOR_SIN_CONFIGURAR", "Faltan RAINMAKER_REFRESH_TOKEN / RAINMAKER_NODE_ID"
            )
        self._client = client or httpx.AsyncClient(
            base_url=settings.rainmaker_base_url.rstrip("/"),
            timeout=httpx.Timeout(8.0, connect=4.0),
        )
        self._owns = client is None
        self._idtoken = ""
        self._exp = 0.0
        self._task: asyncio.Task | None = None
        self._pending: dict[str, tuple[DeviceCommand, str]] = {}
        self.map = DEFAULT_PARAM_MAP
        if settings.rainmaker_param_map:
            self.map = json.loads(settings.rainmaker_param_map)
        self.note = (
            "Integración pendiente de validación física: endpoints tomados del cliente oficial, "
            "sin nodo aprovisionado probado."
        )

    # ------------------------------------------------------------------ auth
    async def _token(self) -> str:
        if self._idtoken and time.time() < self._exp - 60:
            return self._idtoken
        r = await self._client.post(
            "/login2", json={"refreshtoken": self.s.rainmaker_refresh_token.get_secret_value()}
        )
        r.raise_for_status()
        data = r.json()
        if "idtoken" not in data or "accesstoken" not in data:
            raise ValueError("respuesta de login2 sin tokens")
        self._idtoken = data["idtoken"]
        self._exp = _jwt_exp(data["accesstoken"])
        return self._idtoken

    async def _request(self, method: str, path: str, **kw) -> Any:
        headers = {"Authorization": await self._token(), "Content-Type": "application/json"}
        r = await self._client.request(method, path, headers=headers, **kw)
        if r.status_code == 401:  # token vencido: una renovación y un reintento
            self._idtoken = ""
            headers["Authorization"] = await self._token()
            r = await self._client.request(method, path, headers=headers, **kw)
        r.raise_for_status()
        return r.json() if r.content else None

    # ------------------------------------------------------------------ ciclo de vida
    async def start(self, sink: AdapterSink) -> None:
        self.sink = sink
        self._state = "pending_validation"
        self._task = asyncio.create_task(self._poll_loop(), name=f"rainmaker-{self.device_id}")

    async def stop(self) -> None:
        self._state = "stopped"
        if self._task:
            self._task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._task
        if self._owns:
            await self._client.aclose()

    async def _poll_loop(self) -> None:
        delay = self.s.rainmaker_poll_s
        while True:
            ok = await self.poll_once()
            delay = self.s.rainmaker_poll_s if ok else min(120.0, delay * 2)
            await asyncio.sleep(delay)

    # ------------------------------------------------------------------ lectura
    @staticmethod
    def _dig(params: dict, path: list[str]) -> Any:
        node: Any = params
        for key in path:
            if not isinstance(node, dict) or key not in node:
                return None
            node = node[key]
        return node

    def params_to_telemetry(self, params: dict) -> dict[str, Any]:
        # sin `recorded_at`: RainMaker no entrega una hora de medición verificada; la ingesta
        # registrará origen RECEPCION en lugar de hacer pasar la hora local por medición.
        out: dict[str, Any] = {"device_id": self.device_id}
        for field, path in self.map.items():
            value = self._dig(params, path)
            if value is not None:  # ausente = desconocido (nunca cero)
                out[field] = value
        return out

    async def poll_once(self) -> bool:
        assert self.sink is not None
        node = self.s.rainmaker_node_id
        try:
            status = await self._request("GET", "/user/nodes/status", params={"nodeid": node})
            connected = self._parse_connected(status)
            if connected is False:  # nodo desconectado: no se consultan parámetros obsoletos
                self._connected = False
                await self.sink.on_connectivity(False, "nodo desconectado en RainMaker")
                return True
            params = await self._request("GET", "/user/nodes/params", params={"nodeid": node})
        except (httpx.HTTPError, ValueError) as exc:
            self._error(f"{type(exc).__name__}: {exc}")
            self._connected = False
            await self.sink.on_connectivity(False, "RainMaker no accesible")
            return False
        if not isinstance(params, dict) or params.get("status") == "failure":
            self._counters["invalid"] += 1
            return False
        self._connected = True
        self._touch()
        telemetry = self.params_to_telemetry(params)
        await self.sink.on_telemetry(self.stamp_identity(telemetry))
        self._check_pending(telemetry)
        return True

    @staticmethod
    def _parse_connected(status: Any) -> bool | None:
        """Forma de la respuesta NO verificada: sólo se acepta lo que se pueda leer sin ambigüedad."""
        if isinstance(status, dict):
            conn = status.get("connectivity", status)
            if isinstance(conn, dict) and isinstance(conn.get("connected"), bool):
                return conn["connected"]
        return None

    # ------------------------------------------------------------------ escritura
    def _param_payload(self, cmd: DeviceCommand) -> dict:
        key = {"RIEGO_MANUAL": "bomba", "ILUMINACION_MANUAL": "iluminacion"}.get(cmd.comando.value)
        if key is None or key not in self.map:
            raise AdapterError(Reason.COMANDO_NO_SOPORTADO, "Orden no mapeada en RainMaker")
        path = self.map[key]
        return {path[0]: {path[1]: cmd.estado == "ON"}}

    async def send_command(self, cmd: DeviceCommand) -> None:
        if cmd.comando not in (CommandKind.RIEGO_MANUAL, CommandKind.ILUMINACION_MANUAL):
            raise AdapterError(Reason.COMANDO_NO_SOPORTADO, "Orden no soportada por RainMaker")
        payload = self._param_payload(cmd)
        try:
            res = await self._request(
                "PUT",
                "/user/nodes/params",
                content=json.dumps([{"node_id": self.s.rainmaker_node_id, "payload": payload}]),
            )
        except (httpx.HTTPError, ValueError) as exc:
            raise AdapterError(
                Reason.ERROR_DE_ENVIO, "RainMaker rechazó o no recibió la orden"
            ) from exc
        if isinstance(res, list) and any(i.get("status") not in (None, "success") for i in res):
            raise AdapterError(Reason.ERROR_DE_ENVIO, "RainMaker no aceptó la actualización")
        # RainMaker no ofrece confirmación de ejecución: se confirma sólo si el parámetro
        # reportado por el nodo coincide antes de que caduque la orden.
        self._pending[cmd.command_id] = (
            cmd,
            "bomba" if cmd.comando is CommandKind.RIEGO_MANUAL else "iluminacion",
        )

    def _check_pending(self, telemetry: dict) -> None:
        for cid, (cmd, field) in list(self._pending.items()):
            if utcnow() > cmd.expires_at:
                del self._pending[cid]
                continue
            reported = telemetry.get(field)
            if reported is not None and reported == (cmd.estado == "ON"):
                del self._pending[cid]
                if self.sink:
                    asyncio.get_running_loop().create_task(
                        self.sink.on_ack(
                            CommandAck(
                                command_id=cid,
                                estado="CONFIRMADO",
                                bomba=telemetry.get("bomba"),
                                iluminacion=telemetry.get("iluminacion"),
                            )
                        )
                    )

    async def send_config(self, version: int, values: ConfigValues) -> None:
        raise AdapterError(
            Reason.COMANDO_NO_SOPORTADO, "La configuración por RainMaker aún no está mapeada"
        )
