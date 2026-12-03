"""Bitácora de mantenimiento local: validaciones, roles, anulación, inmutabilidad y auditoría."""

from __future__ import annotations

from datetime import timedelta

import pytest
from sqlalchemy import text, update
from sqlalchemy.exc import IntegrityError

from app.domain.models import utcnow
from app.infrastructure.persistence import tables as T


def hdr(token: str) -> dict[str, str]:
    return {"authorization": f"Bearer {token}"}


def body(**over):
    base = {"type": "LIMPIEZA", "detail": "Limpieza del sensor de humedad", "component": "suelo"}
    base.update(over)
    return base


async def test_types_catalog_is_exposed(h):
    r = await h.get("/maintenance/types")
    assert r.status_code == 200
    codes = [t["code"] for t in r.json()]
    assert codes == [
        "CALIBRACION", "LIMPIEZA", "REVISION", "REEMPLAZO", "RECARGA_TANQUE", "CABLEADO", "OTRO",
    ]  # fmt: skip


async def test_register_and_list_with_audit(h):
    r = await h.post(f"/devices/{h.device_id}/maintenance", body())
    assert r.status_code == 201
    row = r.json()
    assert row["type"] == "LIMPIEZA" and row["component"] == "suelo" and row["voided"] is False
    assert row["simulated"] is True and row["registered_by"] == "demo-local"
    listing = (await h.get(f"/devices/{h.device_id}/maintenance")).json()
    assert listing["total"] == 1 and listing["items"][0]["id"] == row["id"]
    audit = (await h.get("/audit-logs")).json()["items"]
    entry = next(a for a in audit if a["action"] == "maintenance.create")
    assert entry["target_type"] == "maintenance" and entry["target_id"] == str(row["id"])
    assert entry["details"] == {"tipo": "LIMPIEZA", "componente": "suelo"}


async def test_validation_rules(h):
    url = f"/devices/{h.device_id}/maintenance"
    cases = {
        "tipo": body(type="INVENTADO"),
        "detalle en blanco": body(detail="   "),
        "detalle largo": body(detail="x" * 1001),
        "componente desconocido": body(component="turbina"),
        "futuro": body(performed_at=(utcnow() + timedelta(hours=1)).isoformat()),
        "antes de 2020": body(performed_at="2019-12-31T00:00:00Z"),
    }
    for name, payload in cases.items():
        r = await h.post(url, payload)
        assert r.status_code == 422, name
    assert (await h.get(url)).json()["total"] == 0


async def test_structural_components_and_no_component_are_accepted(h):
    url = f"/devices/{h.device_id}/maintenance"
    assert (await h.post(url, body(component="tanque", type="RECARGA_TANQUE"))).status_code == 201
    assert (await h.post(url, body(component=None))).status_code == 201
    assert (await h.post(url, body(component="  "))).json()["component"] is None


async def test_unknown_device_is_404(h):
    r = await h.post("/devices/no-existe/maintenance", body())
    assert r.status_code == 404


async def test_roles_viewer_cannot_write_but_can_read(secured):
    c, dev = secured.client, secured.device_id
    r = await c.post(
        f"/api/v1/devices/{dev}/maintenance", json=body(), headers=hdr("viewertoken-123")
    )
    assert r.status_code == 403
    r = await c.post(
        f"/api/v1/devices/{dev}/maintenance", json=body(), headers=hdr("operatortok-123")
    )
    assert r.status_code == 201
    r = await c.get(f"/api/v1/devices/{dev}/maintenance", headers=hdr("viewertoken-123"))
    assert r.status_code == 200 and r.json()["total"] == 1
    r = await c.post(
        f"/api/v1/maintenance/{r.json()['items'][0]['id']}/void",
        json={"reason": "x"},
        headers=hdr("viewertoken-123"),
    )
    assert r.status_code == 403


async def test_void_requires_reason_and_is_final(h):
    mid = (await h.post(f"/devices/{h.device_id}/maintenance", body())).json()["id"]
    assert (await h.post(f"/maintenance/{mid}/void", {"reason": "   "})).status_code == 422
    r = await h.post(f"/maintenance/{mid}/void", {"reason": "Registrado por error"})
    assert r.status_code == 200
    v = r.json()
    assert v["voided"] is True and v["void_reason"] == "Registrado por error" and v["voided_by"]
    assert (await h.post(f"/maintenance/{mid}/void", {"reason": "otra vez"})).status_code == 422
    assert (await h.post("/maintenance/9999/void", {"reason": "x"})).status_code == 404
    # el registro anulado sigue listado (nunca se borra)
    assert (await h.get(f"/devices/{h.device_id}/maintenance")).json()["total"] == 1


async def test_operator_only_voids_own_records_admin_voids_any(secured):
    c, dev = secured.client, secured.device_id
    other = await secured.c.repo.add_maintenance(
        dev, "REVISION", None, "Registro de otra persona", utcnow(), "token:otro", "operator"
    )
    r = await c.post(
        f"/api/v1/maintenance/{other['id']}/void",
        json={"reason": "no es mío"},
        headers=hdr("operatortok-123"),
    )
    assert r.status_code == 403
    own = (
        await c.post(
            f"/api/v1/devices/{dev}/maintenance", json=body(), headers=hdr("operatortok-123")
        )
    ).json()
    r = await c.post(
        f"/api/v1/maintenance/{own['id']}/void",
        json={"reason": "me equivoqué"},
        headers=hdr("operatortok-123"),
    )
    assert r.status_code == 200
    r = await c.post(
        f"/api/v1/maintenance/{other['id']}/void",
        json={"reason": "depuración"},
        headers=hdr("admintoken-123"),
    )
    assert r.status_code == 200


async def test_database_only_allows_voiding(h):
    mid = (await h.post(f"/devices/{h.device_id}/maintenance", body())).json()["id"]
    m = T.tbl_mantenimiento
    async with h.c.db.session() as s:
        with pytest.raises(IntegrityError, match="sólo admite anulación"):
            await s.execute(
                update(m).where(m.c.id_mantenimiento == mid).values(desc_detalle="reescrito")
            )
    async with h.c.db.session() as s:
        with pytest.raises(IntegrityError):  # anular sin motivo viola el CHECK
            await s.execute(
                update(m)
                .where(m.c.id_mantenimiento == mid)
                .values(es_anulado=True, fecha_anulacion=utcnow(), desc_anulador="x")
            )
    # anular reescribiendo además otro dato también se rechaza
    async with h.c.db.session() as s:
        with pytest.raises(IntegrityError, match="sólo admite anulación"):
            await s.execute(
                update(m)
                .where(m.c.id_mantenimiento == mid)
                .values(
                    es_anulado=True,
                    fecha_anulacion=utcnow(),
                    desc_anulador="x",
                    desc_motivo_anulacion="m",
                    desc_detalle="otro",
                )
            )


async def test_database_check_constraints(h):
    m = T.tbl_mantenimiento
    dev = await h.c.repo._dev(h.device_id)
    base = dict(
        id_dispositivo=dev,
        id_tipo_mantenimiento=1,
        desc_detalle="ok",
        fecha_realizado=utcnow(),
        fecha_registro=utcnow(),
        desc_registrante="t",
    )
    bad = [
        {"desc_detalle": "  "},
        {"cod_componente": " pad "},
        {"fecha_realizado": utcnow() + timedelta(hours=1)},
        {"id_tipo_mantenimiento": 99},
    ]
    for over in bad:
        async with h.c.db.session() as s:
            with pytest.raises(IntegrityError):
                await s.execute(m.insert().values(**{**base, **over}))


async def test_rate_limit_per_user(h):
    url = f"/devices/{h.device_id}/maintenance"
    for _ in range(60):
        assert (await h.post(url, body())).status_code == 201
    r = await h.post(url, body())
    assert r.status_code == 429 and r.json()["error"]["code"] == "RATE_LIMITED"


async def test_migration_creates_table_catalog_and_guard_trigger(h):
    async with h.c.db.engine.connect() as conn:
        names = (
            (
                await conn.execute(
                    text("SELECT name FROM sqlite_master WHERE name LIKE '%mantenimiento%'")
                )
            )
            .scalars()
            .all()
        )
    assert {"tbl_mantenimiento", "tbl_tipo_mantenimiento", "trg_mantenimiento_inmutable"} <= set(
        names
    )
