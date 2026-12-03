"""Modelo de datos v2 (SQLite local). Espejo de los esquemas lógicos de Supabase.

Nomenclatura: `tbl_`, `id_`, `cod_`, `desc_`, `fecha_`, `pk_/fk_/uq_/chk_/idx_` (ver
`docs/datos/diccionario-datos.md`). SQLite no tiene esquemas: los nombres de objeto son únicos en
todo el modelo, de modo que el mapeo a `raw_schema`/`catalog_schema`/`core_schema`/`quality_schema`
es sólo lógico (se documenta en el diccionario).

Las vistas y los triggers viven en la migración de Alembic (`0001_modelo_datos_v2`); estas
definiciones son la fuente del DDL de tablas (la migración lo congela) y las usa el repositorio.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Column,
    Date,
    DateTime,
    Float,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    MetaData,
    PrimaryKeyConstraint,
    SmallInteger,
    String,
    Table,
    Text,
    UniqueConstraint,
    text,
    true,
)
from sqlalchemy.orm import DeclarativeBase
from sqlalchemy.types import TypeDecorator

from app.domain.catalog import QUALITY_OK_ID


class UTCDateTime(TypeDecorator):
    """Almacena siempre UTC (naive en SQLite) y devuelve datetimes con tz UTC."""

    impl = DateTime
    cache_ok = True

    def process_bind_param(self, value: datetime | None, dialect: Any):
        if value is None:
            return None
        if value.tzinfo is None:
            raise ValueError("Se requieren datetimes con zona horaria (UTC)")
        return value.astimezone(UTC).replace(tzinfo=None)

    def process_result_value(self, value: datetime | None, dialect: Any):
        return value.replace(tzinfo=UTC) if value is not None else None


class Base(DeclarativeBase):
    pass


metadata: MetaData = Base.metadata


# --------------------------------------------------------------------------- catálogos
def _catalog(name: str, *extra: Column) -> Table:
    stem = name.removeprefix("tbl_")
    return Table(
        name,
        metadata,
        Column(f"id_{stem}", SmallInteger, primary_key=True, autoincrement=False),
        Column(f"cod_{stem}", String(40), nullable=False),
        Column(f"desc_{stem}", String(200), nullable=False),
        *extra,
        Column("es_activo", Boolean, nullable=False, server_default=true()),
        UniqueConstraint(f"cod_{stem}", name=f"uq_{stem}_cod"),
    )


tbl_tipo_adaptador = _catalog("tbl_tipo_adaptador")
tbl_estado_conexion = _catalog("tbl_estado_conexion")
tbl_calidad_lectura = _catalog("tbl_calidad_lectura")
tbl_indicador_tanque = _catalog("tbl_indicador_tanque")
tbl_modo_operacion = _catalog("tbl_modo_operacion")
tbl_tipo_comando = _catalog("tbl_tipo_comando")
tbl_estado_comando = _catalog("tbl_estado_comando", Column("es_terminal", Boolean, nullable=False))
tbl_motivo_comando = _catalog("tbl_motivo_comando")
tbl_severidad = _catalog("tbl_severidad")
tbl_categoria_evento = _catalog("tbl_categoria_evento")
tbl_tipo_evento = _catalog(
    "tbl_tipo_evento",
    Column(
        "id_categoria_evento",
        SmallInteger,
        ForeignKey("tbl_categoria_evento.id_categoria_evento", name="fk_tipo_evento_categoria"),
        nullable=False,
    ),
    Column(
        "id_severidad_defecto",
        SmallInteger,
        ForeignKey("tbl_severidad.id_severidad", name="fk_tipo_evento_severidad"),
        nullable=False,
    ),
)
tbl_rol = _catalog("tbl_rol", Column("num_nivel", SmallInteger, nullable=False))
tbl_estado_configuracion = _catalog("tbl_estado_configuracion")
tbl_origen_comando = _catalog("tbl_origen_comando")
tbl_unidad_medida = _catalog(
    "tbl_unidad_medida", Column("desc_simbolo", String(10), nullable=False)
)
tbl_modo_gpio = _catalog("tbl_modo_gpio")
tbl_origen_fecha_medicion = _catalog("tbl_origen_fecha_medicion")
# la unidad de cada tipo de sensor es una FK al catálogo de unidades (antes: texto libre `desc_unidad`)
tbl_tipo_sensor = _catalog(
    "tbl_tipo_sensor",
    Column(
        "id_unidad_medida",
        SmallInteger,
        ForeignKey("tbl_unidad_medida.id_unidad_medida", name="fk_tipo_sensor_unidad_medida"),
        nullable=False,
    ),
)
tbl_tipo_actuador = _catalog("tbl_tipo_actuador")
tbl_tipo_mensaje = _catalog("tbl_tipo_mensaje")
tbl_estado_mensaje = _catalog("tbl_estado_mensaje")
tbl_tipo_error_calidad = _catalog("tbl_tipo_error_calidad")
tbl_tipo_accion_auditoria = _catalog("tbl_tipo_accion_auditoria")
tbl_tipo_mantenimiento = _catalog("tbl_tipo_mantenimiento")
# «Mi planta» (migración 11): catálogos de grupo, dificultad, fuente de datos, licencia de imagen y estado de identificación
tbl_grupo_planta = _catalog("tbl_grupo_planta")
tbl_nivel_dificultad = _catalog("tbl_nivel_dificultad")
tbl_fuente_datos_botanicos = _catalog("tbl_fuente_datos_botanicos")
tbl_licencia_imagen = _catalog("tbl_licencia_imagen")
tbl_estado_identificacion = _catalog("tbl_estado_identificacion")

CATALOG_TABLES: dict[str, Table] = {
    t.name: t for t in metadata.tables.values() if t.name.startswith("tbl_")
}


def _fk(col: str, target: str, name: str, *, nullable: bool = False, ondelete: str | None = None):
    return Column(
        col, SmallInteger, ForeignKey(target, name=name, ondelete=ondelete), nullable=nullable
    )


# --------------------------------------------------------------------------- dispositivos
tbl_dispositivo = Table(
    "tbl_dispositivo",
    metadata,
    Column("id_dispositivo", Integer, primary_key=True, autoincrement=True),
    Column("cod_dispositivo", String(64), nullable=False),
    Column("desc_nombre", String(120), nullable=False),
    Column("desc_dispositivo", Text, nullable=True),
    _fk(
        "id_tipo_adaptador",
        "tbl_tipo_adaptador.id_tipo_adaptador",
        "fk_dispositivo_tipo_adaptador",
    ),
    Column("es_simulado", Boolean, nullable=False),
    Column("fecha_creacion", UTCDateTime, nullable=False),
    Column("fecha_actualizacion", UTCDateTime, nullable=False),
    UniqueConstraint("cod_dispositivo", name="uq_dispositivo_cod"),
    # permite la FK compuesta que mantiene la marca real/simulado coherente en todos los hechos
    UniqueConstraint("id_dispositivo", "es_simulado", name="uq_dispositivo_simulado"),
)


def _fk_dispositivo(table: str) -> list[Any]:
    """FK simple + FK compuesta (id_dispositivo, es_simulado) hacia `tbl_dispositivo`."""
    return [
        ForeignKeyConstraint(
            ["id_dispositivo", "es_simulado"],
            ["tbl_dispositivo.id_dispositivo", "tbl_dispositivo.es_simulado"],
            name=f"fk_{table}_dispositivo_simulado",
            ondelete="CASCADE",
        )
    ]


tbl_sesion_arranque = Table(
    "tbl_sesion_arranque",
    metadata,
    Column("id_sesion_arranque", Integer, primary_key=True, autoincrement=True),
    Column(
        "id_dispositivo",
        Integer,
        ForeignKey(
            "tbl_dispositivo.id_dispositivo", name="fk_sesion_dispositivo", ondelete="CASCADE"
        ),
        nullable=False,
    ),
    Column("cod_sesion_arranque", String(64), nullable=False),
    Column("num_orden", Integer, nullable=False),
    Column("es_sintetica", Boolean, nullable=False),
    Column("fecha_primer_mensaje", UTCDateTime, nullable=False),
    Column("fecha_ultimo_mensaje", UTCDateTime, nullable=False),
    UniqueConstraint("id_dispositivo", "cod_sesion_arranque", name="uq_sesion_dispositivo_cod"),
    UniqueConstraint("id_dispositivo", "num_orden", name="uq_sesion_dispositivo_orden"),
    CheckConstraint("num_orden >= 1", name="chk_sesion_orden"),
)


# --------------------------------------------------------------------------- crudo
tbl_mensaje_crudo = Table(
    "tbl_mensaje_crudo",
    metadata,
    Column("id_mensaje_crudo", Integer, primary_key=True, autoincrement=True),
    Column("id_dispositivo", Integer, nullable=True),
    Column("cod_dispositivo_declarado", String(120), nullable=False),
    _fk("id_tipo_mensaje", "tbl_tipo_mensaje.id_tipo_mensaje", "fk_mensaje_crudo_tipo_mensaje"),
    _fk(
        "id_tipo_adaptador",
        "tbl_tipo_adaptador.id_tipo_adaptador",
        "fk_mensaje_crudo_tipo_adaptador",
    ),
    _fk(
        "id_estado_mensaje",
        "tbl_estado_mensaje.id_estado_mensaje",
        "fk_mensaje_crudo_estado_mensaje",
    ),
    Column("es_simulado", Boolean, nullable=False),
    Column("cod_sesion_arranque", String(64), nullable=True),
    Column("num_secuencia", Integer, nullable=True),
    Column("payload", JSON, nullable=False),
    Column("fecha_recepcion", UTCDateTime, nullable=False),
    Column("fecha_procesamiento", UTCDateTime, nullable=False),
    ForeignKeyConstraint(
        ["id_dispositivo", "es_simulado"],
        ["tbl_dispositivo.id_dispositivo", "tbl_dispositivo.es_simulado"],
        name="fk_mensaje_crudo_dispositivo_simulado",
        ondelete="CASCADE",
    ),
    Index("idx_mensaje_crudo_dispositivo_fecha", "id_dispositivo", "fecha_recepcion"),
    Index("idx_mensaje_crudo_fecha", "fecha_recepcion"),
)


# --------------------------------------------------------------------------- mediciones
_MEDIDAS: list[tuple[str, type, float | None, float | None]] = [
    ("humedad_suelo", Float, 0, 100),
    ("adc_suelo", Integer, 0, 4095),
    ("adc_suelo_crudo", Integer, 0, 4095),
    ("distancia_tanque_cm", Float, 2, 400),
    ("iluminacion_pct", Float, 0, 100),
    ("adc_luz", Integer, 0, 4095),
    ("adc_luz_crudo", Integer, 0, 4095),
    ("temperatura_ambiente", Float, -40, 125),
    ("humedad_ambiente", Float, 0, 100),
]
_CALIDAD_SENSORES = ["suelo", "distancia", "luz", "temperatura", "humedad_aire"]
# sensor → medición que valida su calidad
_SENSOR_MEDIDA = {
    "suelo": "humedad_suelo",
    "distancia": "distancia_tanque_cm",
    "luz": "iluminacion_pct",
    "temperatura": "temperatura_ambiente",
    "humedad_aire": "humedad_ambiente",
}
MEDICION_COLUMNS = [m[0] for m in _MEDIDAS]


def _medicion_columns(table: str) -> list[Any]:
    """Columnas de medición compartidas por `tbl_telemetria` y `tbl_estado_actual`."""
    n = table.removeprefix("tbl_")
    cols: list[Any] = []
    for name, typ, lo, hi in _MEDIDAS:
        cols.append(Column(name, typ, nullable=True))
        cols.append(
            CheckConstraint(
                f"{name} IS NULL OR {name} BETWEEN {lo} AND {hi}", name=f"chk_{n}_{name}_rango"
            )
        )
    for name in (
        "es_bomba_activa",
        "es_iluminacion_activa",
        "es_buzzer_activo",
        "es_bloqueo_tiempo",
    ):
        cols.append(Column(name, Boolean, nullable=(n == "estado_actual")))
    cols.append(Column("es_emergencia", Boolean, nullable=True))
    cols.append(
        _fk(
            "id_indicador_tanque",
            "tbl_indicador_tanque.id_indicador_tanque",
            f"fk_{n}_indicador_tanque",
            nullable=True,
        )
    )
    cols.append(
        _fk(
            "id_modo_bomba",
            "tbl_modo_operacion.id_modo_operacion",
            f"fk_{n}_modo_bomba",
            nullable=True,
        )
    )
    cols.append(
        _fk(
            "id_modo_iluminacion",
            "tbl_modo_operacion.id_modo_operacion",
            f"fk_{n}_modo_iluminacion",
            nullable=True,
        )
    )
    cols.append(Column("num_version_configuracion", Integer, nullable=True))
    cols.append(
        CheckConstraint(
            "num_version_configuracion IS NULL OR num_version_configuracion >= 0",
            name=f"chk_{n}_version_configuracion",
        )
    )
    for sensor in _CALIDAD_SENSORES:
        cols.append(
            _fk(
                f"id_calidad_{sensor}",
                "tbl_calidad_lectura.id_calidad_lectura",
                f"fk_{n}_calidad_{sensor}",
                nullable=(n == "estado_actual"),
            )
        )
        medida = _SENSOR_MEDIDA[sensor]
        # una medición presente implica calidad OK; calidad ≠ OK implica medición ausente
        cols.append(
            CheckConstraint(
                f"{medida} IS NULL OR id_calidad_{sensor} = {QUALITY_OK_ID}",
                name=f"chk_{n}_calidad_{sensor}",
            )
        )
    return cols


tbl_telemetria = Table(
    "tbl_telemetria",
    metadata,
    Column("id_telemetria", Integer, primary_key=True, autoincrement=True),
    Column("id_dispositivo", Integer, nullable=False),
    Column(
        "id_sesion_arranque",
        Integer,
        ForeignKey("tbl_sesion_arranque.id_sesion_arranque", name="fk_telemetria_sesion_arranque"),
        nullable=False,
    ),
    Column("num_secuencia", Integer, nullable=False),
    Column(
        "id_mensaje_crudo",
        Integer,
        ForeignKey(
            "tbl_mensaje_crudo.id_mensaje_crudo",
            name="fk_telemetria_mensaje_crudo",
            ondelete="SET NULL",
        ),
        nullable=True,
    ),
    _fk(
        "id_tipo_adaptador", "tbl_tipo_adaptador.id_tipo_adaptador", "fk_telemetria_tipo_adaptador"
    ),
    Column("es_simulado", Boolean, nullable=False),
    # fecha_medicion: SÓLO si el dispositivo informó una hora UTC verosímil (si no, NULL).
    # fecha_referencia: medición si existe; si no, recepción (para ordenar/graficar/retener).
    Column("fecha_medicion", UTCDateTime, nullable=True),
    Column("fecha_recepcion", UTCDateTime, nullable=False),
    Column("fecha_procesamiento", UTCDateTime, nullable=False),
    Column("fecha_referencia", UTCDateTime, nullable=False),
    _fk(
        "id_origen_fecha_medicion",
        "tbl_origen_fecha_medicion.id_origen_fecha_medicion",
        "fk_telemetria_origen_fecha_medicion",
    ),
    *_medicion_columns("tbl_telemetria"),
    Column("num_version_esquema", Integer, nullable=False, server_default="1"),
    *_fk_dispositivo("telemetria"),
    UniqueConstraint(
        "id_dispositivo", "id_sesion_arranque", "num_secuencia", name="uq_telemetria_dedup"
    ),
    CheckConstraint("num_secuencia >= 0", name="chk_telemetria_secuencia"),
    # la hora de recepción jamás se hace pasar por hora de medición
    CheckConstraint(
        "(id_origen_fecha_medicion = 1 AND fecha_medicion IS NOT NULL "
        "AND fecha_referencia = fecha_medicion) OR "
        "(id_origen_fecha_medicion <> 1 AND fecha_medicion IS NULL "
        "AND fecha_referencia = fecha_recepcion)",
        name="chk_telemetria_origen_fecha",
    ),
    Index("idx_telemetria_dispositivo_fecha", "id_dispositivo", "fecha_referencia"),
    Index("idx_telemetria_fecha", "fecha_referencia"),
)

tbl_estado_actual = Table(
    "tbl_estado_actual",
    metadata,
    Column(
        "id_dispositivo",
        Integer,
        ForeignKey(
            "tbl_dispositivo.id_dispositivo",
            name="fk_estado_actual_dispositivo",
            ondelete="CASCADE",
        ),
        primary_key=True,
    ),
    Column(
        "id_sesion_arranque",
        Integer,
        ForeignKey(
            "tbl_sesion_arranque.id_sesion_arranque", name="fk_estado_actual_sesion_arranque"
        ),
        nullable=True,
    ),
    Column("num_orden_sesion", Integer, nullable=True),
    Column("num_secuencia", Integer, nullable=True),
    Column("fecha_medicion", UTCDateTime, nullable=True),
    Column("fecha_recepcion", UTCDateTime, nullable=True),
    Column("fecha_procesamiento", UTCDateTime, nullable=True),
    Column("fecha_referencia", UTCDateTime, nullable=True),
    _fk(
        "id_origen_fecha_medicion",
        "tbl_origen_fecha_medicion.id_origen_fecha_medicion",
        "fk_estado_actual_origen_fecha_medicion",
        nullable=True,
    ),
    *_medicion_columns("tbl_estado_actual"),
    Column("fecha_ultimo_mensaje", UTCDateTime, nullable=True),
    _fk(
        "id_estado_conexion",
        "tbl_estado_conexion.id_estado_conexion",
        "fk_estado_actual_estado_conexion",
    ),
    Column("desc_motivo_conexion", String(200), nullable=True),
    Column("fecha_actualizacion", UTCDateTime, nullable=False),
    CheckConstraint(
        "id_origen_fecha_medicion IS NULL OR "
        "((id_origen_fecha_medicion = 1) = (fecha_medicion IS NOT NULL))",
        name="chk_estado_actual_origen_fecha",
    ),
)


# --------------------------------------------------------------------------- configuración
tbl_configuracion_version = Table(
    "tbl_configuracion_version",
    metadata,
    Column("id_configuracion_version", Integer, primary_key=True, autoincrement=True),
    Column(
        "id_dispositivo",
        Integer,
        ForeignKey(
            "tbl_dispositivo.id_dispositivo",
            name="fk_config_version_dispositivo",
            ondelete="CASCADE",
        ),
        nullable=False,
    ),
    Column("num_version", Integer, nullable=False),
    Column("umbral_humedad_suelo_pct", Float, nullable=False),
    Column("umbral_iluminacion_pct", Float, nullable=False),
    Column("duracion_manual_s", Integer, nullable=False),
    Column("intervalo_telemetria_s", Integer, nullable=False),
    Column("desc_actor", String(120), nullable=False),
    _fk("id_origen_comando", "tbl_origen_comando.id_origen_comando", "fk_config_version_origen"),
    Column("fecha_creacion", UTCDateTime, nullable=False),
    UniqueConstraint("id_dispositivo", "num_version", name="uq_configuracion_version"),
    CheckConstraint("num_version >= 0", name="chk_config_version_num"),
    CheckConstraint("umbral_humedad_suelo_pct BETWEEN 0 AND 100", name="chk_config_umbral_suelo"),
    CheckConstraint("umbral_iluminacion_pct BETWEEN 0 AND 100", name="chk_config_umbral_luz"),
    CheckConstraint("duracion_manual_s BETWEEN 1 AND 30", name="chk_config_duracion_manual"),
    CheckConstraint("intervalo_telemetria_s BETWEEN 2 AND 300", name="chk_config_intervalo"),
)

tbl_configuracion_dispositivo = Table(
    "tbl_configuracion_dispositivo",
    metadata,
    Column(
        "id_dispositivo",
        Integer,
        ForeignKey(
            "tbl_dispositivo.id_dispositivo",
            name="fk_config_dispositivo_dispositivo",
            ondelete="CASCADE",
        ),
        primary_key=True,
    ),
    Column("num_version_deseada", Integer, nullable=False),
    Column("num_version_aplicada", Integer, nullable=True),
    _fk(
        "id_estado_configuracion",
        "tbl_estado_configuracion.id_estado_configuracion",
        "fk_config_dispositivo_estado",
    ),
    Column("desc_motivo_rechazo", String(200), nullable=True),
    Column("fecha_aplicacion", UTCDateTime, nullable=True),
    Column("fecha_actualizacion", UTCDateTime, nullable=False),
    ForeignKeyConstraint(
        ["id_dispositivo", "num_version_deseada"],
        ["tbl_configuracion_version.id_dispositivo", "tbl_configuracion_version.num_version"],
        name="fk_config_dispositivo_version_deseada",
    ),
    ForeignKeyConstraint(
        ["id_dispositivo", "num_version_aplicada"],
        ["tbl_configuracion_version.id_dispositivo", "tbl_configuracion_version.num_version"],
        name="fk_config_dispositivo_version_aplicada",
    ),
)


# --------------------------------------------------------------------------- comandos
tbl_comando = Table(
    "tbl_comando",
    metadata,
    Column("id_comando", String(36), primary_key=True),
    Column("id_dispositivo", Integer, nullable=False),
    _fk("id_tipo_comando", "tbl_tipo_comando.id_tipo_comando", "fk_comando_tipo_comando"),
    Column("es_activar", Boolean, nullable=True),
    _fk(
        "id_modo_operacion",
        "tbl_modo_operacion.id_modo_operacion",
        "fk_comando_modo_operacion",
        nullable=True,
    ),
    Column("duracion_s", Integer, nullable=True),
    _fk("id_estado_comando", "tbl_estado_comando.id_estado_comando", "fk_comando_estado_comando"),
    _fk(
        "id_motivo_comando",
        "tbl_motivo_comando.id_motivo_comando",
        "fk_comando_motivo_comando",
        nullable=True,
    ),
    _fk("id_origen_comando", "tbl_origen_comando.id_origen_comando", "fk_comando_origen_comando"),
    Column("desc_solicitante", String(120), nullable=False),
    Column("es_simulado", Boolean, nullable=False),
    Column("fecha_creacion", UTCDateTime, nullable=False),
    Column("fecha_reclamo", UTCDateTime, nullable=True),
    Column("fecha_envio", UTCDateTime, nullable=True),
    Column("fecha_expiracion", UTCDateTime, nullable=False),
    Column("fecha_resolucion", UTCDateTime, nullable=True),
    *_fk_dispositivo("comando"),
    CheckConstraint(
        "(id_tipo_comando IN (1, 2) AND es_activar IS NOT NULL AND id_modo_operacion IS NULL)"
        " OR (id_tipo_comando IN (3, 4) AND es_activar IS NULL AND id_modo_operacion IS NOT NULL)",
        name="chk_comando_valor",
    ),
    CheckConstraint(
        "duracion_s IS NULL OR (id_tipo_comando = 1 AND es_activar = 1 AND duracion_s BETWEEN 1 AND 30)",
        name="chk_comando_duracion",
    ),
    Index("idx_comando_dispositivo_fecha", "id_dispositivo", "fecha_creacion"),
    Index("idx_comando_estado_expiracion", "id_estado_comando", "fecha_expiracion"),
)

tbl_confirmacion_comando = Table(
    "tbl_confirmacion_comando",
    metadata,
    Column("id_confirmacion", Integer, primary_key=True, autoincrement=True),
    Column(
        "id_comando",
        String(36),
        ForeignKey("tbl_comando.id_comando", name="fk_confirmacion_comando", ondelete="CASCADE"),
        nullable=False,
    ),
    _fk(
        "id_estado_comando",
        "tbl_estado_comando.id_estado_comando",
        "fk_confirmacion_estado_comando",
    ),
    _fk(
        "id_motivo_comando",
        "tbl_motivo_comando.id_motivo_comando",
        "fk_confirmacion_motivo_comando",
        nullable=True,
    ),
    Column("desc_motivo_dispositivo", String(200), nullable=True),
    Column("es_bomba_activa", Boolean, nullable=True),
    Column("es_iluminacion_activa", Boolean, nullable=True),
    Column("fecha_confirmacion", UTCDateTime, nullable=False),
    Column("fecha_recepcion", UTCDateTime, nullable=False),
    Column("fecha_procesamiento", UTCDateTime, nullable=False),
    UniqueConstraint(
        "id_comando", "id_estado_comando", "fecha_confirmacion", name="uq_confirmacion_dedup"
    ),
    Index("idx_confirmacion_comando", "id_comando"),
)


# --------------------------------------------------------------------------- eventos
def _evento_base(table: str, pk: str) -> list[Any]:
    return [
        Column(pk, Integer, primary_key=True, autoincrement=True),
        Column("id_dispositivo", Integer, nullable=False),
        _fk("id_tipo_evento", "tbl_tipo_evento.id_tipo_evento", f"fk_{table}_tipo_evento"),
        _fk(
            "id_tipo_adaptador",
            "tbl_tipo_adaptador.id_tipo_adaptador",
            f"fk_{table}_tipo_adaptador",
        ),
        Column("es_simulado", Boolean, nullable=False),
        Column("cod_dedup", String(300), nullable=False),
        Column("desc_mensaje", Text, nullable=False),
        Column("detalle", JSON, nullable=False),
        Column("fecha_evento", UTCDateTime, nullable=False),
        Column("fecha_recepcion", UTCDateTime, nullable=False),
        Column("fecha_procesamiento", UTCDateTime, nullable=False),
        *_fk_dispositivo(table),
        UniqueConstraint("id_dispositivo", "cod_dedup", name=f"uq_{table}_dedup"),
        Index(f"idx_{table}_dispositivo_fecha", "id_dispositivo", "fecha_evento"),
    ]


tbl_evento_actuador = Table(
    "tbl_evento_actuador",
    metadata,
    *_evento_base("evento_actuador", "id_evento_actuador"),
    _fk(
        "id_tipo_actuador", "tbl_tipo_actuador.id_tipo_actuador", "fk_evento_actuador_tipo_actuador"
    ),
    Column("es_activo", Boolean, nullable=True),
    _fk(
        "id_modo_operacion",
        "tbl_modo_operacion.id_modo_operacion",
        "fk_evento_actuador_modo_operacion",
        nullable=True,
    ),
    Column("duracion_s", Integer, nullable=True),
    Column("es_duracion_estimada", Boolean, nullable=False, server_default="0"),
    Column(
        "id_comando",
        String(36),
        ForeignKey(
            "tbl_comando.id_comando", name="fk_evento_actuador_comando", ondelete="SET NULL"
        ),
        nullable=True,
    ),
    CheckConstraint("duracion_s IS NULL OR duracion_s >= 0", name="chk_evento_actuador_duracion"),
)

tbl_alerta = Table(
    "tbl_alerta",
    metadata,
    *_evento_base("alerta", "id_alerta"),
    _fk("id_severidad", "tbl_severidad.id_severidad", "fk_alerta_severidad"),
    Column("fecha_resolucion", UTCDateTime, nullable=True),
    Column(
        "id_comando",
        String(36),
        ForeignKey("tbl_comando.id_comando", name="fk_alerta_comando", ondelete="SET NULL"),
        nullable=True,
    ),
    Index("idx_alerta_abierta", "id_dispositivo", "id_tipo_evento", "fecha_resolucion"),
)

tbl_evento_sistema = Table(
    "tbl_evento_sistema",
    metadata,
    *_evento_base("evento_sistema", "id_evento_sistema"),
    _fk("id_severidad", "tbl_severidad.id_severidad", "fk_evento_sistema_severidad"),
)


# --------------------------------------------------------------------------- calidad
tbl_error_calidad = Table(
    "tbl_error_calidad",
    metadata,
    Column("id_error_calidad", Integer, primary_key=True, autoincrement=True),
    Column("id_dispositivo", Integer, nullable=True),
    Column(
        "id_mensaje_crudo",
        Integer,
        ForeignKey(
            "tbl_mensaje_crudo.id_mensaje_crudo",
            name="fk_error_calidad_mensaje_crudo",
            ondelete="SET NULL",
        ),
        nullable=True,
    ),
    _fk(
        "id_tipo_error_calidad",
        "tbl_tipo_error_calidad.id_tipo_error_calidad",
        "fk_error_calidad_tipo",
    ),
    _fk(
        "id_tipo_sensor",
        "tbl_tipo_sensor.id_tipo_sensor",
        "fk_error_calidad_tipo_sensor",
        nullable=True,
    ),
    Column("desc_detalle", Text, nullable=False),
    Column("valor_original", Float, nullable=True),
    Column("cod_dedup", String(300), nullable=False),
    Column("es_simulado", Boolean, nullable=False),
    Column("fecha_deteccion", UTCDateTime, nullable=False),
    ForeignKeyConstraint(
        ["id_dispositivo", "es_simulado"],
        ["tbl_dispositivo.id_dispositivo", "tbl_dispositivo.es_simulado"],
        name="fk_error_calidad_dispositivo_simulado",
        ondelete="CASCADE",
    ),
    UniqueConstraint("id_dispositivo", "cod_dedup", name="uq_error_calidad_dedup"),
    Index("idx_error_calidad_dispositivo_fecha", "id_dispositivo", "fecha_deteccion"),
)


# --------------------------------------------------------------------------- inventario físico
# Instancias de sensores y actuadores de cada dispositivo. NO duplican los catálogos: el *tipo* sigue
# en `tbl_tipo_sensor` / `tbl_tipo_actuador` y la unidad en `tbl_unidad_medida`. Los GPIO no se
# siembran (se desconoce el cableado real): se declaran explícitamente en `tbl_asignacion_gpio`.
tbl_sensor = Table(
    "tbl_sensor",
    metadata,
    Column("id_sensor", Integer, primary_key=True, autoincrement=True),
    Column(
        "id_dispositivo",
        Integer,
        ForeignKey(
            "tbl_dispositivo.id_dispositivo", name="fk_sensor_dispositivo", ondelete="CASCADE"
        ),
        nullable=False,
    ),
    _fk("id_tipo_sensor", "tbl_tipo_sensor.id_tipo_sensor", "fk_sensor_tipo_sensor"),
    Column("cod_sensor", String(40), nullable=False),
    Column("desc_modelo", String(120), nullable=True),
    Column("es_activo", Boolean, nullable=False, server_default=true()),
    Column("fecha_creacion", UTCDateTime, nullable=False),
    UniqueConstraint("id_dispositivo", "cod_sensor", name="uq_sensor_dispositivo_cod"),
    UniqueConstraint("id_sensor", "id_dispositivo", name="uq_sensor_dispositivo"),
)

tbl_actuador = Table(
    "tbl_actuador",
    metadata,
    Column("id_actuador", Integer, primary_key=True, autoincrement=True),
    Column(
        "id_dispositivo",
        Integer,
        ForeignKey(
            "tbl_dispositivo.id_dispositivo", name="fk_actuador_dispositivo", ondelete="CASCADE"
        ),
        nullable=False,
    ),
    _fk("id_tipo_actuador", "tbl_tipo_actuador.id_tipo_actuador", "fk_actuador_tipo_actuador"),
    Column("cod_actuador", String(40), nullable=False),
    Column("desc_modelo", String(120), nullable=True),
    Column("es_activo", Boolean, nullable=False, server_default=true()),
    Column("fecha_creacion", UTCDateTime, nullable=False),
    UniqueConstraint("id_dispositivo", "cod_actuador", name="uq_actuador_dispositivo_cod"),
    UniqueConstraint("id_actuador", "id_dispositivo", name="uq_actuador_dispositivo"),
)

tbl_asignacion_gpio = Table(
    "tbl_asignacion_gpio",
    metadata,
    Column("id_asignacion_gpio", Integer, primary_key=True, autoincrement=True),
    Column(
        "id_dispositivo",
        Integer,
        ForeignKey(
            "tbl_dispositivo.id_dispositivo", name="fk_gpio_dispositivo", ondelete="CASCADE"
        ),
        nullable=False,
    ),
    Column("num_gpio", SmallInteger, nullable=False),
    _fk("id_modo_gpio", "tbl_modo_gpio.id_modo_gpio", "fk_gpio_modo_gpio"),
    Column("id_sensor", Integer, nullable=True),
    Column("id_actuador", Integer, nullable=True),
    Column("desc_funcion", String(60), nullable=True),  # p. ej. TRIG / ECHO / DATA
    Column("fecha_creacion", UTCDateTime, nullable=False),
    # el sensor/actuador asignado debe pertenecer al MISMO dispositivo
    ForeignKeyConstraint(
        ["id_sensor", "id_dispositivo"],
        ["tbl_sensor.id_sensor", "tbl_sensor.id_dispositivo"],
        name="fk_gpio_sensor_dispositivo",
        ondelete="CASCADE",
    ),
    ForeignKeyConstraint(
        ["id_actuador", "id_dispositivo"],
        ["tbl_actuador.id_actuador", "tbl_actuador.id_dispositivo"],
        name="fk_gpio_actuador_dispositivo",
        ondelete="CASCADE",
    ),
    UniqueConstraint("id_dispositivo", "num_gpio", name="uq_gpio_dispositivo_pin"),
    CheckConstraint("num_gpio BETWEEN 0 AND 48", name="chk_gpio_numero"),
    CheckConstraint(
        "(id_sensor IS NOT NULL) <> (id_actuador IS NOT NULL)", name="chk_gpio_sensor_o_actuador"
    ),
)


# --------------------------------------------------------------------------- auditoría
tbl_auditoria = Table(
    "tbl_auditoria",
    metadata,
    Column("id_auditoria", Integer, primary_key=True, autoincrement=True),
    Column("fecha_evento", UTCDateTime, nullable=False),
    Column("desc_actor", String(120), nullable=False),
    _fk("id_rol", "tbl_rol.id_rol", "fk_auditoria_rol", nullable=True),
    _fk(
        "id_tipo_accion_auditoria",
        "tbl_tipo_accion_auditoria.id_tipo_accion_auditoria",
        "fk_auditoria_tipo_accion",
    ),
    Column(
        "id_dispositivo",
        Integer,
        ForeignKey(
            "tbl_dispositivo.id_dispositivo", name="fk_auditoria_dispositivo", ondelete="SET NULL"
        ),
        nullable=True,
    ),
    Column("cod_objetivo", String(160), nullable=True),
    Column("detalle", JSON, nullable=False),
    Index("idx_auditoria_fecha", "fecha_evento"),
)


# --------------------------------------------------------------------------- mantenimiento
# Registro de lo que una persona hizo en el prototipo. Sólo se puede ANULAR (con motivo), nunca editar ni
# borrar (trigger `trg_mantenimiento_inmutable`). No contiene mediciones: es texto escrito por un usuario.
tbl_mantenimiento = Table(
    "tbl_mantenimiento",
    metadata,
    Column("id_mantenimiento", Integer, primary_key=True, autoincrement=True),
    Column(
        "id_dispositivo",
        Integer,
        ForeignKey(
            "tbl_dispositivo.id_dispositivo",
            name="fk_mantenimiento_dispositivo",
            ondelete="CASCADE",
        ),
        nullable=False,
    ),
    _fk(
        "id_tipo_mantenimiento",
        "tbl_tipo_mantenimiento.id_tipo_mantenimiento",
        "fk_mantenimiento_tipo",
    ),
    Column("cod_componente", String(40), nullable=True),
    Column("desc_detalle", Text, nullable=False),
    Column("fecha_realizado", UTCDateTime, nullable=False),
    Column("fecha_registro", UTCDateTime, nullable=False),
    Column("desc_registrante", String(120), nullable=False),
    Column("es_anulado", Boolean, nullable=False, server_default="0"),
    Column("fecha_anulacion", UTCDateTime, nullable=True),
    Column("desc_anulador", String(120), nullable=True),
    Column("desc_motivo_anulacion", Text, nullable=True),
    CheckConstraint(
        "cod_componente IS NULL OR (cod_componente <> '' AND cod_componente = trim(cod_componente))",
        name="chk_mantenimiento_componente",
    ),
    CheckConstraint(
        "trim(desc_detalle) <> '' AND length(desc_detalle) <= 1000",
        name="chk_mantenimiento_detalle",
    ),
    CheckConstraint("fecha_realizado >= '2020-01-01 00:00:00'", name="chk_mantenimiento_fecha_min"),
    # no se registran trabajos «del futuro» (margen de 5 min por desajustes de reloj)
    CheckConstraint(
        "julianday(fecha_realizado) <= julianday(fecha_registro) + 5.0 / 1440",
        name="chk_mantenimiento_no_futuro",
    ),
    CheckConstraint(
        "(es_anulado = 0 AND fecha_anulacion IS NULL AND desc_anulador IS NULL "
        "AND desc_motivo_anulacion IS NULL) OR "
        "(es_anulado = 1 AND fecha_anulacion IS NOT NULL AND desc_anulador IS NOT NULL "
        "AND desc_motivo_anulacion IS NOT NULL AND trim(desc_motivo_anulacion) <> '')",
        name="chk_mantenimiento_anulacion",
    ),
    Index("idx_mantenimiento_dispositivo_fecha", "id_dispositivo", "fecha_realizado"),
    Index("idx_mantenimiento_registrante_fecha", "desc_registrante", "fecha_registro"),
)


# --------------------------------------------------------------------------- «Mi planta» (migración 11)
# El catálogo botánico (textos, recomendaciones) vive en `app/domain/plants_catalog.json` (versionado en el
# repositorio, sin red). La BD guarda sólo la IDENTIDAD de cada especie (para la asociación histórica con
# integridad referencial), la atribución de su imagen y la procedencia de sus datos.
tbl_especie_planta = Table(
    "tbl_especie_planta",
    metadata,
    Column("id_especie_planta", SmallInteger, primary_key=True, autoincrement=False),
    Column("cod_especie_planta", String(60), nullable=False),
    Column("desc_nombre_cientifico", String(120), nullable=False),
    Column("desc_familia", String(80), nullable=True),
    _fk("id_grupo_planta", "tbl_grupo_planta.id_grupo_planta", "fk_especie_planta_grupo"),
    _fk(
        "id_nivel_dificultad",
        "tbl_nivel_dificultad.id_nivel_dificultad",
        "fk_especie_planta_dificultad",
    ),
    Column("num_gbif_id", Integer, nullable=True),
    Column("desc_estado_gbif", String(20), nullable=True),
    Column("desc_version_catalogo", String(20), nullable=False),
    Column("es_activo", Boolean, nullable=False, server_default=true()),
    UniqueConstraint("cod_especie_planta", name="uq_especie_planta_cod"),
    CheckConstraint(
        "cod_especie_planta <> '' AND cod_especie_planta = trim(cod_especie_planta)",
        name="chk_especie_planta_cod",
    ),
)

tbl_imagen_especie = Table(
    "tbl_imagen_especie",
    metadata,
    Column("id_imagen_especie", Integer, primary_key=True, autoincrement=True),
    _fk("id_especie_planta", "tbl_especie_planta.id_especie_planta", "fk_imagen_especie_especie"),
    Column("desc_archivo", String(120), nullable=False),
    Column("desc_miniatura", String(120), nullable=True),
    Column("num_ancho", SmallInteger, nullable=True),
    Column("num_alto", SmallInteger, nullable=True),
    Column("desc_titulo", String(300), nullable=False),
    Column("desc_autor", String(300), nullable=False),
    _fk(
        "id_licencia_imagen", "tbl_licencia_imagen.id_licencia_imagen", "fk_imagen_especie_licencia"
    ),
    Column("desc_licencia_nombre", String(60), nullable=False),
    Column("desc_licencia_url", String(300), nullable=True),
    Column("desc_pagina_atribucion_url", String(500), nullable=False),
    Column("desc_fuente", String(60), nullable=False),
    Column("fecha_consulta", Date, nullable=False),
    UniqueConstraint("id_especie_planta", name="uq_imagen_especie_especie"),
    CheckConstraint("trim(desc_archivo) <> ''", name="chk_imagen_especie_archivo"),
)

tbl_especie_fuente = Table(
    "tbl_especie_fuente",
    metadata,
    _fk("id_especie_planta", "tbl_especie_planta.id_especie_planta", "fk_especie_fuente_especie"),
    _fk(
        "id_fuente_datos_botanicos",
        "tbl_fuente_datos_botanicos.id_fuente_datos_botanicos",
        "fk_especie_fuente_fuente",
    ),
    Column("desc_url", String(500), nullable=True),
    Column("desc_licencia_texto", String(300), nullable=False),
    Column("fecha_consulta", Date, nullable=False),
    PrimaryKeyConstraint(
        "id_especie_planta", "id_fuente_datos_botanicos", name="pk_especie_fuente"
    ),
)

# Asociación HISTÓRICA planta ↔ dispositivo (sólo inserción): asignar una planta cierra la vigente y abre otra.
# El único cambio permitido es cerrar la vigencia (trigger `trg_planta_dispositivo_inmutable`).
# No contiene mediciones ni modifica parámetros del hardware.
tbl_planta_dispositivo = Table(
    "tbl_planta_dispositivo",
    metadata,
    Column("id_planta_dispositivo", Integer, primary_key=True, autoincrement=True),
    Column(
        "id_dispositivo",
        Integer,
        ForeignKey(
            "tbl_dispositivo.id_dispositivo",
            name="fk_planta_dispositivo_dispositivo",
            ondelete="CASCADE",
        ),
        nullable=False,
    ),
    Column("num_version", Integer, nullable=False),
    _fk(
        "id_especie_planta",
        "tbl_especie_planta.id_especie_planta",
        "fk_planta_dispositivo_especie",
        nullable=True,
    ),
    _fk(
        "id_estado_identificacion",
        "tbl_estado_identificacion.id_estado_identificacion",
        "fk_planta_dispositivo_estado",
    ),
    _fk(
        "id_fuente_datos_botanicos",
        "tbl_fuente_datos_botanicos.id_fuente_datos_botanicos",
        "fk_planta_dispositivo_fuente",
    ),
    Column("desc_nombre_personalizado", String(80), nullable=True),
    Column("desc_notas", Text, nullable=True),
    Column("desc_version_catalogo", String(20), nullable=True),
    Column("fecha_vigencia_desde", UTCDateTime, nullable=False),
    Column("fecha_vigencia_hasta", UTCDateTime, nullable=True),
    Column("desc_asignador", String(120), nullable=False),
    UniqueConstraint("id_dispositivo", "num_version", name="uq_planta_dispositivo_version"),
    CheckConstraint("num_version >= 1", name="chk_planta_dispositivo_version"),
    CheckConstraint(
        "id_especie_planta IS NOT NULL OR (desc_nombre_personalizado IS NOT NULL "
        "AND trim(desc_nombre_personalizado) <> '')",
        name="chk_planta_dispositivo_identidad",
    ),
    CheckConstraint(
        "desc_nombre_personalizado IS NULL OR "
        "(trim(desc_nombre_personalizado) <> '' AND length(desc_nombre_personalizado) <= 80)",
        name="chk_planta_dispositivo_nombre",
    ),
    CheckConstraint(
        "desc_notas IS NULL OR length(desc_notas) <= 500", name="chk_planta_dispositivo_notas"
    ),
    CheckConstraint(
        "fecha_vigencia_hasta IS NULL OR fecha_vigencia_hasta >= fecha_vigencia_desde",
        name="chk_planta_dispositivo_vigencia",
    ),
    Index(
        "idx_planta_dispositivo_vigente",
        "id_dispositivo",
        unique=True,
        sqlite_where=text("fecha_vigencia_hasta IS NULL"),
    ),
    Index("idx_planta_dispositivo_desde", "id_dispositivo", "fecha_vigencia_desde"),
)


# --------------------------------------------------------------------------- infraestructura
tbl_cola_sincronizacion = Table(
    "tbl_cola_sincronizacion",
    metadata,
    Column("id_cola", Integer, primary_key=True, autoincrement=True),
    Column("cod_tipo", String(30), nullable=False),
    Column("cod_clave_dedup", String(300), nullable=False),
    Column("payload", JSON, nullable=False),
    Column("fecha_creacion", UTCDateTime, nullable=False),
    Column("num_intentos", Integer, nullable=False, server_default="0"),
    Column("fecha_proximo_intento", UTCDateTime, nullable=False),
    Column("desc_ultimo_error", Text, nullable=True),
    Column("cod_estado", String(10), nullable=False, server_default="pendiente"),
    UniqueConstraint("cod_clave_dedup", name="uq_cola_sincronizacion_dedup"),
    CheckConstraint(
        "cod_tipo IN ('telemetry', 'event', 'quality', 'command_result')",
        name="chk_cola_sincronizacion_tipo",
    ),
    CheckConstraint("cod_estado IN ('pendiente', 'muerto')", name="chk_cola_sincronizacion_estado"),
    Index("idx_cola_sincronizacion_pendiente", "cod_estado", "fecha_proximo_intento"),
)
