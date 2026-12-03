"""Bitácora de mantenimiento (espejo local de la migración 9 de Supabase).

Revisión ADITIVA: no modifica ninguna tabla de la revisión 0001. El DDL está congelado aquí (no depende
de `app.*`). Agrega:
  · `tbl_tipo_mantenimiento` (catálogo) y dos acciones de auditoría (`maintenance.create`, `maintenance.void`).
  · `tbl_mantenimiento`: registro de sólo inserción; el único cambio permitido es pasar de «vigente» a
    «anulado» con motivo (trigger `trg_mantenimiento_inmutable`).
"""

from __future__ import annotations

from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None

TIPOS = [
    (1, "CALIBRACION", "Calibración de un sensor"),
    (2, "LIMPIEZA", "Limpieza"),
    (3, "REVISION", "Revisión o inspección"),
    (4, "REEMPLAZO", "Reemplazo de un componente"),
    (5, "RECARGA_TANQUE", "Recarga de agua del tanque"),
    (6, "CABLEADO", "Revisión o cambio de cableado"),
    (7, "OTRO", "Otro"),
]
ACCIONES = [
    (7, "maintenance.create", "Registro de mantenimiento"),
    (8, "maintenance.void", "Anulación de un registro de mantenimiento"),
]

TABLES_DDL = [
    """CREATE TABLE tbl_tipo_mantenimiento (
	id_tipo_mantenimiento SMALLINT NOT NULL, 
	cod_tipo_mantenimiento VARCHAR(40) NOT NULL, 
	desc_tipo_mantenimiento VARCHAR(200) NOT NULL, 
	es_activo BOOLEAN DEFAULT 1 NOT NULL, 
	PRIMARY KEY (id_tipo_mantenimiento), 
	CONSTRAINT uq_tipo_mantenimiento_cod UNIQUE (cod_tipo_mantenimiento)
)""",
    """CREATE TABLE tbl_mantenimiento (
	id_mantenimiento INTEGER NOT NULL, 
	id_dispositivo INTEGER NOT NULL, 
	id_tipo_mantenimiento SMALLINT NOT NULL, 
	cod_componente VARCHAR(40), 
	desc_detalle TEXT NOT NULL, 
	fecha_realizado DATETIME NOT NULL, 
	fecha_registro DATETIME NOT NULL, 
	desc_registrante VARCHAR(120) NOT NULL, 
	es_anulado BOOLEAN DEFAULT '0' NOT NULL, 
	fecha_anulacion DATETIME, 
	desc_anulador VARCHAR(120), 
	desc_motivo_anulacion TEXT, 
	PRIMARY KEY (id_mantenimiento), 
	CONSTRAINT chk_mantenimiento_componente CHECK (cod_componente IS NULL OR (cod_componente <> '' AND cod_componente = trim(cod_componente))), 
	CONSTRAINT chk_mantenimiento_detalle CHECK (trim(desc_detalle) <> '' AND length(desc_detalle) <= 1000), 
	CONSTRAINT chk_mantenimiento_fecha_min CHECK (fecha_realizado >= '2020-01-01 00:00:00'), 
	CONSTRAINT chk_mantenimiento_no_futuro CHECK (julianday(fecha_realizado) <= julianday(fecha_registro) + 5.0 / 1440), 
	CONSTRAINT chk_mantenimiento_anulacion CHECK ((es_anulado = 0 AND fecha_anulacion IS NULL AND desc_anulador IS NULL AND desc_motivo_anulacion IS NULL) OR (es_anulado = 1 AND fecha_anulacion IS NOT NULL AND desc_anulador IS NOT NULL AND desc_motivo_anulacion IS NOT NULL AND trim(desc_motivo_anulacion) <> '')), 
	CONSTRAINT fk_mantenimiento_dispositivo FOREIGN KEY(id_dispositivo) REFERENCES tbl_dispositivo (id_dispositivo) ON DELETE CASCADE, 
	CONSTRAINT fk_mantenimiento_tipo FOREIGN KEY(id_tipo_mantenimiento) REFERENCES tbl_tipo_mantenimiento (id_tipo_mantenimiento)
)""",
    "CREATE INDEX idx_mantenimiento_dispositivo_fecha ON tbl_mantenimiento (id_dispositivo, fecha_realizado)",
    "CREATE INDEX idx_mantenimiento_registrante_fecha ON tbl_mantenimiento (desc_registrante, fecha_registro)",
]

# Sólo se permite pasar de «vigente» a «anulado» sin tocar ningún otro dato.
TRIGGER = """CREATE TRIGGER trg_mantenimiento_inmutable BEFORE UPDATE ON tbl_mantenimiento
WHEN NOT (
  OLD.es_anulado = 0 AND NEW.es_anulado = 1
  AND NEW.id_mantenimiento = OLD.id_mantenimiento
  AND NEW.id_dispositivo = OLD.id_dispositivo
  AND NEW.id_tipo_mantenimiento = OLD.id_tipo_mantenimiento
  AND NEW.cod_componente IS OLD.cod_componente
  AND NEW.desc_detalle = OLD.desc_detalle
  AND NEW.fecha_realizado = OLD.fecha_realizado
  AND NEW.fecha_registro = OLD.fecha_registro
  AND NEW.desc_registrante = OLD.desc_registrante)
BEGIN SELECT RAISE(ABORT, 'tbl_mantenimiento sólo admite anulación (con motivo)'); END"""


def _q(v: str) -> str:
    return "'" + v.replace("'", "''") + "'"


def upgrade() -> None:
    for stmt in TABLES_DDL:
        op.execute(stmt)
    for i, cod, desc in TIPOS:
        op.execute(
            "INSERT INTO tbl_tipo_mantenimiento (id_tipo_mantenimiento, cod_tipo_mantenimiento, "
            f"desc_tipo_mantenimiento) VALUES ({i}, {_q(cod)}, {_q(desc)})"
        )
    for i, cod, desc in ACCIONES:
        op.execute(
            "INSERT INTO tbl_tipo_accion_auditoria (id_tipo_accion_auditoria, "
            "cod_tipo_accion_auditoria, desc_tipo_accion_auditoria) "
            f"VALUES ({i}, {_q(cod)}, {_q(desc)})"
        )
    op.execute(TRIGGER)


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS trg_mantenimiento_inmutable")
    op.execute("DROP TABLE IF EXISTS tbl_mantenimiento")
    op.execute("DROP TABLE IF EXISTS tbl_tipo_mantenimiento")
    op.execute("DELETE FROM tbl_tipo_accion_auditoria WHERE id_tipo_accion_auditoria IN (7, 8)")
