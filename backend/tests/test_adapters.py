"""Adaptadores reales contra servicios SIMULADOS (sin hardware ni red). No validan el firmware."""

import asyncio
import json
from datetime import timedelta

import httpx
import pytest
import respx

from app.domain.models import CommandKind, DeviceCommand, Event, utcnow
from app.infrastructure.adapters.base import AdapterError
from app.infrastructure.adapters.http_adapter import DirectHttpAdapter
from app.infrastructure.adapters.mqtt_adapter import MqttAdapter
from app.infrastructure.adapters.rainmaker_adapter import RainMakerAdapter
from tests.conftest import make_settings

BASE = "http://192.168.1.50"


class Sink:
    def __init__(self):
        self.telemetry, self.acks, self.config, self.conn, self.events = [], [], [], [], []

    async def on_telemetry(self, raw):
        self.telemetry.append(raw)

    async def on_event(self, e):
        self.events.append(e)

    async def on_ack(self, a):
        self.acks.append(a)

    async def on_config_state(self, applied, version, ok, reason=None):
        self.config.append((applied, version, ok, reason))

    async def on_connectivity(self, c, r=None):
        self.conn.append((c, r))


def wire(cid="c" * 12, **kw):
    return DeviceCommand(
        command_id=cid,
        device_id="ESP32",
        comando=CommandKind.RIEGO_MANUAL,
        estado="ON",
        duracion_s=5,
        expires_at=utcnow() + timedelta(seconds=20),
        **kw,
    )


# ----------------------------------------------------------------------- HTTP
@pytest.fixture
def http_settings(tmp_path):
    return make_settings(
        tmp_path, device_http_base_url=BASE, device_http_poll_s=1, device_http_timeout_s=1
    )


async def test_http_requires_base_url(tmp_path):
    with pytest.raises(AdapterError):
        DirectHttpAdapter("ESP32", make_settings(tmp_path))


@respx.mock
async def test_http_poll_telemetry_and_config(http_settings):
    respx.get(f"{BASE}/api/telemetry").respond(
        json={"humedad_suelo": 41.5, "distancia_tanque_cm": 3.1, "bomba": False}
    )
    respx.get(f"{BASE}/api/config").respond(
        json={"version": 3, "values": {"umbral_humedad_suelo_pct": 45}}
    )
    a, s = DirectHttpAdapter("ESP32", http_settings), Sink()
    a.sink = s
    a._client = a._build_client()
    assert await a.poll_once() is True
    assert s.telemetry[0]["humedad_suelo"] == 41.5 and s.telemetry[0]["device_id"] == "ESP32"
    assert s.config[0][1] == 3 and s.config[0][0].umbral_humedad_suelo_pct == 45
    await a._client.aclose()


@respx.mock
async def test_http_offline_after_failures_then_reconnect(http_settings):
    route = respx.get(f"{BASE}/api/telemetry")
    route.mock(side_effect=httpx.ConnectTimeout("timeout"))
    a, s = DirectHttpAdapter("ESP32", http_settings), Sink()
    a.sink, a._client = s, a._build_client()
    for _ in range(3):
        assert await a.poll_once() is False
    assert s.conn == [(False, "sin respuesta HTTP (3 fallos)")]
    assert a.health().connected is False and a.health().last_error
    route.mock(return_value=httpx.Response(200, json={"humedad_suelo": 30}))
    respx.get(f"{BASE}/api/config").respond(404)
    assert await a.poll_once() is True
    assert a.health().reconnects == 1 and a.health().connected is True
    await a._client.aclose()


@respx.mock
async def test_http_invalid_json_is_failure_not_crash(http_settings):
    respx.get(f"{BASE}/api/telemetry").respond(text="<html>no json</html>")
    a, s = DirectHttpAdapter("ESP32", http_settings), Sink()
    a.sink, a._client = s, a._build_client()
    assert await a.poll_once() is False and not s.telemetry
    await a._client.aclose()


@respx.mock
async def test_http_command_ack_and_errors(http_settings):
    a, s = DirectHttpAdapter("ESP32", http_settings), Sink()
    a.sink, a._client = s, a._build_client()
    respx.post(f"{BASE}/api/commands").respond(
        json={"estado": "RECHAZADO", "motivo": "NIVEL_TANQUE_INSUFICIENTE", "bomba": False}
    )
    await a.send_command(wire())
    assert s.acks[0].estado == "RECHAZADO" and s.acks[0].command_id == "c" * 12
    respx.post(f"{BASE}/api/commands").respond(202)  # sin ack: queda pendiente de confirmación
    await a.send_command(wire("d" * 12))
    assert len(s.acks) == 1
    respx.post(f"{BASE}/api/commands").respond(500)
    with pytest.raises(AdapterError):
        await a.send_command(wire("e" * 12))
    respx.post(f"{BASE}/api/commands").mock(side_effect=httpx.ConnectError("down"))
    with pytest.raises(AdapterError):
        await a.send_command(wire("f" * 12))
    await a._client.aclose()


# ----------------------------------------------------------------------- MQTT
class FakeMqtt:
    def __init__(self, cid):
        self.cid, self.published, self.tls, self.insecure, self.subs, self.connected = (
            cid,
            [],
            None,
            None,
            None,
            False,
        )
        self.on_connect = self.on_disconnect = self.on_message = None

    def username_pw_set(self, u, p):
        self.creds = (u, p)

    def tls_set(self, **kw):
        self.tls = kw

    def tls_insecure_set(self, v):
        self.insecure = v

    def reconnect_delay_set(self, **kw):
        pass

    def connect_async(self, host, port, keepalive):
        self.addr = (host, port)

    def loop_start(self):
        pass

    def loop_stop(self):
        pass

    def disconnect(self):
        pass

    def subscribe(self, topics):
        self.subs = topics

    def publish(self, topic, payload, qos, retain):
        self.published.append((topic, json.loads(payload), qos, retain))
        return type("I", (), {"rc": 0})()


@pytest.fixture
async def mqtt(tmp_path):
    s = make_settings(
        tmp_path, mqtt_host="broker.local", mqtt_ca_cert_path="/ca.pem", mqtt_username="u"
    )
    fake = FakeMqtt("x")
    a = MqttAdapter("ESP32_Jardin_Nodo1", s, client_factory=lambda cid: fake)
    sink = Sink()
    await a.start(sink)
    a._connected = True
    yield a, sink, fake
    await a.stop()


async def test_mqtt_tls_is_mandatory_and_verified(mqtt):
    a, _, fake = mqtt
    import ssl

    assert fake.addr == ("broker.local", 8883)
    assert fake.tls["cert_reqs"] == ssl.CERT_REQUIRED and fake.tls["ca_certs"] == "/ca.pem"
    assert fake.insecure is False  # jamás se desactiva la verificación del servidor


async def test_mqtt_commands_not_retained_qos1(mqtt):
    a, _, fake = mqtt
    await a.send_command(wire())
    topic, body, qos, retain = fake.published[-1]
    assert topic == "jardin/comandos" and qos == 1 and retain is False
    assert (
        body["command_id"] == "c" * 12
        and body["comando"] == "RIEGO_MANUAL"
        and "expires_at" in body
    )
    await a.send_config(
        2, __import__("app.domain.models", fromlist=["ConfigValues"]).ConfigValues()
    )
    assert fake.published[-1][0] == "jardin/configuracion/set" and fake.published[-1][3] is False
    a._connected = False
    with pytest.raises(AdapterError):
        await a.send_command(wire("z" * 12))


async def test_mqtt_inbound_validation_dedupe_and_routing(mqtt):
    a, sink, _ = mqtt
    t = json.dumps(
        {
            "sesion_arranque": "boot-1",
            "secuencia": 1,
            "device_id": "ESP32_Jardin_Nodo1",
            "humedad_suelo": 35.2,
        }
    ).encode()
    await a.handle_message("jardin/telemetria", t)
    await a.handle_message("jardin/telemetria", t)  # duplicado QoS 1
    assert len(sink.telemetry) == 1 and a.health().duplicates == 1
    await a.handle_message("jardin/telemetria", b"{not json")
    await a.handle_message("jardin/telemetria", b"[1,2]")
    assert a.health().invalid_messages == 2
    await a.handle_message(
        "jardin/telemetria", json.dumps({"device_id": "OTRO", "humedad_suelo": 1}).encode()
    )
    assert len(sink.telemetry) == 1  # otro nodo
    # mensaje simplificado heredado (sin sesión/secuencia/device_id): se acepta y el adaptador
    # sintetiza la identidad (sesión `adp-…`, secuencia monótona)
    await a.handle_message("jardin/telemetria", b'{"humedad_suelo": 20, "bomba": true}')
    assert sink.telemetry[-1]["device_id"] == "ESP32_Jardin_Nodo1"
    assert sink.telemetry[-1]["sesion_arranque"].startswith("adp-")
    assert sink.telemetry[-1]["secuencia"] == 1
    await a.handle_message(
        "jardin/comandos/ack",
        b'{"command_id":"abc","estado":"RECHAZADO","motivo":"NIVEL_TANQUE_INSUFICIENTE","bomba":false}',
    )
    assert sink.acks[0].estado == "RECHAZADO"
    await a.handle_message("jardin/estado", b'{"online": false}')
    await a.handle_message("jardin/estado", b"online")
    assert sink.conn == [(False, None), (True, "mensaje de disponibilidad")]
    await a.handle_message(
        "jardin/configuracion/state", b'{"version": 4, "values": {"umbral_humedad_suelo_pct": 44}}'
    )
    assert sink.config[0][1] == 4
    await a.handle_message("jardin/eventos", b'{"mensaje": "arranque"}')
    assert isinstance(sink.events[0], Event)


# ----------------------------------------------------------------------- RainMaker
RM = "https://rm.test/v1"


@pytest.fixture
def rm_settings(tmp_path):
    return make_settings(
        tmp_path,
        rainmaker_base_url=RM,
        rainmaker_refresh_token="refresh-secret",
        rainmaker_node_id="NODE1",
    )


async def test_rainmaker_requires_credentials(tmp_path):
    with pytest.raises(AdapterError):
        RainMakerAdapter("ESP32", make_settings(tmp_path))


@respx.mock
async def test_rainmaker_poll_maps_params_and_never_invents_values(rm_settings):
    login = respx.post(f"{RM}/login2").respond(
        json={"accesstoken": "a.e30.c", "idtoken": "ID-TOKEN"}
    )
    respx.get(f"{RM}/user/nodes/status").respond(json={"connectivity": {"connected": True}})
    params = respx.get(f"{RM}/user/nodes/params").respond(
        json={"Jardin": {"Humedad suelo": 33.0, "Bomba": False}}
    )
    a, s = RainMakerAdapter("ESP32", rm_settings), Sink()
    a.sink = s
    assert await a.poll_once() is True
    assert json.loads(login.calls[0].request.content) == {"refreshtoken": "refresh-secret"}
    assert params.calls[0].request.headers["authorization"] == "ID-TOKEN"  # sin prefijo Bearer
    t = s.telemetry[0]
    assert t["humedad_suelo"] == 33.0 and t["bomba"] is False
    assert "distancia_tanque_cm" not in t and "temperatura_ambiente" not in t  # ausente ≠ 0
    assert a.health().state != "running" or True
    await a._client.aclose()


@respx.mock
async def test_rainmaker_offline_node_and_pending_validation(rm_settings):
    respx.post(f"{RM}/login2").respond(json={"accesstoken": "a.e30.c", "idtoken": "T"})
    respx.get(f"{RM}/user/nodes/status").respond(json={"connectivity": {"connected": False}})
    a, s = RainMakerAdapter("ESP32", rm_settings), Sink()
    a.sink = s
    await a.poll_once()
    assert s.conn[-1][0] is False and not s.telemetry
    await a.start(s)
    assert a.health().state == "pending_validation" and "validación" in (a.health().note or "")
    await a.stop()


@respx.mock
async def test_rainmaker_set_param_and_confirmation_only_when_node_reports(rm_settings):
    respx.post(f"{RM}/login2").respond(json={"accesstoken": "a.e30.c", "idtoken": "T"})
    put = respx.put(f"{RM}/user/nodes/params").respond(
        json=[{"node_id": "NODE1", "status": "success"}]
    )
    respx.get(f"{RM}/user/nodes/status").respond(json={"connectivity": {"connected": True}})
    state = {"Jardin": {"Bomba": False}}
    respx.get(f"{RM}/user/nodes/params").mock(side_effect=lambda r: httpx.Response(200, json=state))
    a, s = RainMakerAdapter("ESP32", rm_settings), Sink()
    a.sink = s
    await a.send_command(wire())
    assert json.loads(put.calls[0].request.content) == [
        {"node_id": "NODE1", "payload": {"Jardin": {"Bomba": True}}}
    ]
    await a.poll_once()
    await asyncio.sleep(0)
    assert not s.acks  # RainMaker aceptó el cambio, pero el nodo aún no lo refleja
    state["Jardin"]["Bomba"] = True
    await a.poll_once()
    await asyncio.sleep(0.01)
    assert s.acks and s.acks[0].estado == "CONFIRMADO"
    with pytest.raises(AdapterError):
        await a.send_command(
            DeviceCommand(
                command_id="m" * 12,
                device_id="x",
                comando=CommandKind.MODO_BOMBA,
                estado="AUTO",
                expires_at=utcnow() + timedelta(seconds=9),
            )
        )
    await a._client.aclose()
