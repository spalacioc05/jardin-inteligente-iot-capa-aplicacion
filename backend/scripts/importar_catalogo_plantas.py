#!/usr/bin/env python
"""Genera el catálogo botánico «Mi planta» (JSON versionado + imágenes locales optimizadas).

USO (sólo en tiempo de desarrollo; la aplicación en ejecución NUNCA llama a estos servicios):

    cd backend && .venv/bin/python scripts/importar_catalogo_plantas.py            # genera el catálogo
    .venv/bin/python scripts/importar_catalogo_plantas.py --candidatos             # lista imágenes candidatas
    .venv/bin/python scripts/importar_catalogo_plantas.py --sin-red                # sólo con la caché en disco
    PERENUAL_API_KEY=... .venv/bin/python scripts/importar_catalogo_plantas.py --perenual

Fuentes y qué se toma de cada una:
  · Entrada curada  `scripts/data/plantas_curadas.json` (texto propio del proyecto: descripción, riego, luz,
    recomendaciones; toxicidad sólo si una fuente consultada la afirma).
  · GBIF  (api.gbif.org/v1, sin clave): verifica nombre aceptado, estado, familia y sinónimos; guarda el id.
  · Wikipedia (API pública): sólo comprueba que el artículo existe para citarlo como fuente consultada.
  · Wikimedia Commons (API pública): imágenes con licencia reutilizable (CC0, CC BY, CC BY-SA, dominio público)
    verificada con `extmetadata`; se descargan, se reducen a ≤ 800 px y se guardan en WebP con autor, título,
    licencia y enlace a la página de atribución. NO se usan fotos de tiendas. Sin imagen válida → campo vacío.
  · Perenual (OPCIONAL, https://perenual.com/docs/api): cuidado complementario. Requiere `PERENUAL_API_KEY` en
    el ENTORNO del backend (jamás en el frontend). Plan gratuito: se hace UNA petición por especie, con tope
    `--perenual-max` y caché en disco. Sin clave el script funciona igual con el catálogo curado.

Resultados:
  backend/app/domain/plants_catalog.json            catálogo canónico (lo carga el backend sin red)
  backend/app/domain/plants_images/*.webp           imágenes (≤ 800 px) y miniaturas (`-m`, ≤ 400 px)
  frontend/src/features/plants/data/plants_catalog.json   copia para el modo cloud (sin backend)
  frontend/public/plantas/*.webp                    copia servida por Vite / Cloudflare Pages
"""

from __future__ import annotations

import argparse
import hashlib
import html
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import date
from pathlib import Path
from typing import Any
from urllib.parse import quote

import httpx

HERE = Path(__file__).resolve().parent
BACKEND = HERE.parent
REPO = BACKEND.parent
CURATED = HERE / "data" / "plantas_curadas.json"
OUT_JSON = BACKEND / "app" / "domain" / "plants_catalog.json"
OUT_IMG = BACKEND / "app" / "domain" / "plants_images"
FRONT_JSON = REPO / "frontend" / "src" / "features" / "plants" / "data" / "plants_catalog.json"
FRONT_IMG = REPO / "frontend" / "public" / "plantas"
CACHE = BACKEND / "data" / "cache_catalogo_plantas"

USER_AGENT = "jardin-iot-udea/1.0 (proyecto academico UdeA; catalogo botanico; contacto: ver README del repositorio)"
TIMEOUT_S = 20.0
RETRIES = 3
PAUSE_S = 1.0
MAX_IMAGE_PX = 800
THUMB_PX = 400
MAX_SYNONYMS = 8
ESQUEMA = 1

GBIF = "https://api.gbif.org/v1"
COMMONS_API = "https://commons.wikimedia.org/w/api.php"
PERENUAL_LIST = "https://perenual.com/api/v2/species-list"

SOURCES: dict[str, dict[str, str]] = {
    "gbif": {
        "nombre": "GBIF Backbone Taxonomy",
        "licencia": "CC BY 4.0 (datos taxonómicos de GBIF)",
    },
    "wikipedia_es": {
        "nombre": "Wikipedia en español",
        "licencia": "CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)",
    },
    "wikipedia_en": {
        "nombre": "Wikipedia en inglés",
        "licencia": "CC BY-SA 4.0 (sólo consultada; el texto del catálogo es redacción propia)",
    },
    "aspca": {
        "nombre": "ASPCA · Toxic and Non-toxic Plants",
        "licencia": "© ASPCA (sólo se cita el dato de toxicidad, con enlace a la fuente)",
    },
    "curado_proyecto": {
        "nombre": "Curaduría del proyecto Jardín IoT (UdeA)",
        "licencia": "Redacción propia del proyecto",
    },
}

ALLOWED_LICENSES: list[tuple[str, re.Pattern[str]]] = [
    ("CC0", re.compile(r"^(cc0|cc[ -]zero)", re.I)),
    ("DOMINIO_PUBLICO", re.compile(r"^(public domain|pd\b|pd-)", re.I)),
    ("CC_BY_SA", re.compile(r"^cc[ -]by[ -]sa[ -]\d", re.I)),
    ("CC_BY", re.compile(r"^cc[ -]by[ -]\d", re.I)),
]
REJECT = re.compile(r"\b(nc|nd|gfdl|fair use|copyrighted|all rights reserved)\b", re.I)
IMAGE_MIMES = {"image/jpeg", "image/png", "image/webp"}


class ImportError_(Exception):  # noqa: N818 - nombre claro para el usuario del script
    """Error recuperable del importador (red, datos o imagen)."""


# --------------------------------------------------------------------------- caché y HTTP
class Cache:
    """Caché en disco (JSON y binarios) para no repetir peticiones ni gastar el plan gratuito de Perenual."""

    def __init__(self, root: Path | None, *, refresh: bool = False) -> None:
        self.root = root
        self.refresh = refresh
        if root is not None:
            root.mkdir(parents=True, exist_ok=True)

    def _path(self, key: str, suffix: str) -> Path | None:
        if self.root is None:
            return None
        return self.root / f"{hashlib.sha256(key.encode()).hexdigest()[:40]}{suffix}"

    def get_json(self, key: str) -> Any | None:
        p = self._path(key, ".json")
        if p is None or self.refresh or not p.exists():
            return None
        return json.loads(p.read_text(encoding="utf-8"))

    def put_json(self, key: str, value: Any) -> None:
        p = self._path(key, ".json")
        if p is not None:
            p.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")

    def get_bytes(self, key: str) -> bytes | None:
        p = self._path(key, ".bin")
        if p is None or self.refresh or not p.exists():
            return None
        return p.read_bytes()

    def put_bytes(self, key: str, value: bytes) -> None:
        p = self._path(key, ".bin")
        if p is not None:
            p.write_bytes(value)


class Http:
    def __init__(
        self,
        client: httpx.Client,
        cache: Cache,
        *,
        offline: bool = False,
        pause_s: float = PAUSE_S,
        sleep=time.sleep,
    ) -> None:
        self.client = client
        self.cache = cache
        self.offline = offline
        self.pause_s = pause_s
        self.sleep = sleep
        self.requests = 0

    def _fetch(self, url: str, params: dict[str, Any] | None) -> httpx.Response:
        if self.offline:
            raise ImportError_(f"Modo sin red: no hay caché para {url}")
        last: Exception | None = None
        for attempt in range(RETRIES):
            try:
                self.requests += 1
                r = self.client.get(url, params=params, timeout=TIMEOUT_S)
                if r.status_code in (429, 500, 502, 503, 504):
                    wait = r.headers.get("retry-after", "")
                    delay = float(wait) if wait.isdigit() else 2.0 * (attempt + 1)
                    last = ImportError_(f"HTTP {r.status_code} en {url}")
                    self.sleep(min(delay, 20.0))
                    continue
                self.sleep(self.pause_s)
                return r
            except httpx.HTTPError as exc:
                last = exc
                self.sleep(1.0 * (attempt + 1))
        raise ImportError_(f"No se pudo consultar {url}: {last}")

    def json(self, url: str, params: dict[str, Any] | None = None, *, ok_404: bool = False) -> Any:
        key = url + "?" + json.dumps(params or {}, sort_keys=True)
        hit = self.cache.get_json(key)
        if hit is not None:
            return hit
        r = self._fetch(url, params)
        if r.status_code == 404 and ok_404:
            self.cache.put_json(key, {"__404__": True})
            return {"__404__": True}
        if r.status_code != 200:
            raise ImportError_(f"HTTP {r.status_code} en {url}")
        try:
            data = r.json()
        except ValueError as exc:
            raise ImportError_(f"Respuesta no JSON de {url}") from exc
        self.cache.put_json(key, data)
        return data

    def bytes(self, url: str) -> bytes:
        hit = self.cache.get_bytes(url)
        if hit is not None:
            return hit
        r = self._fetch(url, None)
        if r.status_code != 200:
            raise ImportError_(f"HTTP {r.status_code} al descargar {url}")
        self.cache.put_bytes(url, r.content)
        return r.content


# --------------------------------------------------------------------------- GBIF
def _is_species_level(name: str) -> bool:
    return (
        not re.search(r"\b(var|subsp|f|ssp)\.?\s", name) and "?" not in name and " × " not in name
    )


def gbif_lookup(http: Http, name: str) -> dict[str, Any]:
    m = http.json(f"{GBIF}/species/match", {"name": name})
    key = m.get("usageKey")
    if not key:
        raise ImportError_(f"GBIF no reconoce «{name}» (matchType={m.get('matchType')})")
    syn = http.json(f"{GBIF}/species/{key}/synonyms", {"limit": 60})
    seen: set[str] = set()
    synonyms: list[str] = []
    accepted = m.get("canonicalName", name)
    for r in syn.get("results", []):
        canon = r.get("canonicalName") or ""
        if (
            r.get("rank") == "SPECIES"  # sin variedades, subespecies ni formas
            and canon
            and canon != accepted
            and canon not in seen
            and _is_species_level(canon)
        ):
            seen.add(canon)
            synonyms.append(canon)
    return {
        "id": int(key),
        "nombre_aceptado": m.get("scientificName", name),
        "nombre_canonico": accepted,
        "estado": str(m.get("status", "")).lower() or "desconocido",
        "tipo_coincidencia": str(m.get("matchType", "")).lower(),
        "familia": m.get("family"),
        "sinonimos": synonyms[:MAX_SYNONYMS],
        "url": f"https://www.gbif.org/species/{key}",
    }


# --------------------------------------------------------------------------- Wikipedia
def wikipedia_url(http: Http, lang: str, title: str) -> str | None:
    """URL del artículo si existe (la API de resumen devuelve 404 si no). Sólo se usa para citar la fuente."""
    slug = quote(title.replace(" ", "_"), safe="")
    data = http.json(f"https://{lang}.wikipedia.org/api/rest_v1/page/summary/{slug}", ok_404=True)
    if data.get("__404__"):
        return None
    t = data.get("title") or title
    return f"https://{lang}.wikipedia.org/wiki/{quote(str(t).replace(' ', '_'), safe=':_()')}"


# --------------------------------------------------------------------------- Commons
def _strip_html(value: str) -> str:
    text = re.sub(r"<[^>]+>", " ", value or "")
    return re.sub(r"\s+", " ", html.unescape(text)).strip()


def license_family(short_name: str) -> str | None:
    """Familia de licencia reutilizable o None si no cumple (NC, ND, GFDL, restricciones…)."""
    s = (short_name or "").strip()
    if not s or REJECT.search(s):
        return None
    for code, pat in ALLOWED_LICENSES:
        if pat.search(s):
            return code
    return None


def parse_commons_page(page: dict[str, Any], today: str) -> dict[str, Any] | None:
    """Convierte una página de Commons en un candidato verificado o None si no es reutilizable."""
    info = (page.get("imageinfo") or [None])[0]
    if not info or info.get("mime") not in IMAGE_MIMES:
        return None
    meta = info.get("extmetadata") or {}

    def val(k: str) -> str:
        return _strip_html((meta.get(k) or {}).get("value", ""))

    short = val("LicenseShortName")
    family = license_family(short)
    if family is None:
        return None
    if val("Restrictions"):
        return None
    author = val("Artist")
    if family in {"CC_BY", "CC_BY_SA"} and not author:
        return None
    title = page.get("title", "")
    return {
        "titulo": title,
        "autor": author or "Dominio público / sin autor indicado en Commons",
        "licencia": short,
        "licencia_codigo": family,
        "licencia_url": val("LicenseUrl") or None,
        "pagina_url": info.get("descriptionurl")
        or f"https://commons.wikimedia.org/wiki/{quote(title.replace(' ', '_'))}",
        "descripcion": val("ImageDescription")[:240],
        "url_descarga": info.get("thumburl") or info.get("url"),
        "ancho_origen": info.get("width"),
        "alto_origen": info.get("height"),
        "fecha_consulta": today,
    }


def commons_query(http: Http, params: dict[str, Any]) -> list[dict[str, Any]]:
    base = {
        "action": "query",
        "format": "json",
        "prop": "imageinfo",
        "iiprop": "url|mime|size|extmetadata",
        "iiurlwidth": MAX_IMAGE_PX,
        "iiextmetadatafilter": "LicenseShortName|LicenseUrl|Artist|ImageDescription|Restrictions",
    }
    data = http.json(COMMONS_API, {**base, **params})
    return list((data.get("query", {}).get("pages") or {}).values())


def commons_candidates(
    http: Http, queries: list[str], today: str, words: list[str]
) -> list[dict[str, Any]]:
    """Candidatos válidos (licencia reutilizable verificada) cuyo título menciona la especie, ordenados."""
    found: dict[str, dict[str, Any]] = {}
    for q in queries:
        pages = commons_query(
            http, {"generator": "search", "gsrsearch": q, "gsrnamespace": 6, "gsrlimit": 15}
        )
        for page in pages:
            cand = parse_commons_page(page, today)
            if cand and any(w.lower() in cand["titulo"].lower() for w in words):
                found.setdefault(cand["titulo"], cand)
    return sorted(
        found.values(),
        key=lambda c: (-min(c["ancho_origen"] or 0, 4000), c["titulo"]),
    )


def commons_by_title(http: Http, title: str, today: str) -> dict[str, Any]:
    pages = commons_query(http, {"titles": title})
    for page in pages:
        cand = parse_commons_page(page, today)
        if cand:
            return cand
    raise ImportError_(f"La imagen «{title}» no existe o su licencia no es reutilizable")


# --------------------------------------------------------------------------- imágenes
def _resize_pillow(data: bytes, max_px: int) -> tuple[bytes, int, int]:
    from PIL import Image, ImageOps  # noqa: PLC0415 - dependencia opcional (extra «catalogo»)

    with Image.open(io.BytesIO(data)) as im:
        im = ImageOps.exif_transpose(im).convert("RGB")
        im.thumbnail((max_px, max_px), Image.Resampling.LANCZOS)
        out = io.BytesIO()
        im.save(out, "WEBP", quality=80, method=6)
        return out.getvalue(), im.width, im.height


def _resize_sips(
    data: bytes, max_px: int
) -> tuple[bytes, int, int]:  # pragma: no cover - sólo macOS
    if not shutil.which("sips"):
        raise ImportError_(
            "Se requiere Pillow (pip install Pillow) o `sips` (macOS) para redimensionar"
        )
    with tempfile.TemporaryDirectory() as tmp:
        src, dst = Path(tmp) / "in.img", Path(tmp) / "out.jpg"
        src.write_bytes(data)
        subprocess.run(  # noqa: S603 - argumentos fijos, rutas temporales propias
            [
                "/usr/bin/sips",
                "-Z",
                str(max_px),
                "-s",
                "format",
                "jpeg",
                str(src),
                "--out",
                str(dst),
            ],
            check=True,
            capture_output=True,
        )
        raw = dst.read_bytes()
    w = h = max_px
    return raw, w, h


def resize_image(data: bytes, max_px: int) -> tuple[bytes, int, int, str]:
    """Devuelve (bytes, ancho, alto, extensión). WebP con Pillow; JPEG con `sips` si no hay Pillow."""
    try:
        import PIL  # noqa: F401, PLC0415
    except ImportError:
        raw, w, h = _resize_sips(data, max_px)
        return raw, w, h, "jpg"
    try:
        raw, w, h = _resize_pillow(data, max_px)
    except Exception as exc:
        raise ImportError_(f"No se pudo procesar la imagen: {exc}") from exc
    return raw, w, h, "webp"


def save_image(http: Http, cand: dict[str, Any], species_id: str, out_dir: Path) -> dict[str, Any]:
    raw = http.bytes(cand["url_descarga"])
    full, w, h, ext = resize_image(raw, MAX_IMAGE_PX)
    thumb, tw, th, _ = resize_image(raw, THUMB_PX)
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / f"{species_id}.{ext}").write_bytes(full)
    (out_dir / f"{species_id}-m.{ext}").write_bytes(thumb)
    return {
        "archivo": f"plantas/{species_id}.{ext}",
        "miniatura": f"plantas/{species_id}-m.{ext}",
        "ancho": w,
        "alto": h,
        "ancho_miniatura": tw,
        "alto_miniatura": th,
        "autor": cand["autor"],
        "titulo": cand["titulo"],
        "licencia": cand["licencia"],
        "licencia_codigo": cand["licencia_codigo"],
        "licencia_url": cand["licencia_url"],
        "pagina_url": cand["pagina_url"],
        "fuente": "Wikimedia Commons",
        "fecha_consulta": cand["fecha_consulta"],
        "modificaciones": f"Redimensionada a ≤ {MAX_IMAGE_PX} px y convertida a {ext.upper()}.",
    }


# --------------------------------------------------------------------------- Perenual (opcional)
def perenual_care(http: Http, api_key: str, name: str, today: str) -> dict[str, Any] | None:
    """Cuidado complementario de Perenual (1 petición por especie, en caché). Los datos NO se mezclan con la curaduría."""
    data = http.json(PERENUAL_LIST, {"key": api_key, "q": name})
    wanted = name.lower()
    for r in data.get("data", []):
        sci = [str(s).lower() for s in (r.get("scientific_name") or [])]
        if "upgrade" in " ".join(sci):  # marcador del plan gratuito para especies de pago
            continue
        if wanted in sci:
            return {
                "fuente": "perenual",
                "id": r.get("id"),
                "riego": r.get("watering"),
                "luz": r.get("sunlight") or [],
                "ciclo": r.get("cycle"),
                "url": "https://perenual.com/plant-species-database-search-finder",
                "fecha_consulta": today,
                "aviso": "Dato del proveedor Perenual, sin verificar por el proyecto; no sustituye la curaduría.",
            }
    return None


# --------------------------------------------------------------------------- construcción
def build_species(
    http: Http,
    entry: dict[str, Any],
    *,
    today: str,
    out_img: Path,
    perenual_key: str | None,
    perenual_budget: list[int],
    previous: dict[str, Any] | None,
    only_candidates: bool = False,
) -> dict[str, Any]:
    sid = entry["id"]
    gbif = gbif_lookup(http, entry.get("nombre_gbif_consulta") or entry["nombre_cientifico"])
    synonyms = list(dict.fromkeys([*entry.get("sinonimos_extra", []), *gbif["sinonimos"]]))
    sources: list[dict[str, Any]] = []
    for src in entry["fuentes"]:
        meta = SOURCES[src]
        url: str | None
        if src == "gbif":
            url = gbif["url"]
        elif src in {"wikipedia_es", "wikipedia_en"}:
            url = wikipedia_url(
                http, src[-2:], entry.get("nombre_gbif_consulta") or entry["nombre_cientifico"]
            )
            if url is None:
                print(f"  · {sid}: sin artículo en {meta['nombre']} (no se cita)", file=sys.stderr)
                continue
        elif src == "aspca":
            url = (entry.get("toxicidad") or {}).get("fuente_url")
            if not url:
                continue
        else:
            url = None
        sources.append(
            {
                "id": src,
                "nombre": meta["nombre"],
                "url": url,
                "licencia": meta["licencia"],
                "fecha_consulta": today,
            }
        )

    image: dict[str, Any] | None = None
    queries = entry["imagen"]["busquedas"]
    words = [entry["nombre_cientifico"].replace(" × ", " "), *queries]
    try:
        if entry["imagen"].get("titulo"):
            cand = commons_by_title(http, entry["imagen"]["titulo"], today)
        else:
            cands = commons_candidates(http, queries, today, words)
            cand = cands[0] if cands else None
            if only_candidates:
                for c in cands[:8]:
                    print(
                        f"    - {c['titulo']} | {c['licencia']} | {c['autor'][:40]} | {c['ancho_origen']}x{c['alto_origen']}"
                    )
        if cand and not only_candidates:
            image = save_image(http, cand, sid, out_img)
    except ImportError_ as exc:
        print(f"  · {sid}: sin imagen ({exc})", file=sys.stderr)
        if previous and previous.get("imagen"):
            image = previous["imagen"]  # conserva la imagen anterior si la red falla

    external = None
    if perenual_key and perenual_budget[0] > 0:
        perenual_budget[0] -= 1
        try:
            external = perenual_care(http, perenual_key, entry["nombre_cientifico"], today)
        except ImportError_ as exc:
            print(f"  · {sid}: Perenual no disponible ({exc})", file=sys.stderr)
    elif previous:
        external = previous.get("cuidado_externo")

    species = {
        "id": sid,
        "id_db": entry["id_db"],
        "nombre_cientifico": entry["nombre_cientifico"],
        "sinonimos": synonyms,
        "nombres_comunes": entry.get("nombres_comunes", []),
        "nombres_en": entry.get("nombres_en", []),
        "familia": gbif["familia"],
        "grupo": entry["grupo"],
        "descripcion": entry["descripcion"],
        "riego": entry["riego"],
        "luz": entry["luz"],
        "dificultad": entry["dificultad"],
        "toxicidad": entry["toxicidad"],
        "recomendaciones": entry["recomendaciones"],
        "justificacion": entry.get("justificacion"),
        "identificacion_sugerida": entry.get("identificacion_sugerida"),
        "gbif": {
            k: gbif[k] for k in ("id", "nombre_aceptado", "estado", "tipo_coincidencia", "url")
        }
        | {"fecha_consulta": today},
        "procedencia": {
            "fuentes": sources,
            "licencia_texto": "Redacción propia del proyecto Jardín IoT (UdeA); hechos de las fuentes citadas.",
            "fecha_consulta": today,
        },
        "imagen": image,
        "cuidado_externo": external,
    }
    return species


def build_catalog(
    http: Http,
    curated: dict[str, Any],
    *,
    today: str,
    out_img: Path,
    perenual_key: str | None = None,
    perenual_max: int = 12,
    previous: dict[str, Any] | None = None,
    only_candidates: bool = False,
) -> tuple[dict[str, Any], list[str]]:
    prev = {s["id"]: s for s in (previous or {}).get("especies", [])}
    budget = [perenual_max]
    species: list[dict[str, Any]] = []
    errors: list[str] = []
    for entry in curated["especies"]:
        print(f"→ {entry['id']}", file=sys.stderr)
        try:
            species.append(
                build_species(
                    http,
                    entry,
                    today=today,
                    out_img=out_img,
                    perenual_key=perenual_key,
                    perenual_budget=budget,
                    previous=prev.get(entry["id"]),
                    only_candidates=only_candidates,
                )
            )
        except ImportError_ as exc:
            errors.append(f"{entry['id']}: {exc}")
            if entry["id"] in prev:
                species.append(prev[entry["id"]])  # conserva lo anterior si la red falla
    catalog = {
        "esquema": ESQUEMA,
        "version": f"{today}.1",
        "generado": today,
        "licencia_texto": curated["licencia_texto"],
        "aviso": "Recomendaciones orientativas de cultivo; no sustituyen la consulta a una persona experta. "
        "No se convierten a porcentajes de sensor ni a lux: la especie elegida no cambia ningún parámetro del hardware.",
        "especies": species,
    }
    return catalog, errors


def write_outputs(
    catalog: dict[str, Any],
    out_json: Path,
    out_img: Path,
    front_json: Path | None,
    front_img: Path | None,
) -> None:
    text = json.dumps(catalog, ensure_ascii=False, indent=2) + "\n"
    out_json.parent.mkdir(parents=True, exist_ok=True)
    out_json.write_text(text, encoding="utf-8")
    if front_json is not None:
        front_json.parent.mkdir(parents=True, exist_ok=True)
        front_json.write_text(text, encoding="utf-8")
    if front_img is not None and out_img.exists():
        front_img.mkdir(parents=True, exist_ok=True)
        for f in out_img.iterdir():
            if f.suffix in {".webp", ".jpg"}:
                shutil.copy2(f, front_img / f.name)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument(
        "--candidatos",
        action="store_true",
        help="sólo lista imágenes candidatas de Commons (no escribe nada)",
    )
    ap.add_argument("--sin-red", action="store_true", help="usa únicamente la caché en disco")
    ap.add_argument("--refrescar", action="store_true", help="ignora la caché y vuelve a consultar")
    ap.add_argument(
        "--perenual",
        action="store_true",
        help="añade cuidado de Perenual (requiere PERENUAL_API_KEY en el entorno)",
    )
    ap.add_argument(
        "--perenual-max",
        type=int,
        default=12,
        help="tope de peticiones a Perenual por ejecución (plan gratuito)",
    )
    ap.add_argument(
        "--fecha", default=date.today().isoformat(), help="fecha de consulta AAAA-MM-DD"
    )
    ap.add_argument("--solo", help="ids de especie separados por coma")
    ap.add_argument("--curado", type=Path, default=CURATED)
    args = ap.parse_args(argv)

    key = os.environ.get("PERENUAL_API_KEY", "").strip() or None
    if args.perenual and not key:
        print(
            "PERENUAL_API_KEY no está definida: se continúa sólo con el catálogo curado.",
            file=sys.stderr,
        )
    curated = json.loads(args.curado.read_text(encoding="utf-8"))
    if args.solo:
        wanted = {s.strip() for s in args.solo.split(",")}
        curated["especies"] = [e for e in curated["especies"] if e["id"] in wanted]
    previous = json.loads(OUT_JSON.read_text(encoding="utf-8")) if OUT_JSON.exists() else None
    with httpx.Client(headers={"User-Agent": USER_AGENT}, follow_redirects=True) as client:
        http = Http(client, Cache(CACHE, refresh=args.refrescar), offline=args.sin_red)
        catalog, errors = build_catalog(
            http,
            curated,
            today=args.fecha,
            out_img=OUT_IMG,
            perenual_key=key if args.perenual else None,
            perenual_max=args.perenual_max,
            previous=previous,
            only_candidates=args.candidatos,
        )
    if args.candidatos:
        return 0
    if args.solo and previous:  # actualización parcial: mezcla con el catálogo previo
        merged = {s["id"]: s for s in previous["especies"]} | {
            s["id"]: s for s in catalog["especies"]
        }
        catalog["especies"] = sorted(merged.values(), key=lambda s: s["id_db"])
    write_outputs(catalog, OUT_JSON, OUT_IMG, FRONT_JSON, FRONT_IMG)
    print(
        f"Catálogo: {len(catalog['especies'])} especies · {http.requests} peticiones de red",
        file=sys.stderr,
    )
    for e in errors:
        print(f"ERROR {e}", file=sys.stderr)
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
