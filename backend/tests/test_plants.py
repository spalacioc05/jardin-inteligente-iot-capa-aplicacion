"""«Mi planta»: catálogo curado sin red, API local, permisos, historial append-only y paridad con la BD."""

from __future__ import annotations

import json
import re
import socket
from datetime import timedelta
from pathlib import Path

import pytest
from sqlalchemy import select, text, update
from sqlalchemy.exc import IntegrityError

from app.application import plant_service
from app.domain import plants
from app.domain.catalog import CATALOG_IDS
from app.domain.models import utcnow
from app.infrastructure.persistence import tables as T

REPO = Path(__file__).resolve().parents[2]
ALLOWED_LICENSES = {"CC0", "CC_BY", "CC_BY_SA", "DOMINIO_PUBLICO"}


def hdr(token: str) -> dict[str, str]:
    return {"authorization": f"Bearer {token}"}


@pytest.fixture
def no_network(monkeypatch):
    """Cualquier intento de abrir un socket de red falla: el catálogo debe cargarse sin red."""

    def boom(*a, **k):
        raise AssertionError("el catálogo no debe usar la red")

    monkeypatch.setattr(socket.socket, "connect", boom)
    monkeypatch.setattr(socket, "getaddrinfo", boom)


# --------------------------------------------------------------------------- catálogo curado
def test_catalog_loads_without_network_or_keys(no_network, monkeypatch):
    monkeypatch.delenv("PERENUAL_API_KEY", raising=False)
    plants.load_catalog.cache_clear()
    cat = plants.load_catalog()
    ids = [s["id"] for s in cat["especies"]]
    assert len(ids) >= 12 and len(set(ids)) == len(ids)
    assert {
        "callisia_navicularis", "callisia_repens", "echeveria_elegans", "haworthiopsis_attenuata",
        "crassula_ovata", "crassula_pellucida", "peperomia_obtusifolia", "pilea_peperomioides",
        "fittonia_albivenis",
    } <= set(ids)  # fmt: skip


def test_every_species_has_required_fields_and_provenance():
    for s in plants.load_catalog()["especies"]:
        for key in ("id", "nombre_cientifico", "sinonimos", "nombres_comunes", "familia", "grupo",
                    "descripcion", "riego", "luz", "dificultad", "toxicidad", "recomendaciones",
                    "gbif", "procedencia"):  # fmt: skip
            assert key in s, (s["id"], key)
        assert s["riego"]["texto"] and s["riego"]["frecuencia_orientativa"] and s["luz"]["texto"]
        assert s["gbif"]["id"] > 0 and s["gbif"]["estado"] == "accepted"
        assert s["procedencia"]["fecha_consulta"] and s["procedencia"]["fuentes"]
        for f in s["procedencia"]["fuentes"]:
            assert f["id"] and f["url"] is not None or f["id"] == "curado_proyecto"
            assert f["licencia"] and f["fecha_consulta"]
        # la toxicidad sólo se declara verificada con una fuente consultada
        if s["toxicidad"]["verificada"]:
            assert s["toxicidad"]["fuente_url"].startswith("https://")


def test_care_text_never_converts_to_sensor_percent_or_lux():
    """La frecuencia y la luz son cualitativas: nada de % de sensor, lux ni valores de LDR."""
    pat = re.compile(r"%|\blux\b|\bldr\b|fotorresistencia", re.I)
    for s in plants.load_catalog()["especies"]:
        blob = json.dumps(
            [s["riego"], s["luz"], s["recomendaciones"], s["descripcion"]], ensure_ascii=False
        )
        assert not pat.search(blob), s["id"]


def test_tentative_identification_is_declared_for_callisia_navicularis():
    s = plants.species_by_id("callisia_navicularis")
    assert s is not None
    assert s["identificacion_sugerida"]["estado"] == "TENTATIVA"
    assert "pendiente de confirmación" in s["identificacion_sugerida"]["nota"]
    assert "Tradescantia navicularis" in s["sinonimos"]
    assert s["grupo"] == "rastrera" and s["familia"] == "Commelinaceae"
    assert plants.species_by_id("echeveria_elegans")["identificacion_sugerida"] is None


def test_images_are_local_optimized_and_attributed():
    pil = pytest.importorskip("PIL.Image")
    with_image = 0
    for s in plants.load_catalog()["especies"]:
        img = s["imagen"]
        if img is None:  # sin imagen válida: marcador neutro en la interfaz, nunca se inventa
            continue
        with_image += 1
        assert img["licencia_codigo"] in ALLOWED_LICENSES
        assert img["autor"] and img["titulo"] and img["licencia"] and img["fecha_consulta"]
        assert img["pagina_url"].startswith("https://commons.wikimedia.org/wiki/File:")
        assert img["fuente"] == "Wikimedia Commons"
        for rel, cap in ((img["archivo"], 800), (img["miniatura"], 400)):
            local = plants.IMAGES_DIR / Path(rel).name
            front = REPO / "frontend" / "public" / rel
            assert local.is_file() and front.is_file(), rel
            assert local.read_bytes() == front.read_bytes()  # copia idéntica para el modo cloud
            with pil.open(local) as im:
                assert max(im.size) <= cap, (rel, im.size)
    assert with_image >= 9


def test_frontend_catalog_copy_is_identical_to_backend_catalog():
    front = REPO / "frontend" / "src" / "features" / "plants" / "data" / "plants_catalog.json"
    assert front.read_text(encoding="utf-8") == plants.CATALOG_PATH.read_text(encoding="utf-8")


def test_search_is_accent_insensitive_and_filters_by_group():
    assert [s["id"] for s in plants.search("arbol de jade")] == ["crassula_ovata"]
    assert "callisia_navicularis" in [s["id"] for s in plants.search("tradescantia navicularis")]
    assert plants.search("zzz-no-existe") == []
    groups = {s["grupo"] for s in plants.search(None, "suculenta_roseta")}
    assert groups == {"suculenta_roseta"}
    assert plants.search("jade", "rastrera") == []


def test_every_group_difficulty_and_license_is_a_known_catalog_value():
    for s in plants.load_catalog()["especies"]:
        assert s["grupo"] in {g.value for g in CATALOG_IDS["tbl_grupo_planta"]}
        assert s["dificultad"] in {g.value for g in CATALOG_IDS["tbl_nivel_dificultad"]}


# --------------------------------------------------------------------------- base de datos
async def test_alembic_upgrade_head_from_scratch_creates_plant_model(h):
    async with h.c.db.engine.connect() as conn:
        version = (await conn.execute(text("SELECT version_num FROM alembic_version"))).scalar_one()
        names = set(
            (await conn.execute(text("SELECT name FROM sqlite_master WHERE name LIKE '%planta%'")))
            .scalars()
            .all()
        )
    assert version >= "0004"
    assert {"tbl_planta_dispositivo", "tbl_especie_planta", "tbl_grupo_planta",
            "trg_planta_dispositivo_inmutable", "idx_planta_dispositivo_vigente"} <= names  # fmt: skip


async def test_species_in_database_match_the_versioned_catalog(h):
    rows = {r["cod_especie_planta"]: r for r in await h.c.plants_repo.species_rows()}
    cat = {s["id"]: s for s in plants.load_catalog()["especies"]}
    assert set(rows) == set(cat)
    for sid, s in cat.items():
        r = rows[sid]
        assert r["desc_nombre_cientifico"] == s["nombre_cientifico"]
        assert r["desc_familia"] == s["familia"]
        assert r["cod_grupo_planta"] == s["grupo"] and r["cod_nivel_dificultad"] == s["dificultad"]
        assert r["num_gbif_id"] == s["gbif"]["id"]
        if s["imagen"]:
            assert r["desc_autor"] == s["imagen"]["autor"]
            assert r["desc_licencia_nombre"] == s["imagen"]["licencia"]
            assert r["desc_pagina_atribucion_url"] == s["imagen"]["pagina_url"]


async def test_database_guards_history_and_single_current(h):
    dev = f"/devices/{h.device_id}/plant"
    first = (
        await h.post(dev, {"species_id": "echeveria_elegans", "identification_state": "CONFIRMADA"})
    ).json()
    p = T.tbl_planta_dispositivo
    async with h.c.db.session() as s:
        with pytest.raises(IntegrityError, match="sólo admite cerrar la vigencia"):
            await s.execute(
                update(p)
                .where(p.c.id_planta_dispositivo == first["id"])
                .values(desc_notas="reescrito")
            )
    # dos vigentes para el mismo dispositivo violan el índice único parcial
    pk = await h.c.plants_repo._device_pk(h.device_id)
    async with h.c.db.session() as s:
        with pytest.raises(IntegrityError):
            await s.execute(
                p.insert().values(
                    id_dispositivo=pk, num_version=99, id_especie_planta=1,
                    id_estado_identificacion=1, id_fuente_datos_botanicos=7,
                    fecha_vigencia_desde=utcnow(), desc_asignador="t",
                )
            )  # fmt: skip
    # sin especie ni nombre: viola el CHECK de identidad
    async with h.c.db.session() as s:
        with pytest.raises(IntegrityError):
            await s.execute(
                p.insert().values(
                    id_dispositivo=pk, num_version=98, id_estado_identificacion=1,
                    id_fuente_datos_botanicos=8, fecha_vigencia_desde=utcnow(),
                    fecha_vigencia_hasta=utcnow(), desc_asignador="t",
                )
            )  # fmt: skip


# --------------------------------------------------------------------------- API local
async def test_catalog_endpoints(h):
    r = await h.get("/plants")
    assert r.status_code == 200
    body = r.json()
    assert body["total"] == len(body["items"]) >= 12 and body["version"]
    assert "orientativ" in body["aviso"]
    assert [
        s["id"] for s in (await h.get("/plants", params={"q": "Árbol de jade"})).json()["items"]
    ] == ["crassula_ovata"]
    rosetas = (await h.get("/plants", params={"group": "suculenta_roseta"})).json()["items"]
    assert rosetas and {s["grupo"] for s in rosetas} == {"suculenta_roseta"}
    assert (await h.get("/plants/pilea_peperomioides")).json()[
        "nombre_cientifico"
    ] == "Pilea peperomioides"
    assert (await h.get("/plants/no_existe")).status_code == 404


async def test_image_endpoint_serves_local_webp_and_404_without_image(h):
    r = await h.get("/plants/echeveria_elegans/image")
    assert (
        r.status_code == 200 and r.headers["content-type"] == "image/webp" and len(r.content) > 1000
    )
    thumb = await h.get("/plants/echeveria_elegans/image", params={"size": "thumb"})
    assert thumb.status_code == 200 and len(thumb.content) < len(r.content)
    assert (await h.get("/plants/no_existe/image")).status_code == 404
    assert (
        await h.get("/plants/echeveria_elegans/image", params={"size": "enorme"})
    ).status_code == 422


async def test_empty_state_then_assign_species_and_read_current(h):
    url = f"/devices/{h.device_id}/plant"
    assert (await h.get(url)).json() is None
    r = await h.post(
        url,
        {
            "species_id": "callisia_navicularis",
            "identification_state": "TENTATIVA",
            "notes": "  pendiente de confirmar  ",
        },
    )
    assert r.status_code == 201
    row = r.json()
    assert row["version"] == 1 and row["current"] is True and row["valid_to"] is None
    assert row["species_id"] == "callisia_navicularis" and row["group"] == "rastrera"
    assert row["identification_state"] == "TENTATIVA" and row["source"] == "curado_proyecto"
    assert row["notes"] == "pendiente de confirmar" and row["custom_name"] is None
    assert (
        row["simulated"] is True and row["assigned_by"] == "demo-local" and row["catalog_version"]
    )
    assert (await h.get(url)).json()["id"] == row["id"]


async def test_assigning_closes_current_and_keeps_full_history(h):
    url = f"/devices/{h.device_id}/plant"
    a = (
        await h.post(
            url, {"species_id": "callisia_navicularis", "identification_state": "TENTATIVA"}
        )
    ).json()
    b = (
        await h.post(url, {"species_id": "callisia_repens", "identification_state": "CONFIRMADA"})
    ).json()
    c = (
        await h.post(
            url, {"identification_state": "NO_CONFIRMADA", "custom_name": "Planta de la abuela"}
        )
    ).json()
    assert [a["version"], b["version"], c["version"]] == [1, 2, 3]
    hist = (await h.get(f"{url}/history")).json()
    assert hist["total"] == 3
    items = hist["items"]  # más reciente primero
    assert [i["version"] for i in items] == [3, 2, 1]
    assert [i["current"] for i in items] == [True, False, False]
    # sin huecos ni solapes: cada vigencia termina cuando empieza la siguiente
    assert (
        items[2]["valid_to"] == items[1]["valid_from"]
        and items[1]["valid_to"] == items[0]["valid_from"]
    )
    assert (await h.get(url)).json()["id"] == c["id"]
    manual = items[0]
    assert manual["species_id"] is None and manual["custom_name"] == "Planta de la abuela"
    assert (
        manual["source"] == "manual_usuario" and manual["identification_state"] == "NO_CONFIRMADA"
    )
    async with h.c.db.session() as s:
        n = (await s.execute(select(T.tbl_planta_dispositivo.c.id_planta_dispositivo))).all()
    assert len(n) == 3  # nada se borró ni se sobrescribió


async def test_assignment_is_audited_and_does_not_touch_hardware_configuration(h):
    before = (await h.get(f"/devices/{h.device_id}/configuration")).json()
    await h.post(
        f"/devices/{h.device_id}/plant",
        {"species_id": "echeveria_elegans", "identification_state": "CONFIRMADA"},
    )
    after = (await h.get(f"/devices/{h.device_id}/configuration")).json()
    assert after == before  # la especie NO cambia parámetros, umbrales ni límites del firmware
    audit = (await h.get("/audit-logs")).json()["items"]
    entry = next(a for a in audit if a["action"] == "plant.assign")
    assert entry["target_type"] == "plant"
    assert entry["details"] == {
        "especie": "echeveria_elegans",
        "estado": "CONFIRMADA",
        "version": 1,
    }


async def test_validation_rules(h):
    url = f"/devices/{h.device_id}/plant"
    cases = {
        "estado desconocido": {"species_id": "echeveria_elegans", "identification_state": "SEGURA"},
        "especie desconocida": {"species_id": "no_existe", "identification_state": "TENTATIVA"},
        "manual sin nombre": {"identification_state": "TENTATIVA"},
        "manual con nombre en blanco": {"identification_state": "TENTATIVA", "custom_name": "   "},
        "nombre largo": {"identification_state": "TENTATIVA", "custom_name": "x" * 81},
        "notas largas": {
            "species_id": "echeveria_elegans",
            "identification_state": "TENTATIVA",
            "notes": "n" * 501,
        },
    }
    for name, payload in cases.items():
        assert (await h.post(url, payload)).status_code == 422, name
    assert (
        await h.post(
            url,
            {"species_id": "echeveria_elegans", "identification_state": "TENTATIVA", "extra": 1},
        )
    ).status_code == 422
    assert (await h.get(f"{url}/history")).json()[
        "total"
    ] == 0  # ninguna asignación inválida deja rastro
    assert (
        await h.post(
            "/devices/no-existe/plant",
            {"species_id": "echeveria_elegans", "identification_state": "TENTATIVA"},
        )
    ).status_code == 404
    assert (await h.get("/devices/no-existe/plant")).status_code == 404


async def test_roles_viewer_reads_operator_and_admin_write(secured):
    c, dev = secured.client, secured.device_id
    body = {"species_id": "pilea_peperomioides", "identification_state": "CONFIRMADA"}
    r = await c.post(f"/api/v1/devices/{dev}/plant", json=body, headers=hdr("viewertoken-123"))
    assert r.status_code == 403
    r = await c.post(f"/api/v1/devices/{dev}/plant", json=body, headers=hdr("operatortok-123"))
    assert r.status_code == 201
    for path in (
        f"/devices/{dev}/plant",
        f"/devices/{dev}/plant/history",
        "/plants",
        "/plants/pilea_peperomioides",
    ):
        assert (await c.get(f"/api/v1{path}", headers=hdr("viewertoken-123"))).status_code == 200, (
            path
        )
    r = await c.post(
        f"/api/v1/devices/{dev}/plant",
        json={**body, "species_id": "crassula_ovata"},
        headers=hdr("admintoken-123"),
    )
    assert r.status_code == 201 and r.json()["version"] == 2
    assert (await c.get("/api/v1/plants")).status_code == 401  # sin token


async def test_rate_limit_per_user(h, monkeypatch):
    monkeypatch.setattr(plant_service, "RATE_LIMIT_PER_HOUR", 3)
    url = f"/devices/{h.device_id}/plant"
    for _ in range(3):
        assert (
            await h.post(
                url, {"species_id": "echeveria_elegans", "identification_state": "TENTATIVA"}
            )
        ).status_code == 201
    r = await h.post(url, {"species_id": "echeveria_elegans", "identification_state": "TENTATIVA"})
    assert r.status_code == 429 and r.json()["error"]["code"] == "RATE_LIMITED"


async def test_each_device_has_its_own_current_plant(h):
    real = h.c.settings.device_id
    await h.post(
        f"/devices/{h.device_id}/plant",
        {"species_id": "echeveria_elegans", "identification_state": "CONFIRMADA"},
    )
    assert (await h.get(f"/devices/{real}/plant")).json() is None
    await h.post(
        f"/devices/{real}/plant",
        {"species_id": "crassula_ovata", "identification_state": "TENTATIVA"},
    )
    assert (await h.get(f"/devices/{h.device_id}/plant")).json()[
        "species_id"
    ] == "echeveria_elegans"
    assert (await h.get(f"/devices/{real}/plant")).json()["version"] == 1


async def test_valid_from_is_recent_utc(h):
    row = (
        await h.post(
            f"/devices/{h.device_id}/plant",
            {"species_id": "echeveria_elegans", "identification_state": "CONFIRMADA"},
        )
    ).json()
    assert row["valid_from"].endswith("Z")
    from datetime import datetime

    assert abs(datetime.fromisoformat(row["valid_from"]) - utcnow()) < timedelta(minutes=1)
