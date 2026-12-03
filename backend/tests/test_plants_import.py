"""Script `importar_catalogo_plantas.py` con respuestas SIMULADAS: ninguna prueba toca la red."""

from __future__ import annotations

import importlib.util
import io
import json
import sys
from pathlib import Path

import httpx
import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "importar_catalogo_plantas.py"
PIL = pytest.importorskip("PIL.Image")


@pytest.fixture(scope="module")
def imp():
    spec = importlib.util.spec_from_file_location("importar_catalogo_plantas", SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    sys.modules["importar_catalogo_plantas"] = mod
    spec.loader.exec_module(mod)
    return mod


def png_bytes(size=(1600, 1200)) -> bytes:
    out = io.BytesIO()
    PIL.new("RGB", size, (30, 140, 60)).save(out, "PNG")
    return out.getvalue()


def commons_page(
    title,
    *,
    license_="CC BY-SA 4.0",
    artist="<a href='x'>Ana Pérez</a>",
    restrictions="",
    mime="image/jpeg",
):
    return {
        "title": title,
        "imageinfo": [
            {
                "mime": mime, "width": 4000, "height": 3000,
                "url": "https://upload.example/full.jpg",
                "thumburl": "https://upload.example/800px.jpg",
                "descriptionurl": f"https://commons.wikimedia.org/wiki/{title.replace(' ', '_')}",
                "extmetadata": {
                    "LicenseShortName": {"value": license_},
                    "LicenseUrl": {"value": "https://creativecommons.org/licenses/by-sa/4.0"},
                    "Artist": {"value": artist},
                    "ImageDescription": {"value": "<p>Una planta</p>"},
                    "Restrictions": {"value": restrictions},
                },
            }
        ],
    }  # fmt: skip


class FakeWeb:
    """Servidor simulado de GBIF, Wikipedia, Commons, Perenual y descargas; cuenta las peticiones."""

    def __init__(self, pages=None, perenual=None, fail_first=0):
        self.calls: list[str] = []
        self.pages = pages if pages is not None else [commons_page("File:Mi planta ejemplar 1.jpg")]
        self.perenual = perenual
        self.fail_first = fail_first

    def __call__(self, request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        self.calls.append(url)
        if self.fail_first > 0:
            self.fail_first -= 1
            return httpx.Response(429, headers={"retry-after": "1"})
        if "api.gbif.org/v1/species/match" in url:
            return httpx.Response(
                200,
                json={
                    "usageKey": 111,
                    "scientificName": "Mi planta Hort.",
                    "canonicalName": "Mi planta",
                    "status": "ACCEPTED",
                    "matchType": "EXACT",
                    "family": "Familiaceae",
                },
            )
        if "/synonyms" in url:
            return httpx.Response(200, json={"results": [
                {"canonicalName": "Vieja planta", "rank": "SPECIES"},
                {"canonicalName": "Mi planta var. rara", "rank": "VARIETY"},
                {"canonicalName": "Mi planta", "rank": "SPECIES"},
            ]})  # fmt: skip
        if "wikipedia.org/api/rest_v1/page/summary" in url:
            if "es.wikipedia" in url:
                return httpx.Response(404, json={})
            return httpx.Response(200, json={"title": "Mi planta"})
        if "commons.wikimedia.org/w/api.php" in url:
            return httpx.Response(
                200, json={"query": {"pages": {str(i): p for i, p in enumerate(self.pages)}}}
            )
        if "upload.example" in url:
            return httpx.Response(200, content=png_bytes())
        if "perenual.com" in url:
            return httpx.Response(200, json=self.perenual or {"data": []})
        raise AssertionError(f"petición inesperada: {url}")


def curated(**over):
    entry = {
        "id_db": 1, "id": "mi_planta", "nombre_cientifico": "Mi planta", "nombres_comunes": [],
        "nombres_en": [], "grupo": "interior", "dificultad": "facil", "descripcion": "d",
        "riego": {"texto": "r", "frecuencia_orientativa": "f"}, "luz": {"texto": "l"},
        "toxicidad": {"texto": "t", "verificada": False, "fuente_url": None},
        "recomendaciones": ["x"], "fuentes": ["gbif", "wikipedia_es", "wikipedia_en"],
        "imagen": {"busquedas": ["Mi planta"]},
    }  # fmt: skip
    entry.update(over)
    return {"licencia_texto": "propia", "especies": [entry]}


def make_http(imp, web, tmp_path, **kw):
    client = httpx.Client(transport=httpx.MockTransport(web))
    return imp.Http(client, imp.Cache(tmp_path / "cache"), pause_s=0, sleep=lambda _s: None, **kw)


def build(imp, http, tmp_path, cur=None, **kw):
    return imp.build_catalog(
        http, cur or curated(), today="2026-12-03", out_img=tmp_path / "img", **kw
    )


# --------------------------------------------------------------------------- licencias
@pytest.mark.parametrize(
    ("name", "expected"),
    [
        ("CC0", "CC0"), ("CC BY 4.0", "CC_BY"), ("CC BY-SA 3.0", "CC_BY_SA"),
        ("CC BY-SA 4.0", "CC_BY_SA"), ("Public domain", "DOMINIO_PUBLICO"), ("PD-self", "DOMINIO_PUBLICO"),
        ("CC BY-NC 4.0", None), ("CC BY-ND 2.0", None), ("CC BY-NC-SA 3.0", None), ("GFDL", None),
        ("Fair use", None), ("", None), ("Copyrighted free use", None),
    ],
)  # fmt: skip
def test_license_family(imp, name, expected):
    assert imp.license_family(name) == expected


def test_parse_commons_page_rejects_non_reusable_or_unattributed(imp):
    ok = imp.parse_commons_page(commons_page("File:A.jpg"), "2026-12-03")
    assert ok["autor"] == "Ana Pérez" and ok["licencia_codigo"] == "CC_BY_SA"
    assert ok["pagina_url"].startswith("https://commons.wikimedia.org/wiki/File:A")
    assert imp.parse_commons_page(commons_page("File:B.jpg", license_="CC BY-NC 4.0"), "d") is None
    assert (
        imp.parse_commons_page(commons_page("File:C.jpg", artist=""), "d") is None
    )  # CC BY exige autor
    assert (
        imp.parse_commons_page(commons_page("File:D.jpg", restrictions="trademarked"), "d") is None
    )
    assert imp.parse_commons_page(commons_page("File:E.svg", mime="image/svg+xml"), "d") is None
    pd = imp.parse_commons_page(
        commons_page("File:F.jpg", license_="Public domain", artist=""), "d"
    )
    assert pd["licencia_codigo"] == "DOMINIO_PUBLICO"  # el dominio público no exige autor


# --------------------------------------------------------------------------- generación completa
def test_build_species_with_mocked_services(imp, tmp_path):
    web = FakeWeb()
    cat, errors = build(imp, make_http(imp, web, tmp_path), tmp_path)
    assert errors == []
    s = cat["especies"][0]
    assert (
        s["familia"] == "Familiaceae"
        and s["gbif"]["id"] == 111
        and s["gbif"]["estado"] == "accepted"
    )
    assert s["sinonimos"] == ["Vieja planta"]  # sin variedades ni el propio nombre aceptado
    assert [f["id"] for f in s["procedencia"]["fuentes"]] == [
        "gbif",
        "wikipedia_en",
    ]  # es.wikipedia dio 404: no se cita
    img = s["imagen"]
    assert (
        img["autor"] == "Ana Pérez"
        and img["licencia"] == "CC BY-SA 4.0"
        and img["licencia_codigo"] == "CC_BY_SA"
    )
    assert img["fecha_consulta"] == "2026-12-03" and img["pagina_url"].startswith("https://commons")
    full, thumb = tmp_path / "img" / "mi_planta.webp", tmp_path / "img" / "mi_planta-m.webp"
    with PIL.open(full) as a, PIL.open(thumb) as b:
        assert a.format == "WEBP" and max(a.size) == 800 and max(b.size) == 400
    assert s["cuidado_externo"] is None
    assert cat["version"] == "2026-12-03.1" and "no sustituyen" in cat["aviso"]


def test_species_without_valid_image_keeps_empty_field(imp, tmp_path):
    web = FakeWeb(pages=[commons_page("File:Mi planta x.jpg", license_="CC BY-NC 4.0")])
    cat, errors = build(imp, make_http(imp, web, tmp_path), tmp_path)
    assert cat["especies"][0]["imagen"] is None and errors == []
    assert not (tmp_path / "img").exists() or not list((tmp_path / "img").iterdir())


def test_unrelated_titles_are_not_used_as_candidates(imp, tmp_path):
    web = FakeWeb(pages=[commons_page("File:Gato durmiendo.jpg")])
    cat, _ = build(imp, make_http(imp, web, tmp_path), tmp_path)
    assert cat["especies"][0]["imagen"] is None


def test_preferred_title_is_verified_and_used(imp, tmp_path):
    web = FakeWeb(pages=[commons_page("File:Elegida.jpg")])
    cur = curated(imagen={"busquedas": ["Mi planta"], "titulo": "File:Elegida.jpg"})
    cat, _ = build(imp, make_http(imp, web, tmp_path), tmp_path, cur=cur)
    assert cat["especies"][0]["imagen"]["titulo"] == "File:Elegida.jpg"
    bad = FakeWeb(pages=[commons_page("File:Elegida.jpg", license_="CC BY-ND 4.0")])
    cat2, _ = build(imp, make_http(imp, bad, tmp_path / "otro"), tmp_path / "otro", cur=cur)
    assert cat2["especies"][0]["imagen"] is None  # una licencia no reutilizable nunca se acepta


def test_disk_cache_avoids_repeated_requests(imp, tmp_path):
    web = FakeWeb()
    build(imp, make_http(imp, web, tmp_path), tmp_path)
    first = len(web.calls)
    assert first > 0
    build(imp, make_http(imp, web, tmp_path), tmp_path)  # misma caché en disco
    assert len(web.calls) == first


def test_offline_mode_fails_cleanly_without_cache_and_works_with_it(imp, tmp_path):
    cat, errors = build(imp, make_http(imp, FakeWeb(), tmp_path / "vacio", offline=True), tmp_path)
    assert cat["especies"] == [] and errors and "sin red" in errors[0].lower()
    web = FakeWeb()
    build(imp, make_http(imp, web, tmp_path), tmp_path)  # llena la caché
    n = len(web.calls)
    cat2, errors2 = build(imp, make_http(imp, web, tmp_path, offline=True), tmp_path)
    assert errors2 == [] and len(cat2["especies"]) == 1 and len(web.calls) == n


def test_retries_with_backoff_on_429_then_succeeds(imp, tmp_path):
    sleeps: list[float] = []
    web = FakeWeb(fail_first=2)
    client = httpx.Client(transport=httpx.MockTransport(web))
    http = imp.Http(client, imp.Cache(tmp_path / "c"), pause_s=0, sleep=sleeps.append)
    cat, errors = build(imp, http, tmp_path)
    assert errors == [] and cat["especies"][0]["gbif"]["id"] == 111
    assert sleeps and sleeps[0] >= 1  # respetó Retry-After


def test_persistent_failure_is_reported_and_previous_data_kept(imp, tmp_path):
    def always_500(_req):
        return httpx.Response(500)

    http = imp.Http(
        httpx.Client(transport=httpx.MockTransport(always_500)),
        imp.Cache(None),
        pause_s=0,
        sleep=lambda _s: None,
    )
    previous = {
        "especies": [{"id": "mi_planta", "id_db": 1, "nombre_cientifico": "Mi planta (anterior)"}]
    }
    cat, errors = build(imp, http, tmp_path, previous=previous)
    assert errors and "mi_planta" in errors[0]
    assert cat["especies"][0]["nombre_cientifico"] == "Mi planta (anterior)"


def test_perenual_is_optional_budgeted_and_never_called_without_key(imp, tmp_path):
    payload = {
        "data": [
            {
                "id": 7,
                "scientific_name": ["Mi planta"],
                "watering": "Average",
                "sunlight": ["full sun"],
                "cycle": "Perennial",
            }
        ]
    }
    web = FakeWeb(perenual=payload)
    cat, _ = build(imp, make_http(imp, web, tmp_path), tmp_path)
    assert (
        not any("perenual" in c for c in web.calls)
        and cat["especies"][0]["cuidado_externo"] is None
    )
    web2 = FakeWeb(perenual=payload)
    cat2, _ = build(
        imp, make_http(imp, web2, tmp_path / "k"), tmp_path / "k", perenual_key="CLAVE-DE-PRUEBA"
    )
    ext = cat2["especies"][0]["cuidado_externo"]
    assert (
        ext["fuente"] == "perenual"
        and ext["riego"] == "Average"
        and "sin verificar" in ext["aviso"]
    )
    assert sum("perenual" in c for c in web2.calls) == 1  # una petición por especie
    web3 = FakeWeb(perenual=payload)
    build(
        imp, make_http(imp, web3, tmp_path / "z"), tmp_path / "z", perenual_key="K", perenual_max=0
    )
    assert not any("perenual" in c for c in web3.calls)  # tope del plan gratuito


def test_perenual_free_plan_placeholders_are_ignored(imp, tmp_path):
    payload = {
        "data": [
            {
                "id": 9999,
                "scientific_name": [
                    "Upgrade Plans To Premium/Supreme - https://perenual.com/subscription-api-pricing. I'm sorry"
                ],
            }
        ]
    }
    cat, _ = build(
        imp, make_http(imp, FakeWeb(perenual=payload), tmp_path), tmp_path, perenual_key="K"
    )
    assert cat["especies"][0]["cuidado_externo"] is None


def test_outputs_are_written_and_copied_for_the_frontend(imp, tmp_path):
    cat, _ = build(imp, make_http(imp, FakeWeb(), tmp_path), tmp_path)
    imp.write_outputs(
        cat,
        tmp_path / "out" / "c.json",
        tmp_path / "img",
        tmp_path / "fe" / "c.json",
        tmp_path / "pub",
    )
    assert json.loads((tmp_path / "out" / "c.json").read_text(encoding="utf-8")) == cat
    assert (tmp_path / "fe" / "c.json").read_text(encoding="utf-8") == (
        tmp_path / "out" / "c.json"
    ).read_text(encoding="utf-8")
    assert {p.name for p in (tmp_path / "pub").iterdir()} == {"mi_planta.webp", "mi_planta-m.webp"}


def test_curated_input_is_consistent_with_catalog_domain_values(imp):
    from app.domain.catalog import CATALOG_IDS

    data = json.loads(imp.CURATED.read_text(encoding="utf-8"))
    groups = {g.value for g in CATALOG_IDS["tbl_grupo_planta"]}
    sources = {s.value for s in CATALOG_IDS["tbl_fuente_datos_botanicos"]}
    ids = [e["id"] for e in data["especies"]]
    assert len(set(ids)) == len(ids) == len({e["id_db"] for e in data["especies"]})
    for e in data["especies"]:
        assert e["grupo"] in groups and set(e["fuentes"]) <= sources
        assert e["imagen"]["busquedas"]
        # los textos propios nunca llevan claves ni conversiones a sensores
        assert "%" not in e["riego"]["frecuencia_orientativa"]


def test_script_never_reads_keys_from_the_frontend():
    text = SCRIPT.read_text(encoding="utf-8")
    assert "PERENUAL_API_KEY" in text and "VITE_" not in text
    for p in (Path(__file__).resolve().parents[2] / "frontend" / "src").rglob("*.ts*"):
        assert "PERENUAL" not in p.read_text(encoding="utf-8"), p
