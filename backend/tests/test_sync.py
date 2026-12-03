"""Puente cloud: outbox, reintentos, deduplicación, órdenes reclamadas y separación simulado/real."""

from datetime import timedelta

import httpx
import respx

from app.application.sync import SupabaseClient, SyncService
from app.domain.models import utcnow
from tests.conftest import _start, make_settings

URL = "https://proj.supabase.test"


async def make(tmp_path, **over):
    s = make_settings(
        tmp_path,
        cloud_sync_enabled=False,
        supabase_url=URL,
        supabase_secret_key="sb_secret_x" * 2,
        **over,
    )
    h, c = await _start(s, {})
    sync = SyncService(s, c.repo, c.ingest, c.commands, c.config, c.manager)
    c.publisher.add(sync)
    return h, c, sync


def rpc_route(name):
    return respx.post(f"{URL}/rest/v1/rpc/{name}")


def cloud_reply(rows, rejected=(), duplicated=()):
    """Respuesta con el MISMO contrato que `fn_puente_ingestar_*` (un resultado por fila)."""
    results, bad = [], 0
    for i in range(len(rows)):
        if i in rejected:
            bad += 1
            results.append({"i": i, "estado": "rechazada", "error": "P0422:fila inválida"})
        else:
            results.append({"i": i, "estado": "duplicada" if i in duplicated else "insertada"})
    return {
        "insertadas": len(rows) - bad - len(duplicated),
        "duplicadas": len(duplicated),
        "rechazadas": bad,
        "errores": [],
        "resultados": results,
    }


async def test_simulated_traffic_not_synced_by_default(tmp_path):
    h, c, sync = await make(tmp_path)
    try:
        await h.scenario("normal")
        assert (await c.repo.outbox_stats())["pending"] == 0
    finally:
        await h.client.aclose()
        await c.shutdown()


@respx.mock
async def test_offline_accumulates_then_syncs_without_duplicates(tmp_path):
    h, c, sync = await make(tmp_path, cloud_sync_simulated=True)
    try:
        await h.scenario("normal", warmup=2)
        for _ in range(5):
            await h.tick(10, dt=1.0)
        pending = (await c.repo.outbox_stats())["pending"]
        assert pending > 3
        # sin Internet: todo falla, nada se pierde
        rpc_route("fn_puente_ingestar_telemetria").mock(side_effect=httpx.ConnectError("sin red"))
        rpc_route("fn_puente_ingestar_eventos").mock(side_effect=httpx.ConnectError("sin red"))
        try:
            await sync.flush()
        except Exception as exc:
            assert "red" in str(exc)
        assert (await c.repo.outbox_stats())["pending"] == pending
        # vuelve la red
        sent = {"t": [], "e": []}
        rpc_route("fn_puente_ingestar_telemetria").mock(
            side_effect=lambda r: (
                sent["t"].extend(__import__("json").loads(r.content)["p_filas"]),
                httpx.Response(
                    200, json=cloud_reply(__import__("json").loads(r.content)["p_filas"])
                ),
            )[1]
        )
        rpc_route("fn_puente_ingestar_eventos").mock(
            side_effect=lambda r: (
                sent["e"].extend(__import__("json").loads(r.content)["p_filas"]),
                httpx.Response(
                    200, json=cloud_reply(__import__("json").loads(r.content)["p_filas"])
                ),
            )[1]
        )
        # los reintentos están en backoff: se fuerza la ventana
        from sqlalchemy import update

        from app.infrastructure.persistence.tables import tbl_cola_sincronizacion

        async with c.db.session() as s:
            await s.execute(
                update(tbl_cola_sincronizacion).values(
                    fecha_proximo_intento=utcnow() - timedelta(seconds=1)
                )
            )
        await sync.flush()
        assert (await c.repo.outbox_stats())["pending"] == 0
        ids = [(r["sesion_arranque"], r["secuencia"]) for r in sent["t"]]
        assert len(ids) == len(set(ids)) and all(r["simulated"] is True for r in sent["t"])
        # contrato del puente: vocabulario del dispositivo + mensaje original para la capa cruda
        assert all("device_id" in r and r["payload_crudo"] for r in sent["t"])
        assert all(
            "processed_at" in r and "recorded_at" in r and "received_at" in r for r in sent["t"]
        )
    finally:
        await h.client.aclose()
        await c.shutdown()


@respx.mock
async def test_permanent_errors_go_dead_not_loop_forever(tmp_path):
    h, c, sync = await make(tmp_path, cloud_sync_simulated=True)
    try:
        await h.scenario("normal", warmup=2)
        rpc_route("fn_puente_ingestar_telemetria").respond(400, json={"code": "22P02"})
        rpc_route("fn_puente_ingestar_eventos").mock(
            side_effect=lambda r: httpx.Response(
                200, json=cloud_reply(__import__("json").loads(r.content)["p_filas"])
            )
        )
        from sqlalchemy import update

        from app.infrastructure.persistence.tables import tbl_cola_sincronizacion

        for _ in range(6):
            await sync.flush()
            async with c.db.session() as s:
                await s.execute(
                    update(tbl_cola_sincronizacion).values(
                        fecha_proximo_intento=utcnow() - timedelta(seconds=1)
                    )
                )
        st = await c.repo.outbox_stats()
        assert st["dead"] >= 1 and "400" in (st["last_error"] or "")
    finally:
        await h.client.aclose()
        await c.shutdown()


async def test_outbox_dedupe_key(tmp_path):
    h, c, sync = await make(tmp_path)
    try:
        assert await c.repo.outbox_enqueue("telemetry", "t:x:1", {"a": 1}) is True
        assert await c.repo.outbox_enqueue("telemetry", "t:x:1", {"a": 1}) is False
        for i in range(5):
            await c.repo.outbox_enqueue("telemetry", f"t:y:{i}", {})
        assert await c.repo.outbox_trim(3) == 3
    finally:
        await h.client.aclose()
        await c.shutdown()


@respx.mock
async def test_claimed_cloud_command_is_validated_executed_and_reported(tmp_path):
    h, c, sync = await make(tmp_path, cloud_sync_simulated=True)
    try:
        await h.scenario("suelo_seco")
        await h.post(
            f"/devices/{h.device_id}/commands", {"comando": "MODO_BOMBA", "estado": "MANUAL"}
        )
        await h.tick(14)
        exp = (utcnow() + timedelta(seconds=30)).isoformat()
        row = {
            "id": "11111111-1111-4111-8111-111111111111",
            "device_id": h.device_id,
            "comando": "RIEGO_MANUAL",
            "estado": "ON",
            "duracion_s": 6,
            "expires_at": exp,
            "requested_by": "u1",
            "role": "operator",
        }
        await sync._handle_claimed(row)
        await h.tick(3)
        cmd = await c.repo.get_command(row["id"])
        assert cmd.state.value == "CONFIRMADO" and cmd.origin == "cloud"
        # reintento de la misma orden reclamada: no se ejecuta dos veces
        await sync._handle_claimed(row)
        assert await c.repo.count_acks(row["id"]) == 1
        rep = []
        rpc_route("fn_puente_reportar_comandos").mock(
            side_effect=lambda r: (
                rep.extend(__import__("json").loads(r.content)["p_filas"]),
                httpx.Response(
                    200, json=cloud_reply(__import__("json").loads(r.content)["p_filas"])
                ),
            )[1]
        )
        rpc_route("fn_puente_ingestar_telemetria").respond(200, json=0)
        rpc_route("fn_puente_ingestar_eventos").respond(200, json=0)
        rpc_route("fn_puente_ingestar_errores_calidad").respond(200, json=0)
        await sync.flush()
        assert {r["state"] for r in rep} >= {"CONFIRMADO"}
    finally:
        await h.client.aclose()
        await c.shutdown()


@respx.mock
async def test_expired_cloud_command_is_never_executed(tmp_path):
    h, c, sync = await make(tmp_path, cloud_sync_simulated=True)
    try:
        await h.scenario("suelo_seco")
        reports = rpc_route("fn_puente_reportar_comandos").respond(200, json=1)
        row = {
            "id": "22222222-2222-4222-8222-222222222222",
            "device_id": h.device_id,
            "comando": "RIEGO_MANUAL",
            "estado": "ON",
            "duracion_s": 6,
            "expires_at": (utcnow() - timedelta(seconds=5)).isoformat(),
        }
        await sync._handle_claimed(row)
        assert reports.called and b"EXPIRADO" in reports.calls[0].request.content
        assert await c.repo.get_command(row["id"]) is None
    finally:
        await h.client.aclose()
        await c.shutdown()


@respx.mock
async def test_cloud_config_newer_is_applied_locally(tmp_path):
    h, c, sync = await make(tmp_path, cloud_sync_simulated=True)
    try:
        await h.scenario("normal")
        vals = {
            "umbral_humedad_suelo_pct": 42.0,
            "umbral_iluminacion_pct": 3.0,
            "duracion_manual_s": 10,
            "intervalo_telemetria_s": 5,
        }
        rpc_route("fn_puente_sincronizar_configuracion").respond(
            200,
            json={
                "desired": vals,
                "version": 7,
                "updated_by": "admin@cloud",
                "newer_than_local": True,
            },
        )
        await sync._sync_configs()
        await h.tick(3)
        cfg = await c.config.get(h.device_id)
        assert cfg.desired.umbral_humedad_suelo_pct == 42.0 and cfg.status == "CONFIRMADA"
    finally:
        await h.client.aclose()
        await c.shutdown()


@respx.mock
async def test_secret_key_only_in_backend_client_headers():
    c = SupabaseClient(URL, "sb_secret_abc")
    route = rpc_route("x").respond(200, json=[])
    await c.rpc("x", {})
    assert route.calls[0].request.headers["apikey"] == "sb_secret_abc"
    await c.close()
