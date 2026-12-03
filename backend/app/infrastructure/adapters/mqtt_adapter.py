"""MqttAdapter: Mosquitto sobre TLS (8883) con CA personalizada y verificación de servidor.

Tópicos existentes: jardin/telemetria · jardin/eventos · jardin/riego · jardin/comandos
Tópicos propuestos: jardin/comandos/ack · jardin/configuracion/set · jardin/configuracion/state
                    · jardin/estado
Nunca se publican órdenes con `retain`. Jamás se desactiva la validación TLS.
"""

from __future__ import annotations

import asyncio
import json
import logging
import ssl
from collections import OrderedDict
from collections.abc import Callable
from typing import Any

import paho.mqtt.client as mqtt
from pydantic import ValidationError

from app.domain.models import (
    AdapterKind,
    CommandAck,
    ConfigValues,
    DeviceCommand,
    Event,
    EventType,
    Reason,
    Severity,
    utcnow,
)
from app.infrastructure.adapters.base import AdapterError, AdapterSink, DeviceAdapter
from app.settings import Settings

log = logging.getLogger(__name__)

T_TELEMETRY = "jardin/telemetria"
T_EVENTS = "jardin/eventos"
T_IRRIGATION = "jardin/riego"
T_COMMANDS = "jardin/comandos"
T_ACK = "jardin/comandos/ack"
T_CONFIG_SET = "jardin/configuracion/set"
T_CONFIG_STATE = "jardin/configuracion/state"
T_STATE = "jardin/estado"
SUBSCRIBE = [T_TELEMETRY, T_EVENTS, T_IRRIGATION, T_ACK, T_CONFIG_STATE, T_STATE]
MAX_PAYLOAD = 16 * 1024


def default_client_factory(client_id: str) -> mqtt.Client:
    return mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=client_id, clean_session=True)


class MqttAdapter(DeviceAdapter):
    kind = AdapterKind.MQTT

    def __init__(
        self,
        device_id: str,
        settings: Settings,
        *,
        client_factory: Callable[[str], Any] = default_client_factory,
    ) -> None:
        super().__init__(device_id)
        self.s = settings
        if not settings.mqtt_host:
            raise AdapterError("ADAPTADOR_SIN_CONFIGURAR", "MQTT_HOST no definido")
        self._factory = client_factory
        self._client: Any = None
        self._loop: asyncio.AbstractEventLoop | None = None
        self._seen: OrderedDict[str, None] = OrderedDict()
        self.note = "Compatibilidad con Mosquitto; confirmaciones requieren jardin/comandos/ack."

    # ------------------------------------------------------------------ ciclo de vida
    async def start(self, sink: AdapterSink) -> None:
        self.sink = sink
        self._loop = asyncio.get_running_loop()
        s = self.s
        c = self._factory(s.mqtt_client_id)
        if s.mqtt_username:
            c.username_pw_set(s.mqtt_username, s.mqtt_password.get_secret_value())
        # TLS obligatorio con verificación de cadena y de nombre del servidor.
        c.tls_set(
            ca_certs=s.mqtt_ca_cert_path or None,
            certfile=s.mqtt_client_cert_path or None,
            keyfile=s.mqtt_client_key_path or None,
            cert_reqs=ssl.CERT_REQUIRED,
            tls_version=ssl.PROTOCOL_TLS_CLIENT,
        )
        c.tls_insecure_set(False)
        c.reconnect_delay_set(min_delay=1, max_delay=60)
        c.on_connect = self._on_connect
        c.on_disconnect = self._on_disconnect
        c.on_message = self._on_message
        self._client = c
        self._state = "running"
        c.connect_async(s.mqtt_host, s.mqtt_port, keepalive=s.mqtt_keepalive_s)
        c.loop_start()

    async def stop(self) -> None:
        self._state = "stopped"
        self._connected = False
        if self._client is not None:
            self._client.disconnect()
            self._client.loop_stop()

    # ------------------------------------------------------------------ callbacks (hilo paho)
    def _on_connect(self, client, userdata, flags, reason_code, properties=None) -> None:
        ok = not getattr(reason_code, "is_failure", False) and reason_code != 135
        if not ok:
            self._error(f"conexión rechazada: {reason_code}")
            return
        self._connected = True
        if self._counters["messages"] or self._last_error:
            self._counters["reconnects"] += 1
        # QoS 1 en todo; la suscripción se renueva en cada (re)conexión
        client.subscribe([(t, 1) for t in SUBSCRIBE])

    def _on_disconnect(self, client, userdata, *args) -> None:
        self._connected = False
        self._error("desconectado del broker (reconexión automática)")

    def _on_message(self, client, userdata, msg) -> None:
        if self._loop is None:
            return
        asyncio.run_coroutine_threadsafe(self.handle_message(msg.topic, msg.payload), self._loop)

    # ------------------------------------------------------------------ procesamiento
    async def handle_message(self, topic: str, payload: bytes) -> None:
        """Valida y enruta un mensaje. Público para pruebas con brokers simulados."""
        assert self.sink is not None
        if len(payload) > MAX_PAYLOAD:
            self._counters["invalid"] += 1
            return
        try:
            data = json.loads(payload)
        except (ValueError, UnicodeDecodeError):
            if topic == T_STATE and payload.strip().lower() in (b"online", b"offline"):
                await self.sink.on_connectivity(
                    payload.strip().lower() == b"online", "mensaje de disponibilidad"
                )
                self._touch()
                return
            self._counters["invalid"] += 1
            self._error(f"JSON inválido en {topic}")
            return
        if not isinstance(data, dict):
            self._counters["invalid"] += 1
            return
        did = data.get("device_id")
        if did is not None and did != self.device_id:
            return  # mensaje de otro nodo
        self._touch()
        try:
            if topic == T_TELEMETRY:
                mid = data.get("message_id")
                if data.get("sesion_arranque") is not None and data.get("secuencia") is not None:
                    mid = f"{data['sesion_arranque']}:{data['secuencia']}"  # identidad del contrato
                if mid is not None:
                    if mid in self._seen:
                        self._counters["duplicates"] += 1
                        return
                    self._seen[mid] = None
                    if len(self._seen) > 2048:
                        self._seen.popitem(last=False)
                data.setdefault("device_id", self.device_id)
                # mensajes simplificados (sin sesión/secuencia): el adaptador sintetiza la identidad
                await self.sink.on_telemetry(self.stamp_identity(data))
            elif topic == T_ACK:
                await self.sink.on_ack(CommandAck.model_validate(data))
            elif topic == T_CONFIG_STATE:
                values = ConfigValues.model_validate(data.get("values", {}))
                await self.sink.on_config_state(
                    values,
                    int(data["version"]),
                    data.get("ok") is True,
                    data.get("motivo"),  # sin «ok» explícito no se confirma
                )
            elif topic == T_STATE:
                await self.sink.on_connectivity(bool(data.get("online")), data.get("motivo"))
            elif topic in (T_EVENTS, T_IRRIGATION):
                text = data.get("mensaje") or data.get("evento") or data.get("tipo")
                if text:
                    await self.sink.on_event(
                        Event(
                            device_id=self.device_id,
                            type=EventType.SYSTEM,
                            severity=Severity.INFO,
                            message=f"{topic.split('/')[-1].capitalize()}: {text}",
                            details={"topic": topic, "payload": data},
                            occurred_at=utcnow(),
                        )
                    )
        except (ValidationError, KeyError, ValueError, TypeError) as exc:
            self._counters["invalid"] += 1
            self._error(f"{topic}: {type(exc).__name__}")

    # ------------------------------------------------------------------ publicación
    def _publish(self, topic: str, payload: dict) -> None:
        if self._client is None or not self._connected:
            raise AdapterError(Reason.ERROR_DE_ENVIO, "Sin conexión con el broker MQTT")
        info = self._client.publish(topic, json.dumps(payload, default=str), qos=1, retain=False)
        if info.rc != mqtt.MQTT_ERR_SUCCESS:
            raise AdapterError(Reason.ERROR_DE_ENVIO, f"publicación fallida rc={info.rc}")

    async def send_command(self, cmd: DeviceCommand) -> None:
        self._publish(T_COMMANDS, cmd.model_dump(mode="json"))

    async def send_config(self, version: int, values: ConfigValues) -> None:
        self._publish(
            T_CONFIG_SET,
            {
                "schema_version": 1,
                "device_id": self.device_id,
                "version": version,
                "values": values.model_dump(),
            },
        )
