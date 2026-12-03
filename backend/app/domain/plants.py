"""Catálogo botánico «Mi planta»: se carga del JSON versionado en el repositorio, SIN red y SIN claves.

El JSON lo genera `scripts/importar_catalogo_plantas.py` (curaduría propia + GBIF + Wikimedia Commons). Aquí sólo se lee,
se valida su coherencia con los catálogos del dominio y se ofrecen búsqueda y rutas de imagen.

La especie elegida es un dato DESCRIPTIVO: nunca modifica parámetros del hardware, umbrales ni reglas de seguridad.
"""

from __future__ import annotations

import json
import unicodedata
from functools import lru_cache
from pathlib import Path
from typing import Any

from app.domain.catalog import CATALOG_IDS

DOMAIN_DIR = Path(__file__).resolve().parent
CATALOG_PATH = DOMAIN_DIR / "plants_catalog.json"
IMAGES_DIR = DOMAIN_DIR / "plants_images"


def _fold(text: str) -> str:
    """Minúsculas y sin acentos, para buscar «arbol de jade» y encontrar «Árbol de jade»."""
    base = unicodedata.normalize("NFD", text.lower())
    return "".join(c for c in base if unicodedata.category(c) != "Mn")


@lru_cache(maxsize=1)
def load_catalog() -> dict[str, Any]:
    catalog = json.loads(CATALOG_PATH.read_text(encoding="utf-8"))
    _validate(catalog)
    return catalog


def _validate(catalog: dict[str, Any]) -> None:
    groups = {g.value for g in CATALOG_IDS["tbl_grupo_planta"]}
    levels = {g.value for g in CATALOG_IDS["tbl_nivel_dificultad"]}
    licenses = {g.value for g in CATALOG_IDS["tbl_licencia_imagen"]}
    ids: set[str] = set()
    db_ids: set[int] = set()
    for s in catalog["especies"]:
        if s["id"] in ids or s["id_db"] in db_ids:
            raise ValueError(f"Especie duplicada en el catálogo: {s['id']}")
        ids.add(s["id"])
        db_ids.add(s["id_db"])
        if s["grupo"] not in groups or s["dificultad"] not in levels:
            raise ValueError(f"{s['id']}: grupo o dificultad fuera del catálogo")
        img = s.get("imagen")
        if img and img["licencia_codigo"] not in licenses:
            raise ValueError(f"{s['id']}: licencia de imagen no reutilizable")


def species_by_id(species_id: str) -> dict[str, Any] | None:
    return next((s for s in load_catalog()["especies"] if s["id"] == species_id), None)


def _haystack(s: dict[str, Any]) -> str:
    parts = [
        s["nombre_cientifico"],
        s.get("familia") or "",
        *s["sinonimos"],
        *(n["texto"] for n in s["nombres_comunes"]),
        *s.get("nombres_en", []),
    ]
    return _fold(" ".join(parts))


def search(query: str | None = None, group: str | None = None) -> list[dict[str, Any]]:
    """Filtra por texto (nombre científico, sinónimos, nombres comunes, familia) y por grupo."""
    terms = _fold(query or "").split()
    out = []
    for s in load_catalog()["especies"]:
        if group and s["grupo"] != group:
            continue
        hay = _haystack(s)
        if all(t in hay for t in terms):
            out.append(s)
    return out


def image_file(species_id: str, size: str = "full") -> Path | None:
    """Ruta local de la imagen (o None si la especie no tiene imagen reutilizable verificada)."""
    s = species_by_id(species_id)
    img = s.get("imagen") if s else None
    if not img:
        return None
    rel = img["miniatura"] if size == "thumb" and img.get("miniatura") else img["archivo"]
    path = IMAGES_DIR / Path(rel).name
    return path if path.is_file() else None
