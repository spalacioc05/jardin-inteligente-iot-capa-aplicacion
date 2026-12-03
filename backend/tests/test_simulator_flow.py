"""Simulador + pipeline completo (ingesta, comandos, configuración) con reloj manual."""

from datetime import timedelta

import pytest

from app.domain.models import CommandKind, DeviceCommand, utcnow
from tests.conftest import OUTPUTS_OFF


async def latest(h):
    r = await h.get(f"/devices/{h.device_id}/status")
    assert r.status_code == 200
    return r.json()


async def cmd(h, comando, estado, **extra):
    return await h.post(
        f"/devices/{h.device_id}/commands", {"comando": comando, "estado": estado, **extra}
    )


@pytest.mark.parametrize(
    ("scenario", "indicador", "buzzer", "bomba", "luz"),
    [
        ("normal", "VERDE", False, False, False),
        ("suelo_seco", "VERDE", False, True, False),  # bomba automática riega
        ("tanque_bajo", "AMARILLO", False, False, False),  # amarillo: bomba bloqueada
        ("emergencia_tanque", "ROJO", True, False, False),
        ("oscuridad", "VERDE", False, False, True),  # luz independiente del tanque
        ("fallo_sensor", "ROJO", True, False, False),
    ],
)
async def test_scenarios_apply_firmware_rules(h, scenario, indicador, buzzer, bomba, luz):
    await h.scenario(scenario)
    t = (await latest(h))["telemetry"]
    assert t["simulated"] is True
    assert (t["indicador"], t["buzzer"], t["bomba"], t["iluminacion"]) == (
        indicador,
        buzzer,
        bomba,
        luz,
    )


async def test_sensor_failure_is_null_not_zero(h):
    await h.scenario("fallo_sensor")
    s = await latest(h)
    t = s["telemetry"]
    assert t["distancia_tanque_cm"] is None
    assert t["calidad"]["distancia"] in {"SIN_DATO", "INVALIDA"}
    assert t["emergencia"] is True


async def test_light_independent_of_tank_led(h):
    await h.scenario("oscuridad")
    await h.post(f"/devices/{h.device_id}/simulator/scenario", {"scenario": "oscuridad"})
    await h.sim.apply_scenario("oscuridad")
    h.sim.dist_true = 7.5  # tanque en emergencia, sigue oscuro
    await h.tick(4)
    t = (await latest(h))["telemetry"]
    assert t["indicador"] == "ROJO" and t["iluminacion"] is True


async def test_disconnected_device_is_not_shown_online(h):
    await h.scenario("normal")
    assert (await latest(h))["connection"] == "ONLINE"
    await h.scenario("desconectado")
    assert (await latest(h))["connection"] == "OFFLINE"
    r = await cmd(h, "RIEGO_MANUAL", "ON", duracion_s=5)
    assert r.status_code == 409 and r.json()["error"]["code"] == "COMMAND_BLOCKED"
    assert "DISPOSITIVO_DESCONECTADO" in r.json()["error"]["details"]["reasons"]


async def test_manual_pump_requires_confirmation_no_optimistic_state(h):
    await h.scenario("suelo_seco")
    await cmd(h, "MODO_BOMBA", "MANUAL")
    await h.tick(2)
    # tras pasar a manual, el simulador detuvo la bomba; esperamos al reposo (5 s)
    await h.tick(12)
    assert (await latest(h))["telemetry"]["bomba"] is False
    r = await cmd(h, "RIEGO_MANUAL", "ON", duracion_s=8)
    assert r.status_code == 201
    body = r.json()
    assert body["state"] == "ENVIADO"  # enviada, NO ejecutada
    assert (await latest(h))["telemetry"]["bomba"] is False  # sin cambio optimista
    await h.tick(2)
    cmd_after = (await h.get(f"/commands/{body['id']}")).json()
    assert cmd_after["state"] == "CONFIRMADO" and cmd_after["device_bomba"] is True
    assert (await latest(h))["telemetry"]["bomba"] is True
    # la bomba se detiene sola al cumplir la duración
    await h.tick(20)
    assert (await latest(h))["telemetry"]["bomba"] is False


async def test_manual_unsafe_command_rejected_by_backend_and_firmware_stop(h):
    await h.scenario("tanque_bajo")
    await cmd(h, "MODO_BOMBA", "MANUAL")
    await h.tick(3)
    r = await cmd(h, "RIEGO_MANUAL", "ON", duracion_s=10)
    assert r.status_code == 409
    err = r.json()["error"]
    assert err["code"] == "COMMAND_BLOCKED"
    assert err["details"]["reasons"][0] == "NIVEL_TANQUE_INSUFICIENTE"
    assert err["details"]["command"]["state"] == "RECHAZADO"
    ev = (await h.get("/events?type=SAFETY_BLOCK")).json()
    assert ev["total"] >= 1


async def test_duplicate_command_id_is_idempotent(h):
    await h.scenario("suelo_seco")
    await cmd(h, "MODO_BOMBA", "MANUAL")
    await h.tick(14)
    payload = {
        "command_id": "6f1c2b0e-8d3a-4a57-9b1e-2c4d5e6f7a81",
        "comando": "RIEGO_MANUAL",
        "estado": "ON",
        "duracion_s": 5,
    }
    r1 = await h.post(f"/devices/{h.device_id}/commands", payload)
    r2 = await h.post(f"/devices/{h.device_id}/commands", payload)
    assert (r1.status_code, r2.status_code) == (201, 200)
    assert r1.json()["id"] == r2.json()["id"]
    await h.tick(3)
    page = (await h.get(f"/devices/{h.device_id}/commands")).json()
    assert len([c for c in page["items"] if c["id"] == "6f1c2b0e-8d3a-4a57-9b1e-2c4d5e6f7a81"]) == 1
    assert (
        await h.c.repo.count_acks("6f1c2b0e-8d3a-4a57-9b1e-2c4d5e6f7a81") == 1
    )  # una sola ejecución


async def test_device_ignores_duplicate_delivery(h):
    """El simulador no vuelve a ejecutar una orden recibida dos veces."""
    await h.scenario("suelo_seco")
    await h.sim.send_command(
        DeviceCommand(
            command_id="x" * 12,
            device_id=h.device_id,
            comando=CommandKind.MODO_BOMBA,
            estado="MANUAL",
            expires_at=utcnow() + timedelta(seconds=20),
        )
    )
    wire = DeviceCommand(
        command_id="y" * 12,
        device_id=h.device_id,
        comando=CommandKind.RIEGO_MANUAL,
        estado="ON",
        duracion_s=5,
        expires_at=utcnow() + timedelta(seconds=20),
    )
    await h.tick(14)
    await h.sim.send_command(wire)
    await h.sim.send_command(wire)
    await h.tick(2)
    assert h.sim._counters["duplicates"] == 1


async def test_expired_command_is_not_executed(h):
    await h.scenario("suelo_seco")
    await cmd(h, "MODO_BOMBA", "MANUAL")
    await h.tick(14)
    h.sim.latency_s = 5.0  # la orden tarda más que su caducidad
    r = await cmd(h, "RIEGO_MANUAL", "ON", duracion_s=5, ttl_s=2)
    cid = r.json()["id"]
    import asyncio

    await asyncio.sleep(2.2)  # caducidad real
    await h.c.commands.expire_due()
    assert (await h.get(f"/commands/{cid}")).json()["state"] == "EXPIRADO"
    await h.tick(20)  # la orden tardía llega: el dispositivo la rechaza por caducada
    assert (await latest(h))["telemetry"]["bomba"] is False


async def test_config_desired_vs_applied_lifecycle(h):
    await h.scenario("normal")
    cfg = (await h.get(f"/devices/{h.device_id}/configuration")).json()
    assert cfg["desired"]["umbral_humedad_suelo_pct"] == 50.0
    v = cfg["desired_version"]
    r = await h.put(
        f"/devices/{h.device_id}/configuration",
        {"values": {**cfg["desired"], "umbral_humedad_suelo_pct": 40.0}, "expected_version": v},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["desired_version"] == v + 1
    assert body["status"] == "PENDIENTE"  # aún no confirmada por el dispositivo
    assert body["applied"]["umbral_humedad_suelo_pct"] == 50.0
    await h.tick(3)
    done = (await h.get(f"/devices/{h.device_id}/configuration")).json()
    assert done["status"] == "CONFIRMADA"
    assert done["applied_version"] == v + 1
    assert done["applied"]["umbral_humedad_suelo_pct"] == 40.0
    audit = await h.c.repo.list_audit(10, 0)
    assert any(a["action"] == "config.update" for a in audit[0])


async def test_config_validation_and_conflicts(h):
    url = f"/devices/{h.device_id}/configuration"
    cfg = (await h.get(url)).json()
    ok = cfg["desired"]
    bad = [
        {**ok, "umbral_humedad_suelo_pct": 120},
        {**ok, "umbral_humedad_suelo_pct": -1},
        {**ok, "duracion_manual_s": 31},  # supera el límite crítico de 30 s
        {**ok, "duracion_manual_s": 0},
        {**ok, "intervalo_telemetria_s": 1},
        {**ok, "bomba_max_continua_s": 90},  # límite crítico: no editable
        {**ok, "distancia_corte_bomba_cm": 9},
    ]
    for values in bad:
        r = await h.put(url, {"values": values})
        assert r.status_code == 422, values
        assert r.json()["error"]["code"] == "VALIDATION_ERROR"
    r = await h.put(url, {"values": ok, "expected_version": 999})
    assert r.status_code == 409 and r.json()["error"]["code"] == "CONFIG_VERSION_CONFLICT"


async def test_restore_defaults(h):
    url = f"/devices/{h.device_id}/configuration"
    cfg = (await h.get(url)).json()
    await h.put(url, {"values": {**cfg["desired"], "umbral_iluminacion_pct": 10}})
    r = await h.post(url + "/restore")
    assert r.json()["desired"]["umbral_iluminacion_pct"] == 3.0


async def test_telemetry_dedup_and_consolidation(h):
    await h.scenario("normal", warmup=1)
    ing = h.c.ingest
    raw = {
        **OUTPUTS_OFF,
        "sesion_arranque": "boot-dup",
        "secuencia": 1,
        "device_id": h.device_id,
        "humedad_suelo": 55.0,
        "distancia_tanque_cm": 3.0,
    }
    a = await ing.handle_telemetry(h.device_id, raw)
    b = await ing.handle_telemetry(h.device_id, raw)
    assert not a.duplicate and b.duplicate
    page, total = await h.c.repo.list_telemetry(h.device_id, None, None, 500, 0)
    assert len([t for t in page if t.message_key == "boot-dup:1"]) == 1
    # consolidación: ráfaga de 40 mensajes en <10 s no genera 40 filas
    before = total
    for _ in range(40):
        await h.tick(1, dt=0.1)
    _, after = await h.c.repo.list_telemetry(h.device_id, None, None, 500, 0)
    assert after - before <= 3


async def test_out_of_range_readings_become_null(h):
    res = await h.c.ingest.handle_telemetry(
        h.device_id,
        {
            **OUTPUTS_OFF,
            "sesion_arranque": "t-boot",
            "secuencia": 1,
            "humedad_suelo": 140,
            "distancia_tanque_cm": 0.0,
            "temperatura_ambiente": float("nan"),
            "iluminacion_pct": 10,
        },
    )
    t = res.telemetry
    assert (
        t.humedad_suelo is None and t.distancia_tanque_cm is None and t.temperatura_ambiente is None
    )
    assert t.calidad["distancia"] == "INVALIDA" and t.iluminacion_pct == 10
    # el valor original descartado queda sólo en el registro de calidad (nunca como 0)
    errs, total = await h.c.repo.list_quality_errors(h.device_id, None, None, 50, 0)
    originals = {e["sensor"]: e["valor_original"] for e in errs if e["tipo"] == "FUERA_DE_RANGO"}
    assert originals["suelo"] == 140.0 and originals["distancia"] == 0.0


async def test_invalid_payload_is_rejected_without_crashing(h):
    res = await h.c.ingest.handle_telemetry(
        h.device_id, {"sesion_arranque": "b", "secuencia": 1, "adc_suelo": 99999}
    )
    assert res.invalid
    res = await h.c.ingest.handle_telemetry("no-existe", {})
    assert res.invalid


async def test_events_derived_from_transitions(h):
    await h.scenario("normal")
    await h.scenario("emergencia_tanque")
    types = {e["type"] for e in (await h.get("/events?page_size=100")).json()["items"]}
    assert {"TANK_EMERGENCY", "SYSTEM"} <= types
    await h.scenario("desconectado")
    types = {e["type"] for e in (await h.get("/events?page_size=100")).json()["items"]}
    assert "DEVICE_OFFLINE" in types


async def test_backend_flags_inconsistent_device_report(h):
    """Monitor independiente: bomba activa con tanque inseguro → alerta crítica."""
    await h.scenario("normal")
    await h.c.ingest.handle_telemetry(
        h.device_id,
        {
            **OUTPUTS_OFF,
            "sesion_arranque": "t-boot",
            "secuencia": 1,
            "bomba": True,
            "distancia_tanque_cm": 6.0,
            "humedad_suelo": 20,
            "recorded_at": (h.wall + timedelta(seconds=1)).isoformat(),
        },
    )
    ev = (await h.get("/events?type=SAFETY_INCONSISTENCY")).json()
    assert ev["total"] == 1 and ev["items"][0]["severity"] == "critical"


async def test_autonomous_control_continues_while_disconnected(h):
    await h.scenario("suelo_seco")
    await h.sim.apply_scenario("suelo_seco")
    h.sim.offline = True  # enlace caído; el control local sigue
    await h.tick(6)
    assert h.sim.pump.on is True
