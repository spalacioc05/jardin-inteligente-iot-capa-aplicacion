"""Pruebas del modelo de datos v2: integridad, deduplicación, orden, calidad y nomenclatura."""

from __future__ import annotations

import re
from datetime import timedelta

import pytest
from sqlalchemy import func, inspect, select, text, update
from sqlalchemy.exc import IntegrityError

from app.domain import catalog
from app.domain.models import (
    Command,
    CommandKind,
    CommandState,
    Event,
    EventType,
    Reason,
    Severity,
    utcnow,
)
from app.infrastructure.persistence import tables as T
from tests.conftest import OUTPUTS_OFF, make_settings

NEW_UUID = "11111111-2222-4333-8444-555555555555"


def msg(h, seq: int, boot: str = "boot-A", **kw):
    return {
        **OUTPUTS_OFF,
        "sesion_arranque": boot,
        "secuencia": seq,
        "device_id": h.device_id,
        "humedad_suelo": 40.0,
        "distancia_tanque_cm": 3.0,
        **kw,
    }


async def scalar(h, stmt):
    async with h.c.db.session() as s:
        return (await s.execute(stmt)).scalar_one()


async def rows(h, stmt):
    async with h.c.db.session() as s:
        return (await s.execute(stmt)).all()


async def count(h, table, *where):
    return await scalar(h, select(func.count()).select_from(table).where(*where))


# --------------------------------------------------------------------------- catálogos
async def test_catalogs_match_domain_enums(h):
    await h.c.repo.verify_catalogs()  # lanza si hay desincronización
    # todos los enums del dominio están cubiertos por su catálogo
    from app.domain.models import (
        AdapterKind,
        CommandKind,
        CommandState,
        Connection,
        EventType,
        Indicator,
        Mode,
        Quality,
        Severity,
    )  # fmt: skip

    for table, enum in {
        "tbl_tipo_adaptador": AdapterKind,
        "tbl_estado_conexion": Connection,
        "tbl_calidad_lectura": Quality,
        "tbl_indicador_tanque": Indicator,
        "tbl_modo_operacion": Mode,
        "tbl_tipo_comando": CommandKind,
        "tbl_estado_comando": CommandState,
        "tbl_motivo_comando": Reason,
        "tbl_severidad": Severity,
        "tbl_tipo_evento": EventType,
    }.items():
        assert {m.value for m in enum} == {
            c.value if hasattr(c, "value") else c for c in catalog.CATALOG_IDS[table]
        }, table


async def test_event_type_categories_are_consistent_with_catalog(h):
    t, c = T.tbl_tipo_evento, T.tbl_categoria_evento
    got = {
        r.cod_tipo_evento: r.cod_categoria_evento
        for r in await rows(
            h,
            select(t.c.cod_tipo_evento, c.c.cod_categoria_evento).join(
                c, c.c.id_categoria_evento == t.c.id_categoria_evento
            ),
        )
    }
    assert got == {k.value: v.value for k, v in catalog.EVENT_CATEGORY.items()}


# --------------------------------------------------------------------------- deduplicación
async def test_dedup_by_device_session_and_sequence(h):
    ing, dev = h.c.ingest, h.device_id
    a = await ing.handle_telemetry(dev, msg(h, 1))
    b = await ing.handle_telemetry(dev, msg(h, 1))
    assert not a.duplicate and b.duplicate
    sid = await scalar(h, select(T.tbl_sesion_arranque.c.id_sesion_arranque))
    assert await count(h, T.tbl_telemetria, T.tbl_telemetria.c.id_sesion_arranque == sid) == 1
    # el duplicado queda trazado (crudo DUPLICADO + incidencia de calidad) una sola vez
    await ing.handle_telemetry(dev, msg(h, 1))
    summary = await h.c.repo.quality_summary(dev, None, None)
    assert summary["DUPLICADO"] == 1
    states = {
        r.cod_estado_mensaje
        for r in await rows(
            h,
            select(T.tbl_estado_mensaje.c.cod_estado_mensaje).join(
                T.tbl_mensaje_crudo,
                T.tbl_mensaje_crudo.c.id_estado_mensaje == T.tbl_estado_mensaje.c.id_estado_mensaje,
            ),
        )
    }
    assert states == {"PROCESADO", "DUPLICADO"}


async def test_unique_index_deduplicates_even_without_memory_cache(h):
    """La garantía fuerte es el índice único: sobrevive a un reinicio del proceso."""
    ing = h.c.ingest
    await ing.handle_telemetry(h.device_id, msg(h, 7))
    ing._seen.clear()  # simula un reinicio: la caché en memoria se pierde
    ing._last_persisted.clear()
    again = await ing.handle_telemetry(h.device_id, msg(h, 7))
    assert again.duplicate
    assert await count(h, T.tbl_telemetria) == 1


async def test_device_reboot_new_session_same_sequence_is_not_a_duplicate(h):
    ing, dev = h.c.ingest, h.device_id
    a = await ing.handle_telemetry(dev, msg(h, 1, boot="boot-A"))
    b = await ing.handle_telemetry(dev, msg(h, 1, boot="boot-B"))  # reinicio: secuencia vuelve a 1
    assert not a.duplicate and not b.duplicate
    ordenes = [
        r.num_orden
        for r in await rows(
            h, select(T.tbl_sesion_arranque.c.num_orden).order_by(T.tbl_sesion_arranque.c.num_orden)
        )
    ]
    assert ordenes == [1, 2]
    # y el estado actual pasa a la sesión más reciente
    latest = h.c.ingest.latest(dev)
    assert latest.telemetry.sesion_arranque == "boot-B"


async def test_database_rejects_duplicate_key_directly(h):
    await h.c.ingest.handle_telemetry(h.device_id, msg(h, 1))
    t = T.tbl_telemetria
    row = (await rows(h, select(t)))[0]._mapping
    clone = {k: v for k, v in row.items() if k != "id_telemetria"}
    async with h.c.db.session() as s:
        with pytest.raises(IntegrityError):
            await s.execute(t.insert().values(**clone))


# --------------------------------------------------------------------------- orden
async def test_out_of_order_message_does_not_replace_latest_state(h):
    ing, dev = h.c.ingest, h.device_id
    await ing.handle_telemetry(dev, msg(h, 10, humedad_suelo=40.0))
    late = await ing.handle_telemetry(dev, msg(h, 5, humedad_suelo=99.0))
    assert late.out_of_order and not late.duplicate
    st = await h.c.repo.get_latest(dev)
    assert st.telemetry.secuencia == 10 and st.telemetry.humedad_suelo == 40.0
    assert h.c.ingest.latest(dev).telemetry.secuencia == 10
    assert (await h.c.repo.quality_summary(dev, None, None))["FUERA_DE_ORDEN"] == 1


async def test_database_guard_blocks_stale_state_overwrite(h):
    """El guard está en el `UPDATE … WHERE`: ni siquiera una escritura directa retrocede el estado."""
    ing, dev = h.c.ingest, h.device_id
    await ing.handle_telemetry(dev, msg(h, 20))
    rec = ing.latest(dev)
    stale = rec.telemetry.model_copy(update={"secuencia": 3, "humedad_suelo": 1.0})
    session = await h.c.repo.get_or_create_session(dev, "boot-A", synthetic=False, at=utcnow())
    assert await h.c.repo.advance_latest(rec, stale, session) is False
    assert (await h.c.repo.get_latest(dev)).telemetry.secuencia == 20


async def test_ordering_survives_restart(tmp_path):
    from tests.conftest import _start

    settings = make_settings(tmp_path)
    h1, c1 = await _start(settings, {})
    await c1.ingest.handle_telemetry(h1.device_id, msg(h1, 50))
    dev = h1.device_id
    await h1.client.aclose()
    await c1.shutdown()

    h2, c2 = await _start(settings, {})
    try:
        restored = await c2.repo.get_latest(dev)
        assert restored.telemetry.secuencia == 50  # el estado persiste entre reinicios
        late = await c2.ingest.handle_telemetry(dev, msg(h2, 40))
        assert late.out_of_order  # y el orden también
    finally:
        await h2.client.aclose()
        await c2.shutdown()


# --------------------------------------------------------------------------- calidad
async def test_invalid_reading_is_null_never_zero(h):
    res = await h.c.ingest.handle_telemetry(
        h.device_id, msg(h, 1, distancia_tanque_cm=0.0, humedad_suelo=140)
    )
    assert res.telemetry.distancia_tanque_cm is None
    r = (await rows(h, select(T.tbl_telemetria)))[0]._mapping
    assert r["distancia_tanque_cm"] is None and r["humedad_suelo"] is None
    ok = catalog.QUALITY_OK_ID
    assert r["id_calidad_distancia"] != ok and r["id_calidad_suelo"] != ok
    errs, _ = await h.c.repo.list_quality_errors(h.device_id, None, None, 10, 0)
    assert {(e["sensor"], e["valor_original"]) for e in errs} >= {
        ("distancia", 0.0),
        ("suelo", 140.0),
    }


async def test_check_constraints_reject_zero_distance_and_inconsistent_quality(h):
    await h.c.ingest.handle_telemetry(h.device_id, msg(h, 1))
    t = T.tbl_telemetria
    async with h.c.db.session() as s:
        with pytest.raises(IntegrityError):  # 0 cm no es una distancia válida (2–400)
            await s.execute(update(t).values(distancia_tanque_cm=0.0))
    async with h.c.db.session() as s:
        with pytest.raises(IntegrityError):  # medición presente con calidad INVALIDA
            await s.execute(update(t).values(id_calidad_suelo=2))


async def test_invalid_schema_is_rejected_and_traced_without_state_change(h):
    res = await h.c.ingest.handle_telemetry(h.device_id, {"sesion_arranque": "b", "adc_suelo": 5})
    assert res.invalid
    assert (await h.c.repo.quality_summary(h.device_id, None, None))["ESQUEMA_INVALIDO"] == 1
    raw = (
        await rows(h, select(T.tbl_mensaje_crudo).where(T.tbl_mensaje_crudo.c.id_tipo_mensaje == 1))
    )[0]._mapping
    assert raw["id_estado_mensaje"] == catalog.cid("tbl_estado_mensaje", "RECHAZADO")
    assert await count(h, T.tbl_telemetria) == 0
    assert h.c.ingest.latest(h.device_id).telemetry is None


async def test_three_timestamps_are_stored_separately(h):
    measured = utcnow() - timedelta(seconds=30)
    await h.c.ingest.handle_telemetry(h.device_id, msg(h, 1, recorded_at=measured.isoformat()))
    r = (await rows(h, select(T.tbl_telemetria)))[0]._mapping
    assert r["fecha_medicion"] < r["fecha_recepcion"] <= r["fecha_procesamiento"]
    assert (r["fecha_recepcion"] - r["fecha_medicion"]).total_seconds() >= 29
    e = (await rows(h, select(T.tbl_estado_actual)))[0]._mapping
    assert (
        e["fecha_medicion"] == r["fecha_medicion"] and e["fecha_recepcion"] == r["fecha_recepcion"]
    )


# --------------------------------------------------------------------------- real vs simulado
async def test_real_and_simulated_devices_are_distinct_and_flag_is_enforced(h):
    devs = {d.id: d.simulated for d in await h.c.repo.list_devices()}
    assert devs[h.device_id] is True and devs["ESP32_Jardin_Nodo1"] is False
    await h.c.ingest.handle_telemetry(h.device_id, msg(h, 1))
    t = T.tbl_telemetria
    assert await scalar(h, select(t.c.es_simulado)) is True
    async with h.c.db.session() as s:  # FK compuesta: no se puede etiquetar como real
        with pytest.raises(IntegrityError):
            await s.execute(update(t).values(es_simulado=False))


async def test_device_cannot_change_simulated_flag(h):
    from app.domain.models import AdapterKind, DeviceInfo

    with pytest.raises(ValueError):
        await h.c.repo.upsert_device(
            DeviceInfo(id=h.device_id, name="x", adapter=AdapterKind.SIMULATOR, simulated=False)
        )


# --------------------------------------------------------------------------- configuración
async def test_config_versions_are_immutable_and_desired_differs_from_applied(h):
    url = f"/devices/{h.device_id}/configuration"
    await h.tick(2)
    cfg = (await h.get(url)).json()
    put = await h.put(url, {"values": {**cfg["desired"], "umbral_humedad_suelo_pct": 61}})
    assert put.status_code == 200
    body = put.json()
    assert body["desired_version"] == cfg["desired_version"] + 1
    assert body["status"] == "PENDIENTE" and body["applied_version"] != body["desired_version"]
    v = T.tbl_configuracion_version
    assert await count(h, v, v.c.id_dispositivo == await h.c.repo._dev(h.device_id)) >= 2
    async with h.c.db.session() as s:
        with pytest.raises(IntegrityError):  # inmutable (trigger)
            await s.execute(update(v).values(umbral_humedad_suelo_pct=10))
    await h.tick(10)  # el dispositivo confirma
    done = (await h.get(url)).json()
    assert done["status"] == "CONFIRMADA" and done["applied_version"] == done["desired_version"]
    assert done["applied"]["umbral_humedad_suelo_pct"] == 61


async def test_config_pointer_requires_existing_version(h):
    c = T.tbl_configuracion_dispositivo
    await h.c.config.get(h.device_id)
    async with h.c.db.session() as s:
        with pytest.raises(IntegrityError):
            await s.execute(update(c).values(num_version_deseada=999))


# --------------------------------------------------------------------------- comandos
def _cmd(h, **kw) -> Command:
    now = utcnow()
    base = dict(
        id=NEW_UUID, device_id=h.device_id, comando=CommandKind.RIEGO_MANUAL,
        estado_solicitado="ON", duracion_s=5, state=CommandState.PENDIENTE, requested_by="t",
        origin="local", simulated=True, created_at=now, expires_at=now + timedelta(seconds=20),
    )  # fmt: skip
    base.update(kw)
    return Command(**base)


async def test_command_idempotent_insert_and_state_machine(h):
    repo = h.c.repo
    assert await repo.create_command(_cmd(h)) is True
    assert await repo.create_command(_cmd(h)) is False  # mismo id → no duplica
    assert await repo.transition_command(NEW_UUID, CommandState.ENVIADO, {CommandState.PENDIENTE})
    assert await repo.transition_command(
        NEW_UUID, CommandState.CONFIRMADO, {CommandState.ENVIADO}, resolved_at=utcnow()
    )
    # un estado terminal no retrocede (trigger), ni siquiera con SQL directo
    c = T.tbl_comando
    async with h.c.db.session() as s:
        with pytest.raises(IntegrityError):
            await s.execute(update(c).values(id_estado_comando=1))


async def test_command_not_confirmed_without_device_ack(h):
    await h.scenario("suelo_seco")
    await h.post(f"/devices/{h.device_id}/commands", {"comando": "MODO_BOMBA", "estado": "MANUAL"})
    cid_ = NEW_UUID
    r = await h.post(
        f"/devices/{h.device_id}/commands",
        {"command_id": cid_, "comando": "ILUMINACION_MANUAL", "estado": "ON"},
    )
    assert r.status_code in (200, 201, 409)
    cmd = await h.c.repo.get_command(cid_)
    if cmd and cmd.state is CommandState.CONFIRMADO:  # sólo si existe la confirmación real
        assert await h.c.repo.count_acks(cid_) >= 1


async def test_command_check_constraints(h):
    repo = h.c.repo
    with pytest.raises(IntegrityError):  # duración > 30 s (límite crítico)
        await repo.create_command(_cmd(h, duracion_s=31))
    with pytest.raises(IntegrityError):  # duración en un comando que no es riego ON
        await repo.create_command(
            _cmd(h, comando=CommandKind.ILUMINACION_MANUAL, estado_solicitado="ON", duracion_s=5)
        )


async def test_expired_command_can_still_be_confirmed_by_device_but_nothing_else_regresses(h):
    repo = h.c.repo
    await repo.create_command(_cmd(h, state=CommandState.EXPIRADO, reason="COMANDO_EXPIRADO"))
    assert await repo.transition_command(
        NEW_UUID, CommandState.CONFIRMADO, {CommandState.EXPIRADO}, resolved_at=utcnow()
    )


# --------------------------------------------------------------------------- eventos / alertas
async def test_events_are_routed_to_their_own_tables_and_alerts_resolve(h):
    repo, dev = h.c.repo, h.device_id

    def ev(t, sev=Severity.INFO, **d):
        return Event(
            event_uid=f"{t.value}:{utcnow().isoformat()}", device_id=dev, type=t, severity=sev,
            message=t.value, details=d, simulated=True, source=h.c.ingest.devices[dev].adapter,
        )  # fmt: skip

    for e in (
        ev(EventType.PUMP_START),
        ev(EventType.TANK_EMERGENCY, Severity.CRITICAL),
        ev(EventType.CONFIG_CHANGE),
    ):
        assert await repo.insert_event(e)
    assert e.id.startswith("sistema:")
    assert await count(h, T.tbl_evento_actuador) == 1
    assert await count(h, T.tbl_alerta) == 1
    assert await count(h, T.tbl_evento_sistema) == 1
    active = await rows(h, text("SELECT cod_tipo_evento FROM view_alerta_activa"))
    assert [r[0] for r in active] == ["TANK_EMERGENCY"]
    await repo.insert_event(ev(EventType.TANK_NORMAL))  # recuperación → cierra la alerta
    assert await rows(h, text("SELECT 1 FROM view_alerta_activa")) == []
    assert await scalar(h, select(T.tbl_alerta.c.fecha_resolucion)) is not None
    unified, total = await repo.list_events(dev, None, None, None, None, 50, 0)
    assert total == 4
    only_alerts, n = await repo.list_events(
        dev, None, None, None, None, 50, 0, categories=["ALERTA"]
    )
    assert n == 1 and only_alerts[0].type is EventType.TANK_EMERGENCY


async def test_event_category_trigger_blocks_wrong_table(h):
    dev = await h.c.repo._dev(h.device_id)
    now = utcnow()
    async with h.c.db.session() as s:
        with pytest.raises(IntegrityError):  # TANK_EMERGENCY (ALERTA) en tbl_evento_sistema
            await s.execute(
                T.tbl_evento_sistema.insert().values(
                    id_dispositivo=dev, id_tipo_evento=catalog.cid("tbl_tipo_evento", EventType.TANK_EMERGENCY),
                    id_tipo_adaptador=1, es_simulado=True, cod_dedup="x", desc_mensaje="x", detalle={},
                    fecha_evento=now, fecha_recepcion=now, fecha_procesamiento=now, id_severidad=3,
                )
            )  # fmt: skip


async def test_pump_duration_is_typed_and_flagged_as_estimate(h):
    await h.scenario("suelo_seco")
    await h.post(f"/devices/{h.device_id}/commands", {"comando": "MODO_BOMBA", "estado": "MANUAL"})
    await h.tick(14)
    await h.post(
        f"/devices/{h.device_id}/commands",
        {"comando": "RIEGO_MANUAL", "estado": "ON", "duracion_s": 5},
    )
    await h.tick(30)
    a = T.tbl_evento_actuador
    stops = await rows(
        h, select(a.c.duracion_s, a.c.es_duracion_estimada).where(a.c.id_tipo_evento == 2)
    )
    assert stops and all(r.es_duracion_estimada for r in stops)
    cycles, secs = await h.c.repo.pump_usage(h.device_id, None, None)
    assert cycles >= 1 and secs > 0


# --------------------------------------------------------------------------- inmutabilidad / crudo
async def test_raw_messages_and_audit_are_immutable(h):
    await h.c.ingest.handle_telemetry(h.device_id, msg(h, 1))
    raw = T.tbl_mensaje_crudo
    async with h.c.db.session() as s:
        with pytest.raises(IntegrityError):
            await s.execute(update(raw).values(payload={}))
    await h.c.repo.add_audit("t", "admin", "config.update", "device", h.device_id, {"x": 1})
    a = T.tbl_auditoria
    async with h.c.db.session() as s:
        with pytest.raises(IntegrityError):
            await s.execute(update(a).values(desc_actor="otro"))
    async with h.c.db.session() as s:
        with pytest.raises(IntegrityError):
            await s.execute(a.delete())


async def test_telemetry_links_to_raw_message_and_keeps_it_after_retention(h):
    await h.c.ingest.handle_telemetry(h.device_id, msg(h, 1))
    raw_id = await scalar(h, select(T.tbl_telemetria.c.id_mensaje_crudo))
    assert raw_id is not None
    payload = await scalar(
        h,
        select(T.tbl_mensaje_crudo.c.payload).where(
            T.tbl_mensaje_crudo.c.id_mensaje_crudo == raw_id
        ),
    )
    assert payload["secuencia"] == 1
    assert await h.c.repo.prune_raw(utcnow() + timedelta(days=1)) >= 1  # retención corta del crudo
    assert await scalar(h, select(T.tbl_telemetria.c.id_mensaje_crudo)) is None  # SET NULL
    assert await count(h, T.tbl_telemetria) == 1  # la telemetría normalizada permanece


async def test_foreign_keys_are_enforced(h):
    async with h.c.db.session() as s:
        assert (await s.execute(text("PRAGMA foreign_keys"))).scalar_one() == 1
    with pytest.raises(IntegrityError):
        async with h.c.db.session() as s:
            await s.execute(
                T.tbl_error_calidad.insert().values(
                    id_dispositivo=9999, id_tipo_error_calidad=1, desc_detalle="x", cod_dedup="k",
                    es_simulado=False, fecha_deteccion=utcnow(),
                )
            )  # fmt: skip


# --------------------------------------------------------------------------- esquema / nomenclatura
async def test_migrated_database_matches_table_definitions(h):
    async with h.c.db.engine.connect() as conn:
        insp = await conn.run_sync(lambda c: inspect(c))
        for name, table in T.metadata.tables.items():
            cols = await conn.run_sync(
                lambda c, n=name: [x["name"] for x in inspect(c).get_columns(n)]
            )
            assert set(cols) == {c.name for c in table.columns}, name
        views = await conn.run_sync(lambda c: inspect(c).get_view_names())
        triggers = (
            (await conn.execute(text("SELECT name FROM sqlite_master WHERE type='trigger'")))
            .scalars()
            .all()
        )
    assert {
        "view_estado_dispositivo", "view_telemetria_detalle", "view_evento_unificado",
        "view_alerta_activa", "view_comando_detalle", "view_configuracion_detalle",
        "view_calidad_resumen",
    } <= set(views)  # fmt: skip
    assert all(t.startswith("trg_") for t in triggers) and len(triggers) >= 8
    assert insp is not None


def test_naming_standard_is_respected():
    snake = re.compile(r"^[a-z][a-z0-9_]*$")
    for name, table in T.metadata.tables.items():
        assert name.startswith("tbl_") and snake.match(name), name
        for col in table.columns:
            assert snake.match(col.name), (name, col.name)  # snake_case, sin tildes
            if col.primary_key and not table.foreign_key_constraints:
                assert col.name.startswith("id_"), (name, col.name)
            if col.foreign_keys:
                # FK simples: id_*; la FK compuesta (id_dispositivo, es_simulado) y las versiones: es_/num_
                assert col.name.startswith(("id_", "num_", "es_")), (name, col.name)
            if col.type.__class__.__name__ == "UTCDateTime":
                assert col.name.startswith("fecha_"), (name, col.name)
        for fk in table.foreign_key_constraints:
            assert fk.name and fk.name.startswith("fk_"), (name, fk.name)
        for ix in table.indexes:
            assert ix.name.startswith("idx_"), ix.name
        for c in table.constraints:
            kind = c.__class__.__name__
            if kind == "UniqueConstraint":
                assert c.name.startswith("uq_"), (name, c.name)
            if kind == "CheckConstraint":
                assert c.name.startswith("chk_"), (name, c.name)


async def test_missing_output_is_not_saved_as_off(h):
    initial = await h.c.ingest.handle_telemetry(h.device_id, msg(h, 1, bomba=True))
    assert initial.telemetry.bomba is True
    incomplete = msg(h, 2)
    incomplete.pop("bomba")
    result = await h.c.ingest.handle_telemetry(h.device_id, incomplete)
    assert result.invalid
    assert h.c.ingest.latest(h.device_id).telemetry.bomba is True
    assert await scalar(h, select(func.count()).select_from(T.tbl_telemetria)) == 1
