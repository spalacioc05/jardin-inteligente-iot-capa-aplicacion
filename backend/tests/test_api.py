"""API REST: autenticación/roles, errores consistentes, paginación, series, CSV, WebSocket."""

import csv
import io

from starlette.testclient import TestClient

from app.main import create_app
from tests.conftest import make_settings


def hdr(token):
    return {"authorization": f"Bearer {token}"}


async def test_health_is_public_and_minimal(secured):
    r = await secured.client.get("/api/v1/health")
    assert r.status_code == 200
    body = r.json()
    assert body["auth_required"] is True and "adapters" not in body


async def test_local_demo_has_no_auth_but_is_identified(h):
    r = await h.get("/auth/me")
    assert r.json() == {
        "actor": "demo-local",
        "role": "admin",
        "mode": "local_demo",
        "local_demo": True,
    }


async def test_requires_token_and_rejects_invalid(secured):
    c = secured.client
    r = await c.get("/api/v1/devices")
    assert r.status_code == 401 and r.json()["error"]["code"] == "UNAUTHORIZED"
    r = await c.get("/api/v1/devices", headers=hdr("wrong-token-xx"))
    assert r.status_code == 401


async def test_role_authorization(secured):
    c, dev = secured.client, secured.device_id
    await secured.scenario("suelo_seco")
    cmd = {"comando": "MODO_BOMBA", "estado": "MANUAL"}
    cfg = (
        await c.get(f"/api/v1/devices/{dev}/configuration", headers=hdr("viewertoken-123"))
    ).json()
    # observador: puede consultar, no controlar ni modificar parámetros
    assert (
        await c.get(f"/api/v1/devices/{dev}/status", headers=hdr("viewertoken-123"))
    ).status_code == 200
    r = await c.post(f"/api/v1/devices/{dev}/commands", json=cmd, headers=hdr("viewertoken-123"))
    assert r.status_code == 403 and r.json()["error"]["code"] == "FORBIDDEN"
    r = await c.put(
        f"/api/v1/devices/{dev}/configuration",
        json={"values": cfg["desired"]},
        headers=hdr("viewertoken-123"),
    )
    assert r.status_code == 403
    assert (await c.get("/api/v1/audit-logs", headers=hdr("operatortok-123"))).status_code == 403
    # operador: controla
    r = await c.post(f"/api/v1/devices/{dev}/commands", json=cmd, headers=hdr("operatortok-123"))
    assert r.status_code == 201
    # sólo admin cambia el adaptador / ve auditoría
    r = await c.put(
        f"/api/v1/devices/{secured.c.settings.device_id}/adapter",
        json={"kind": "http"},
        headers=hdr("operatortok-123"),
    )
    assert r.status_code == 403
    assert (await c.get("/api/v1/audit-logs", headers=hdr("admintoken-123"))).status_code == 200


async def test_error_shape_and_no_internal_leak(h):
    r = await h.get("/devices/nope/status")
    assert r.status_code == 404
    e = r.json()["error"]
    assert (
        set(e) == {"code", "message", "details", "request_id"} and e["code"] == "DEVICE_NOT_FOUND"
    )
    r = await h.post(f"/devices/{h.device_id}/commands", {"comando": "XX", "estado": "ON"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "VALIDATION_ERROR"
    r = await h.post(
        f"/devices/{h.device_id}/commands",
        {"comando": "RIEGO_MANUAL", "estado": "ON", "duracion_s": 31},
    )
    assert r.status_code == 422  # duración fuera del límite crítico
    r = await h.get(
        f"/devices/{h.device_id}/telemetry?from=2030-01-02T00:00:00Z&to=2030-01-01T00:00:00Z"
    )
    assert r.status_code == 422 and r.json()["error"]["code"] == "INVALID_RANGE"


async def test_real_device_without_adapter_is_not_controllable(h):
    real = h.c.settings.device_id
    r = await h.post(f"/devices/{real}/commands", {"comando": "RIEGO_MANUAL", "estado": "OFF"})
    assert r.status_code == 409 and r.json()["error"]["code"] == "DEVICE_NOT_CONFIGURED"
    devs = {d["id"]: d for d in (await h.get("/devices")).json()}
    assert devs[real]["configured"] is False and devs[real]["simulated"] is False
    assert devs[h.device_id]["simulated"] is True


async def test_switch_adapter_requires_configuration(h):
    r = await h.put(f"/devices/{h.c.settings.device_id}/adapter", {"kind": "mqtt"})
    assert r.status_code == 409 and r.json()["error"]["code"] == "ADAPTADOR_SIN_CONFIGURAR"
    r = await h.put(f"/devices/{h.device_id}/adapter", {"kind": "http"})
    assert r.status_code == 422


async def test_command_rate_limit(tmp_path):
    from tests.conftest import _start

    harness, c = await _start(make_settings(tmp_path, command_rate_limit_per_min=3), {})
    try:
        await harness.scenario("normal")
        codes = [
            (
                await harness.post(
                    f"/devices/{harness.device_id}/commands",
                    {"comando": "MODO_BOMBA", "estado": "AUTO"},
                )
            ).status_code
            for _ in range(5)
        ]
        assert codes[:3] == [201, 201, 201] and codes[3:] == [429, 429]
    finally:
        await harness.client.aclose()
        await c.shutdown()


async def test_history_pagination_series_summary_and_csv(h):
    await h.scenario("suelo_seco", warmup=2)
    for _ in range(40):
        await h.tick(10, dt=1.0)  # ~400 s simulados → decenas de filas consolidadas
    page = (await h.get(f"/devices/{h.device_id}/telemetry?page=1&page_size=5")).json()
    assert page["total"] > 10 and len(page["items"]) == 5 and page["page_size"] == 5
    assert page["items"][0]["simulated"] is True and "received_at" in page["items"][0]
    page2 = (await h.get(f"/devices/{h.device_id}/telemetry?page=2&page_size=5")).json()
    k = lambda r: (r["sesion_arranque"], r["secuencia"])  # noqa: E731
    assert k(page2["items"][0]) != k(page["items"][0])
    assert {"recorded_at", "received_at", "processed_at"} <= set(page["items"][0])
    assert (await h.get(f"/devices/{h.device_id}/telemetry?page_size=1001")).status_code == 422

    s = (
        await h.get(
            f"/devices/{h.device_id}/telemetry/series?variable=humedad_suelo&max_points=20&from=2000-01-01T00:00:00Z&to=2100-01-01T00:00:00Z"
        )
    ).json()
    assert s["unit"] == "%" and 0 < len(s["points"]) <= 400 and s["bucket_s"] >= 10
    assert all(p["min"] <= p["avg"] <= p["max"] for p in s["points"])
    # intervalo explícito (histórico largo): se respeta y se valida igual que en Supabase
    rng = "from=2000-01-01T00:00:00Z&to=2000-01-03T00:00:00Z"
    base = f"/devices/{h.device_id}/telemetry/series?variable=humedad_suelo&{rng}"
    ok = await h.get(f"{base}&bucket_s=600")
    assert ok.status_code == 200 and ok.json()["bucket_s"] == 600
    assert (await h.get(f"{base}&bucket_s=5")).status_code == 422  # < 10 s
    wide = f"/devices/{h.device_id}/telemetry/series?variable=humedad_suelo&from=2000-01-01T00:00:00Z&to=2100-01-01T00:00:00Z"
    too_many = await h.get(f"{wide}&bucket_s=60")
    assert too_many.status_code == 422 and too_many.json()["error"]["code"] == "TOO_MANY_POINTS"
    assert too_many.json()["error"]["details"]["max_points"] == 5000
    empty = (
        await h.get(
            f"/devices/{h.device_id}/telemetry/series?variable=humedad_suelo&from=2001-01-01T00:00:00Z&to=2001-01-02T00:00:00Z"
        )
    ).json()
    assert empty["empty"] is True and empty["points"] == []
    assert (
        await h.get(f"/devices/{h.device_id}/telemetry/series?variable=bomba")
    ).status_code == 422

    sm = (
        await h.get(
            f"/analytics/summary?device_id={h.device_id}&from=2000-01-01T00:00:00Z&to=2100-01-01T00:00:00Z"
        )
    ).json()
    assert sm["rows"] > 10 and sm["pump"]["is_estimate"] is True
    assert sm["variables"]["humedad_suelo"]["min"] <= sm["variables"]["humedad_suelo"]["max"]
    assert sm["pump"]["cycles"] >= 1 and sm["pump"]["active_seconds"] > 0

    r = await h.get(
        f"/exports/telemetry.csv?device_id={h.device_id}&from=2000-01-01T00:00:00Z&to=2100-01-01T00:00:00Z"
    )
    assert (
        r.headers["content-type"].startswith("text/csv")
        and "SIMULADO" in r.headers["content-disposition"]
    )
    rows = list(csv.DictReader(io.StringIO(r.text)))
    assert len(rows) == sm["rows"] and rows[0]["simulated"] == "True"
    agg = await h.get(
        f"/exports/telemetry.csv?device_id={h.device_id}&resolution_s=300&from=2000-01-01T00:00:00Z&to=2100-01-01T00:00:00Z"
    )
    assert agg.text.splitlines()[0].startswith("bucket_start_utc")


async def test_events_filters(h):
    await h.scenario("normal")
    await h.scenario("emergencia_tanque")
    crit = (await h.get("/events?severity=critical")).json()
    assert crit["total"] >= 1 and all(e["severity"] == "critical" for e in crit["items"])
    none = (await h.get("/events?from=2001-01-01T00:00:00Z&to=2001-01-02T00:00:00Z")).json()
    assert none["total"] == 0 and none["items"] == []


async def test_system_diagnostics(h):
    r = (await h.get("/system")).json()
    assert r["adapters"][0]["kind"] == "simulator" and r["adapters"][0]["simulated"] is True
    assert r["cloud_sync"] == {"enabled": False}
    assert r["real_adapter_options"]["mqtt"] == "MQTT_HOST"


def test_websocket_local_demo_and_origin_check(tmp_path):
    app = create_app(make_settings(tmp_path))
    with TestClient(app, base_url="http://localhost") as tc:
        with tc.websocket_connect("/ws/v1/telemetry") as ws:
            msg = ws.receive_json()
            assert msg["type"] == "status" and msg["data"]["device_id"]
        # Origen ajeno (p. ej. un sitio web malicioso) es rechazado
        import pytest
        from starlette.websockets import WebSocketDisconnect

        with (
            pytest.raises(WebSocketDisconnect),
            tc.websocket_connect("/ws/v1/telemetry", headers={"origin": "https://evil.example"}),
        ):
            pass


def test_websocket_requires_token_in_secure_mode(tmp_path):
    import pytest
    from starlette.websockets import WebSocketDisconnect

    app = create_app(
        make_settings(tmp_path, auth_mode="token", local_api_tokens="admintoken-123:admin")
    )
    with TestClient(app, base_url="http://localhost") as tc:
        with pytest.raises(WebSocketDisconnect), tc.websocket_connect("/ws/v1/telemetry"):
            pass
        with tc.websocket_connect(
            "/ws/v1/telemetry", subprotocols=["bearer", "admintoken-123"]
        ) as ws:
            assert ws.receive_json()["type"] == "status"


def test_lan_requires_authentication(tmp_path):
    import pytest

    with pytest.raises(ValueError):
        make_settings(tmp_path, host="0.0.0.0")
    with pytest.raises(ValueError):
        make_settings(tmp_path, host="0.0.0.0", allow_lan=True)  # sin tokens
    make_settings(
        tmp_path,
        host="0.0.0.0",
        allow_lan=True,
        auth_mode="token",
        local_api_tokens="abcdefgh1:admin",
    )


def test_host_header_is_restricted(tmp_path):
    app = create_app(make_settings(tmp_path))
    with TestClient(app, base_url="http://evil.example") as tc:
        assert tc.get("/api/v1/health").status_code == 400  # protección anti DNS-rebinding
