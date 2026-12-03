"""Paridad entre el modelo local (SQLite/Python) y las migraciones SQL de Supabase.

No ejecuta PostgreSQL (no hay instancia en el entorno de pruebas): compara los catálogos
sembrados, el vocabulario de columnas y los nombres de funciones con lo que el backend usa, para
detectar divergencias entre ambos almacenes antes de desplegar.
"""

from __future__ import annotations

import re
from pathlib import Path

from sqlalchemy import select

from app.application import sync
from app.domain.catalog import CATALOG_IDS
from app.infrastructure.persistence import tables as T

SUPABASE = Path(__file__).resolve().parents[2] / "supabase" / "migrations"


def sql(pattern: str) -> str:
    return "\n".join(p.read_text(encoding="utf-8") for p in sorted(SUPABASE.glob(pattern)))


def seeds() -> dict[str, dict[str, int]]:
    text = sql("*.sql")  # el catálogo puede ampliarse en migraciones posteriores (aditivas)
    out: dict[str, dict[str, int]] = {}
    for m in re.finditer(
        r"insert into catalog_schema\.(tbl_\w+)\s*\(([^)]*)\)\s*values(.*?)\)\s*;[ \t]*$",
        text,
        re.S | re.I | re.M,
    ):
        table, cols, body = m.group(1), m.group(2), m.group(3)
        if "cod_" not in cols:
            continue
        out.setdefault(table, {}).update(
            {r.group(2): int(r.group(1)) for r in re.finditer(r"\(\s*(\d+)\s*,\s*'([^']+)'", body)}
        )
    return out


def test_catalog_ids_in_supabase_match_python_domain():
    expected = {
        t: {(c.value if hasattr(c, "value") else c): i for c, i in m.items()}
        for t, m in CATALOG_IDS.items()
    }
    assert seeds() == expected


async def test_catalog_ids_in_supabase_match_sqlite_seed(h):
    sqlite_rows = {}
    async with h.c.db.session() as s:
        for name, tbl in T.CATALOG_TABLES.items():
            stem = name.removeprefix("tbl_")
            sqlite_rows[name] = {
                r[1]: r[0]
                for r in (await s.execute(select(tbl.c[f"id_{stem}"], tbl.c[f"cod_{stem}"]))).all()
            }
    assert seeds() == sqlite_rows


def test_every_local_table_exists_in_supabase_with_same_columns_where_shared():
    """Las tablas de dominio comparten nombre; las columnas locales deben existir en la nube."""
    cloud = sql("*.sql")
    local_only = {"tbl_cola_sincronizacion"}
    for name in T.metadata.tables:
        if name in local_only:
            continue
        assert re.search(rf"\b{name}\b", cloud), f"{name} no existe en las migraciones de Supabase"
    # columnas de medición y control de integridad clave
    for col in (*T.MEDICION_COLUMNS, "num_secuencia", "id_sesion_arranque", "es_simulado"):
        assert col in cloud, col


def test_bridge_functions_used_by_backend_exist_in_supabase():
    cloud = sql("*puente_y_retencion.sql")
    for fn in (*sync.RPC_FOR_KIND.values(), "fn_puente_registrar_dispositivo",
               "fn_puente_actualizar_estado_actual", "fn_puente_expirar_comandos",
               "fn_puente_reclamar_comandos", "fn_puente_sincronizar_configuracion"):  # fmt: skip
        assert f"function api_schema.{fn}" in cloud, fn


def test_supabase_exposes_only_api_schema_and_uses_standard_names():
    config = (SUPABASE.parent / "config.toml").read_text(encoding="utf-8")
    assert re.search(r'schemas\s*=\s*\["api_schema"\]', config)
    ddl = sql("*.sql")
    for stmt in re.findall(r"create table ([\w.]+)", ddl, re.I):
        if stmt.endswith("tbl_"):  # catálogos simples generados en un bucle (tbl_%1$s)
            continue
        assert re.search(r"\.tbl_\w+$", stmt), stmt
    for fn in re.findall(r"create (?:or replace )?function ([\w.]+)", ddl, re.I):
        assert re.search(r"\.fn_\w+$", fn), fn
    for trg in re.findall(r"create trigger (\w+)", ddl, re.I):
        assert trg.startswith("trg_"), trg
    for pol in re.findall(r"create policy (\w+)", ddl, re.I):
        assert pol.startswith("pol_"), pol
    # nada del modelo se crea en `public`
    assert not re.search(r"create (?:table|view|function) public\.", ddl, re.I)
