"""Inventario relacional de sensores, actuadores, unidades y GPIO (sin duplicar catálogos)."""

from __future__ import annotations

import re

import pytest
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from app.domain import catalog
from app.infrastructure.persistence import tables as T


async def scalar(h, stmt):
    async with h.c.db.session() as s:
        return (await s.execute(stmt)).scalar_one()


async def all_rows(h, stmt):
    async with h.c.db.session() as s:
        return (await s.execute(stmt)).all()


# ------------------------------------------------------------------ catálogos: sin duplicación
def test_units_are_a_relational_catalog_and_sensor_types_point_to_it():
    assert "desc_unidad" not in T.tbl_tipo_sensor.c  # ya no hay texto libre de unidad
    fk = {f.parent.name: f.column.table.name for f in T.tbl_tipo_sensor.foreign_keys}
    assert fk == {"id_unidad_medida": "tbl_unidad_medida"}
    assert set(catalog.SENSOR_UNIT) == set(catalog.CATALOG_IDS["tbl_tipo_sensor"])


def test_inventory_does_not_duplicate_existing_type_catalogs():
    """El tipo vive en tbl_tipo_sensor / tbl_tipo_actuador: el inventario sólo los referencia."""
    for table, catalog_table in (
        ("tbl_sensor", "tbl_tipo_sensor"),
        ("tbl_actuador", "tbl_tipo_actuador"),
    ):
        targets = {f.column.table.name for f in T.metadata.tables[table].foreign_keys}
        assert catalog_table in targets
        assert not [c for c in T.metadata.tables[table].c if c.name.startswith("desc_tipo")]
    catalogs = {
        n
        for n in T.metadata.tables
        if n.startswith("tbl_") and "id_" + n[4:] in T.metadata.tables[n].c
    }
    assert {"tbl_unidad_medida", "tbl_modo_gpio"} <= catalogs
    # el inventario no crea otro catálogo de tipos ni de sensores
    assert not {"tbl_tipo_componente", "tbl_catalogo_sensor", "tbl_catalogo_actuador"} & set(
        T.metadata.tables
    )


async def test_units_seed_matches_domain_and_each_sensor_type_has_its_unit(h):
    await h.c.repo.verify_catalogs()
    rows = await all_rows(
        h,
        select(
            T.tbl_tipo_sensor.c.cod_tipo_sensor,
            T.tbl_unidad_medida.c.cod_unidad_medida,
            T.tbl_unidad_medida.c.desc_simbolo,
        ).join(
            T.tbl_unidad_medida,
            T.tbl_unidad_medida.c.id_unidad_medida == T.tbl_tipo_sensor.c.id_unidad_medida,
        ),
    )
    got = {r[0]: (r[1], r[2]) for r in rows}
    assert got == {
        "suelo": ("PORCENTAJE", "%"),
        "distancia": ("CENTIMETRO", "cm"),
        "luz": ("PORCENTAJE", "%"),
        "temperatura": ("GRADO_CELSIUS", "°C"),
        "humedad_aire": ("PORCENTAJE", "%"),
    }


# ------------------------------------------------------------------ instancias por dispositivo
async def test_each_registered_device_gets_one_sensor_per_type_and_one_actuator_per_type(h):
    inv = await h.c.repo.list_inventory(h.device_id)
    sensors = sorted(i["componente"] for i in inv if i["clase"] == "sensor")
    actuators = sorted(i["componente"] for i in inv if i["clase"] == "actuador")
    assert sensors == ["distancia", "humedad_aire", "luz", "suelo", "temperatura"]
    assert actuators == ["bomba", "buzzer", "iluminacion"]
    dist = next(i for i in inv if i["componente"] == "distancia")
    assert (dist["unidad"], dist["simbolo"]) == ("CENTIMETRO", "cm")
    assert all(i["gpio"] is None for i in inv), "no se inventan pines GPIO"


async def test_inventory_seeding_is_idempotent(h):
    before = await scalar(h, select(func.count()).select_from(T.tbl_sensor))
    await h.c.repo.ensure_inventory(h.device_id)
    await h.c.repo.ensure_inventory(h.device_id)
    assert await scalar(h, select(func.count()).select_from(T.tbl_sensor)) == before


async def test_inventory_endpoint(h):
    r = await h.get(f"/devices/{h.device_id}/inventory")
    assert r.status_code == 200
    body = r.json()
    assert body["device_id"] == h.device_id and len(body["items"]) == 8
    assert (await h.get("/devices/no-existe/inventory")).status_code == 404


# ------------------------------------------------------------------ GPIO
async def test_gpio_assignment_and_view(h):
    dev = h.device_id
    await h.c.repo.assign_gpio(dev, gpio=5, modo="SALIDA_DIGITAL", actuador="bomba", funcion="RELE")
    await h.c.repo.assign_gpio(dev, gpio=34, modo="ENTRADA_ANALOGICA", sensor="suelo")
    inv = {i["componente"]: i for i in await h.c.repo.list_inventory(dev)}
    assert (inv["bomba"]["gpio"], inv["bomba"]["modo_gpio"], inv["bomba"]["funcion"]) == (
        5,
        "SALIDA_DIGITAL",
        "RELE",
    )
    assert (inv["suelo"]["gpio"], inv["suelo"]["modo_gpio"]) == (34, "ENTRADA_ANALOGICA")


async def test_a_pin_cannot_be_assigned_twice_on_the_same_device(h):
    await h.c.repo.assign_gpio(h.device_id, gpio=5, modo="SALIDA_DIGITAL", actuador="bomba")
    with pytest.raises(IntegrityError):
        await h.c.repo.assign_gpio(
            h.device_id, gpio=5, modo="SALIDA_DIGITAL", actuador="iluminacion"
        )


async def test_gpio_must_target_exactly_one_component(h):
    with pytest.raises(ValueError):
        await h.c.repo.assign_gpio(h.device_id, gpio=5, modo="SALIDA_DIGITAL")
    with pytest.raises(ValueError):
        await h.c.repo.assign_gpio(
            h.device_id, gpio=5, modo="SALIDA_DIGITAL", sensor="suelo", actuador="bomba"
        )


async def test_gpio_number_is_range_checked(h):
    with pytest.raises(IntegrityError):
        await h.c.repo.assign_gpio(h.device_id, gpio=200, modo="SALIDA_DIGITAL", actuador="bomba")


async def test_gpio_component_must_belong_to_the_same_device(h):
    """FK compuesta (id_sensor, id_dispositivo): no se cablea el sensor de otro dispositivo."""
    from app.domain.models import AdapterKind, DeviceInfo, utcnow

    other = DeviceInfo(
        id="OTRO_Nodo",
        name="Otro",
        adapter=AdapterKind.SIMULATOR,
        simulated=True,
        created_at=utcnow(),
    )
    await h.c.repo.upsert_device(other)
    foreign_sensor = await scalar(
        h,
        select(T.tbl_sensor.c.id_sensor).where(
            T.tbl_sensor.c.id_dispositivo == await h.c.repo._dev("OTRO_Nodo"),
            T.tbl_sensor.c.cod_sensor == "suelo",
        ),
    )
    dev = await h.c.repo._dev(h.device_id)
    async with h.c.db.session() as s:
        with pytest.raises(IntegrityError):
            await s.execute(
                T.tbl_asignacion_gpio.insert().values(
                    id_dispositivo=dev,
                    num_gpio=7,
                    id_modo_gpio=1,
                    id_sensor=foreign_sensor,  # pertenece a OTRO_Nodo
                    fecha_creacion=__import__("datetime").datetime.now(__import__("datetime").UTC),
                )
            )
            await s.flush()


async def test_deleting_a_device_removes_its_inventory(h):
    from sqlalchemy import delete

    dev = await h.c.repo._dev(h.device_id)
    async with h.c.db.session() as s:
        await s.execute(delete(T.tbl_dispositivo).where(T.tbl_dispositivo.c.id_dispositivo == dev))
    assert (
        await scalar(
            h,
            select(func.count())
            .select_from(T.tbl_sensor)
            .where(T.tbl_sensor.c.id_dispositivo == dev),
        )
        == 0
    )


# ------------------------------------------------------------------ paridad con Supabase
def test_supabase_has_the_same_inventory_objects():
    from pathlib import Path

    sql = (
        Path(__file__).resolve().parents[2]
        / "supabase"
        / "migrations"
        / "20261203000008_inventario.sql"
    ).read_text(encoding="utf-8")
    for table in ("tbl_sensor", "tbl_actuador", "tbl_asignacion_gpio"):
        assert f"create table core_schema.{table}" in sql
        assert re.search(rf"alter table core_schema\.{table}\s+enable row level security", sql)
        assert re.search(rf"alter table core_schema\.{table}\s+force\s+row level security", sql)
    assert "grant select on core_schema.tbl_sensor" in sql
    assert "to anon" not in sql and "to public" not in sql.replace("from public", "")
    assert "api_schema.view_api_inventario" in sql
    assert (
        "foreign key (id_sensor, id_dispositivo)" in sql
        and "foreign key (id_actuador, id_dispositivo)" in sql
    )
