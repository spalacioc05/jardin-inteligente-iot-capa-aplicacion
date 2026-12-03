"""Repositorio de persistencia (SQLite, modelo de datos v2). Todas las consultas son parametrizadas.

Es la frontera de traducción entre el dominio (nombres del contrato de dispositivo: `device_id`,
`recorded_at`, códigos como texto) y el modelo relacional normalizado (`id_*`, `cod_*`, `fecha_*`).
Las escrituras van a tablas; las lecturas con códigos resueltos van a vistas.
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    Float,
    Integer,
    String,
    and_,
    cast,
    column,
    delete,
    func,
    insert,
    literal,
    or_,
    select,
    table,
    tuple_,
    update,
)
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.exc import IntegrityError

from app.domain.catalog import (
    CATALOG_IDS,
    EVENT_CATEGORY,
    RECOVERY_RESOLVES,
    EventCategory,
    MessageState,
    MessageType,
    actuator_fields,
    cid,
)
from app.domain.models import (
    REASON_TEXT,
    AdapterKind,
    Command,
    CommandAck,
    CommandKind,
    CommandState,
    ConfigState,
    ConfigValues,
    Connection,
    DeviceInfo,
    Event,
    EventType,
    Quality,
    QualityError,
    Reason,
    Severity,
    Telemetry,
    ensure_utc,
    utcnow,
)
from app.infrastructure.persistence import tables as T
from app.infrastructure.persistence.db import Database

TELEMETRY_VARIABLES: dict[str, Any] = {
    "humedad_suelo": T.tbl_telemetria.c.humedad_suelo,
    "distancia_tanque_cm": T.tbl_telemetria.c.distancia_tanque_cm,
    "temperatura_ambiente": T.tbl_telemetria.c.temperatura_ambiente,
    "humedad_ambiente": T.tbl_telemetria.c.humedad_ambiente,
    "iluminacion_pct": T.tbl_telemetria.c.iluminacion_pct,
}

SENSORS = ("suelo", "distancia", "luz", "temperatura", "humedad_aire")
_BOOL_FIELDS = {  # campo del dominio → columna
    "bomba": "es_bomba_activa",
    "iluminacion": "es_iluminacion_activa",
    "buzzer": "es_buzzer_activo",
    "bloqueo_tiempo": "es_bloqueo_tiempo",
    "emergencia": "es_emergencia",
}
_STATE_RESOLVED = {
    CommandState.CONFIRMADO,
    CommandState.RECHAZADO,
    CommandState.EXPIRADO,
    CommandState.FALLIDO,
}


# ----- vistas (lectura): definiciones ligeras de columnas
def _medicion_view_cols() -> list:
    return [
        column("humedad_suelo", Float), column("adc_suelo", Integer), column("adc_suelo_crudo", Integer),
        column("distancia_tanque_cm", Float), column("iluminacion_pct", Float), column("adc_luz", Integer),
        column("adc_luz_crudo", Integer), column("temperatura_ambiente", Float),
        column("humedad_ambiente", Float), column("es_bomba_activa", Boolean),
        column("es_iluminacion_activa", Boolean), column("es_buzzer_activo", Boolean),
        column("es_emergencia", Boolean), column("es_bloqueo_tiempo", Boolean),
        column("num_version_configuracion", Integer), column("cod_indicador_tanque", String),
        column("cod_modo_bomba", String), column("cod_modo_iluminacion", String),
        column("cod_calidad_suelo", String), column("cod_calidad_distancia", String),
        column("cod_calidad_luz", String), column("cod_calidad_temperatura", String),
        column("cod_calidad_humedad_aire", String),
    ]  # fmt: skip


view_telemetria = table(
    "view_telemetria_detalle",
    column("id_telemetria", Integer), column("id_dispositivo", Integer),
    column("cod_dispositivo", String), column("cod_tipo_adaptador", String),
    column("es_simulado", Boolean), column("cod_sesion_arranque", String),
    column("num_secuencia", Integer),
    column("fecha_medicion", T.UTCDateTime), column("fecha_recepcion", T.UTCDateTime),
    column("fecha_procesamiento", T.UTCDateTime), column("fecha_referencia", T.UTCDateTime),
    column("cod_origen_fecha_medicion", String), column("num_version_esquema", Integer),
    *_medicion_view_cols(),
)  # fmt: skip
view_estado = table(
    "view_estado_dispositivo",
    column("id_dispositivo", Integer), column("cod_dispositivo", String),
    column("cod_tipo_adaptador", String), column("es_simulado", Boolean),
    column("cod_estado_conexion", String), column("desc_motivo_conexion", String),
    column("fecha_ultimo_mensaje", T.UTCDateTime), column("fecha_medicion", T.UTCDateTime),
    column("fecha_recepcion", T.UTCDateTime), column("fecha_procesamiento", T.UTCDateTime),
    column("fecha_referencia", T.UTCDateTime), column("cod_origen_fecha_medicion", String),
    column("cod_sesion_arranque", String), column("num_orden_sesion", Integer),
    column("num_secuencia", Integer),
    *_medicion_view_cols(),
)  # fmt: skip
view_inventario = table(
    "view_inventario_dispositivo",
    column("id_dispositivo", Integer), column("cod_dispositivo", String),
    column("cod_clase", String), column("cod_componente", String), column("cod_tipo", String),
    column("cod_unidad_medida", String), column("desc_simbolo", String),
    column("desc_modelo", String), column("es_activo", Boolean), column("num_gpio", Integer),
    column("cod_modo_gpio", String), column("desc_funcion", String),
)  # fmt: skip
view_evento = table(
    "view_evento_unificado",
    column("id_evento", String), column("cod_categoria_evento", String),
    column("id_dispositivo", Integer), column("cod_dispositivo", String),
    column("cod_tipo_evento", String), column("cod_severidad", String),
    column("desc_mensaje", String), column("detalle", JSON),
    column("fecha_evento", T.UTCDateTime), column("fecha_recepcion", T.UTCDateTime),
    column("fecha_procesamiento", T.UTCDateTime), column("es_simulado", Boolean),
    column("cod_tipo_adaptador", String), column("cod_dedup", String),
    column("fecha_resolucion", T.UTCDateTime), column("duracion_s", Integer),
)  # fmt: skip
view_comando = table(
    "view_comando_detalle",
    column("id_comando", String), column("cod_dispositivo", String),
    column("cod_tipo_comando", String), column("cod_valor_solicitado", String),
    column("duracion_s", Integer), column("cod_estado_comando", String),
    column("cod_motivo_comando", String), column("cod_origen_comando", String),
    column("desc_solicitante", String), column("es_simulado", Boolean),
    column("fecha_creacion", T.UTCDateTime), column("fecha_envio", T.UTCDateTime),
    column("fecha_expiracion", T.UTCDateTime), column("fecha_resolucion", T.UTCDateTime),
    column("es_bomba_activa", Boolean), column("es_iluminacion_activa", Boolean),
)  # fmt: skip
view_config = table(
    "view_configuracion_detalle",
    column("id_dispositivo", Integer), column("cod_dispositivo", String),
    column("cod_estado_configuracion", String), column("num_version_deseada", Integer),
    column("num_version_aplicada", Integer), column("desc_motivo_rechazo", String),
    column("fecha_aplicacion", T.UTCDateTime),
    column("deseada_umbral_humedad_suelo_pct", Float), column("deseada_umbral_iluminacion_pct", Float),
    column("deseada_duracion_manual_s", Integer), column("deseada_intervalo_telemetria_s", Integer),
    column("deseada_desc_actor", String), column("deseada_fecha_creacion", T.UTCDateTime),
    column("aplicada_umbral_humedad_suelo_pct", Float), column("aplicada_umbral_iluminacion_pct", Float),
    column("aplicada_duracion_manual_s", Integer), column("aplicada_intervalo_telemetria_s", Integer),
)  # fmt: skip


@dataclass
class LatestRecord:
    device_id: str
    telemetry: Telemetry | None
    connection: Connection
    connection_reason: str | None
    last_seen_at: datetime | None
    last_measurement_at: datetime | None
    num_orden_sesion: int | None = None
    num_secuencia: int | None = None


@dataclass(frozen=True)
class SessionRef:
    id: int
    orden: int


# --------------------------------------------------------------------------- mapeos
def _telemetry_from_row(m: Any) -> Telemetry:
    quality = {
        s: Quality(m[f"cod_calidad_{s}"]) for s in SENSORS if m[f"cod_calidad_{s}"] is not None
    }
    # lo guardado ya fue clasificado al ingresar: se rehidrata tal cual (contexto de confianza)
    return Telemetry.model_validate(
        dict(
            device_id=m["cod_dispositivo"],
            sesion_arranque=m["cod_sesion_arranque"],
            secuencia=m["num_secuencia"],
            recorded_at=m["fecha_medicion"],
            timestamp_source=m["cod_origen_fecha_medicion"],
            received_at=m["fecha_recepcion"],
            processed_at=m["fecha_procesamiento"],
            schema_version=m.get("num_version_esquema") or 1,
            humedad_suelo=m["humedad_suelo"],
            adc_suelo=m["adc_suelo"],
            adc_suelo_crudo=m["adc_suelo_crudo"],
            distancia_tanque_cm=m["distancia_tanque_cm"],
            iluminacion_pct=m["iluminacion_pct"],
            adc_luz=m["adc_luz"],
            adc_luz_crudo=m["adc_luz_crudo"],
            temperatura_ambiente=m["temperatura_ambiente"],
            humedad_ambiente=m["humedad_ambiente"],
            bomba=bool(m["es_bomba_activa"]),
            iluminacion=bool(m["es_iluminacion_activa"]),
            buzzer=bool(m["es_buzzer_activo"]),
            indicador=m["cod_indicador_tanque"],
            emergencia=m["es_emergencia"],
            bloqueo_tiempo=bool(m["es_bloqueo_tiempo"]),
            modo_bomba=m["cod_modo_bomba"],
            modo_iluminacion=m["cod_modo_iluminacion"],
            config_version=m["num_version_configuracion"],
            calidad=quality,
            source=AdapterKind(m["cod_tipo_adaptador"]),
            simulated=bool(m["es_simulado"]),
        ),
        context={"trusted_timestamp": True},
    )


def _medicion_values(t: Telemetry) -> dict[str, Any]:
    """Columnas de medición (comunes a `tbl_telemetria` y `tbl_estado_actual`)."""
    v: dict[str, Any] = {c: getattr(t, c) for c in T.MEDICION_COLUMNS}
    for field, col in _BOOL_FIELDS.items():
        v[col] = getattr(t, field)
    v["id_indicador_tanque"] = cid("tbl_indicador_tanque", t.indicador) if t.indicador else None
    v["id_modo_bomba"] = cid("tbl_modo_operacion", t.modo_bomba) if t.modo_bomba else None
    v["id_modo_iluminacion"] = (
        cid("tbl_modo_operacion", t.modo_iluminacion) if t.modo_iluminacion else None
    )
    v["num_version_configuracion"] = t.config_version
    for s in SENSORS:
        v[f"id_calidad_{s}"] = cid("tbl_calidad_lectura", t.calidad.get(s, Quality.SIN_DATO))
    return v


def _command_from_row(m: Any) -> Command:
    reason = m["cod_motivo_comando"]
    return Command(
        id=m["id_comando"],
        device_id=m["cod_dispositivo"],
        comando=CommandKind(m["cod_tipo_comando"]),
        estado_solicitado=m["cod_valor_solicitado"],
        duracion_s=m["duracion_s"],
        state=CommandState(m["cod_estado_comando"]),
        reason=reason,
        reason_text=REASON_TEXT[Reason(reason)] if reason else None,
        requested_by=m["desc_solicitante"],
        origin=m["cod_origen_comando"],
        simulated=bool(m["es_simulado"]),
        created_at=m["fecha_creacion"],
        sent_at=m["fecha_envio"],
        expires_at=m["fecha_expiracion"],
        resolved_at=m["fecha_resolucion"],
        device_bomba=m["es_bomba_activa"],
        device_iluminacion=m["es_iluminacion_activa"],
    )


def _event_from_row(m: Any) -> Event:
    return Event(
        id=m["id_evento"],
        event_uid=m["cod_dedup"],
        device_id=m["cod_dispositivo"],
        type=EventType(m["cod_tipo_evento"]),
        severity=Severity(m["cod_severidad"]),
        message=m["desc_mensaje"],
        details=m["detalle"] or {},
        occurred_at=m["fecha_evento"],
        received_at=m["fecha_recepcion"],
        processed_at=m["fecha_procesamiento"],
        simulated=bool(m["es_simulado"]),
        source=AdapterKind(m["cod_tipo_adaptador"]),
    )


def _mode_id(value: Any) -> int | None:
    return cid("tbl_modo_operacion", value) if value else None


class Repository:
    def __init__(self, db: Database) -> None:
        self.db = db
        self._dev_ids: dict[str, int] = {}
        self._dev_sim: dict[str, bool] = {}

    # ------------------------------------------------------------------ catálogos
    async def verify_catalogs(self) -> None:
        """Falla si los catálogos sembrados no coinciden con los identificadores del dominio."""
        async with self.db.session() as s:
            for name, expected in CATALOG_IDS.items():
                tbl = T.CATALOG_TABLES[name]
                stem = name.removeprefix("tbl_")
                rows = (await s.execute(select(tbl.c[f"id_{stem}"], tbl.c[f"cod_{stem}"]))).all()
                actual = {r[1]: r[0] for r in rows}
                want = {(c.value if hasattr(c, "value") else c): i for c, i in expected.items()}
                if actual != want:
                    raise RuntimeError(f"Catálogo {name} desincronizado respecto del dominio")

    # ------------------------------------------------------------------ dispositivos
    async def upsert_device(self, info: DeviceInfo) -> None:
        now = utcnow()
        async with self.db.session() as s:
            stmt = sqlite_insert(T.tbl_dispositivo).values(
                cod_dispositivo=info.id,
                desc_nombre=info.name,
                desc_dispositivo=info.description,
                id_tipo_adaptador=cid("tbl_tipo_adaptador", info.adapter),
                es_simulado=info.simulated,
                fecha_creacion=info.created_at or now,
                fecha_actualizacion=now,
            )
            # `es_simulado` jamás se modifica: un dispositivo real no puede pasar a simulado
            stmt = stmt.on_conflict_do_update(
                index_elements=["cod_dispositivo"],
                set_={
                    "desc_nombre": stmt.excluded.desc_nombre,
                    "desc_dispositivo": stmt.excluded.desc_dispositivo,
                    "id_tipo_adaptador": stmt.excluded.id_tipo_adaptador,
                    "fecha_actualizacion": stmt.excluded.fecha_actualizacion,
                },
            )
            await s.execute(stmt)
            row = (
                await s.execute(
                    select(
                        T.tbl_dispositivo.c.id_dispositivo, T.tbl_dispositivo.c.es_simulado
                    ).where(T.tbl_dispositivo.c.cod_dispositivo == info.id)
                )
            ).one()
        if bool(row.es_simulado) != info.simulated:
            raise ValueError(
                f"El dispositivo {info.id} ya existe con es_simulado={bool(row.es_simulado)}"
            )
        self._dev_ids[info.id] = row.id_dispositivo
        self._dev_sim[info.id] = bool(row.es_simulado)
        await self.ensure_inventory(info.id)

    # ------------------------------------------------------------------ inventario físico
    async def ensure_inventory(self, device_id: str) -> None:
        """Crea (idempotente) un sensor por tipo de sensor y un actuador por tipo de actuador.

        Reutiliza los catálogos existentes; NO inventa pines GPIO (se desconoce el cableado real).
        """
        dev = await self._dev(device_id)
        now = utcnow()
        async with self.db.session() as s:
            for tipo in CATALOG_IDS["tbl_tipo_sensor"]:
                await s.execute(
                    sqlite_insert(T.tbl_sensor)
                    .values(
                        id_dispositivo=dev,
                        id_tipo_sensor=cid("tbl_tipo_sensor", tipo),
                        cod_sensor=tipo,
                        es_activo=True,
                        fecha_creacion=now,
                    )
                    .on_conflict_do_nothing(index_elements=["id_dispositivo", "cod_sensor"])
                )
            for tipo in CATALOG_IDS["tbl_tipo_actuador"]:
                tipo = getattr(tipo, "value", tipo)
                await s.execute(
                    sqlite_insert(T.tbl_actuador)
                    .values(
                        id_dispositivo=dev,
                        id_tipo_actuador=cid("tbl_tipo_actuador", tipo),
                        cod_actuador=tipo,
                        es_activo=True,
                        fecha_creacion=now,
                    )
                    .on_conflict_do_nothing(index_elements=["id_dispositivo", "cod_actuador"])
                )

    async def assign_gpio(
        self,
        device_id: str,
        *,
        gpio: int,
        modo: str,
        sensor: str | None = None,
        actuador: str | None = None,
        funcion: str | None = None,
    ) -> None:
        """Declara el cableado real de un pin. Exactamente uno entre `sensor` y `actuador`."""
        if (sensor is None) == (actuador is None):
            raise ValueError("indique exactamente uno: sensor o actuador")
        dev = await self._dev(device_id)
        async with self.db.session() as s:
            id_sensor = id_actuador = None
            if sensor is not None:
                id_sensor = (
                    await s.execute(
                        select(T.tbl_sensor.c.id_sensor).where(
                            T.tbl_sensor.c.id_dispositivo == dev,
                            T.tbl_sensor.c.cod_sensor == sensor,
                        )
                    )
                ).scalar_one()
            else:
                id_actuador = (
                    await s.execute(
                        select(T.tbl_actuador.c.id_actuador).where(
                            T.tbl_actuador.c.id_dispositivo == dev,
                            T.tbl_actuador.c.cod_actuador == actuador,
                        )
                    )
                ).scalar_one()
            await s.execute(
                insert(T.tbl_asignacion_gpio).values(
                    id_dispositivo=dev,
                    num_gpio=gpio,
                    id_modo_gpio=cid("tbl_modo_gpio", modo),
                    id_sensor=id_sensor,
                    id_actuador=id_actuador,
                    desc_funcion=funcion,
                    fecha_creacion=utcnow(),
                )
            )

    async def list_inventory(self, device_id: str) -> list[dict[str, Any]]:
        v = view_inventario
        async with self.db.session() as s:
            rows = (
                await s.execute(
                    select(v)
                    .where(v.c.cod_dispositivo == device_id)
                    .order_by(v.c.cod_clase.desc(), v.c.cod_componente, v.c.num_gpio)
                )
            ).all()
        return [
            {
                "clase": r.cod_clase,
                "componente": r.cod_componente,
                "tipo": r.cod_tipo,
                "unidad": r.cod_unidad_medida,
                "simbolo": r.desc_simbolo,
                "modelo": r.desc_modelo,
                "activo": bool(r.es_activo),
                "gpio": r.num_gpio,
                "modo_gpio": r.cod_modo_gpio,
                "funcion": r.desc_funcion,
            }
            for r in rows
        ]

    async def _dev(self, cod: str) -> int:
        if cod not in self._dev_ids:
            async with self.db.session() as s:
                row = (
                    await s.execute(
                        select(
                            T.tbl_dispositivo.c.id_dispositivo, T.tbl_dispositivo.c.es_simulado
                        ).where(T.tbl_dispositivo.c.cod_dispositivo == cod)
                    )
                ).one_or_none()
            if row is None:
                raise KeyError(f"dispositivo desconocido: {cod}")
            self._dev_ids[cod] = row.id_dispositivo
            self._dev_sim[cod] = bool(row.es_simulado)
        return self._dev_ids[cod]

    async def _sim(self, cod: str) -> bool:
        await self._dev(cod)
        return self._dev_sim[cod]

    async def list_devices(self) -> list[DeviceInfo]:
        d, ta = T.tbl_dispositivo, T.tbl_tipo_adaptador
        async with self.db.session() as s:
            rows = (
                await s.execute(
                    select(d, ta.c.cod_tipo_adaptador)
                    .join(ta, ta.c.id_tipo_adaptador == d.c.id_tipo_adaptador)
                    .order_by(d.c.es_simulado, d.c.desc_nombre)
                )
            ).all()
        return [
            DeviceInfo(
                id=r.cod_dispositivo,
                name=r.desc_nombre,
                adapter=AdapterKind(r.cod_tipo_adaptador),
                simulated=bool(r.es_simulado),
                description=r.desc_dispositivo,
                created_at=r.fecha_creacion,
            )
            for r in rows
        ]

    async def get_device(self, device_id: str) -> DeviceInfo | None:
        for d in await self.list_devices():
            if d.id == device_id:
                return d
        return None

    # ------------------------------------------------------------------ sesiones de arranque
    async def get_or_create_session(
        self, device_id: str, cod_sesion: str, *, synthetic: bool, at: datetime
    ) -> SessionRef:
        dev = await self._dev(device_id)
        ss = T.tbl_sesion_arranque
        for _ in range(3):
            async with self.db.session() as s:
                row = (
                    await s.execute(
                        select(ss.c.id_sesion_arranque, ss.c.num_orden).where(
                            ss.c.id_dispositivo == dev, ss.c.cod_sesion_arranque == cod_sesion
                        )
                    )
                ).one_or_none()
                if row is not None:
                    return SessionRef(row.id_sesion_arranque, row.num_orden)
                try:
                    orden = (
                        await s.execute(
                            select(func.coalesce(func.max(ss.c.num_orden), 0) + 1).where(
                                ss.c.id_dispositivo == dev
                            )
                        )
                    ).scalar_one()
                    res = await s.execute(
                        ss.insert().values(
                            id_dispositivo=dev,
                            cod_sesion_arranque=cod_sesion,
                            num_orden=orden,
                            es_sintetica=synthetic,
                            fecha_primer_mensaje=at,
                            fecha_ultimo_mensaje=at,
                        )
                    )
                    return SessionRef(int(res.inserted_primary_key[0]), int(orden))
                except IntegrityError:
                    await s.rollback()  # carrera: otra tarea la creó; se relee
        raise RuntimeError("no se pudo crear la sesión de arranque")

    async def touch_session(self, session_id: int, at: datetime) -> None:
        ss = T.tbl_sesion_arranque
        async with self.db.session() as s:
            await s.execute(
                update(ss)
                .where(ss.c.id_sesion_arranque == session_id, ss.c.fecha_ultimo_mensaje < at)
                .values(fecha_ultimo_mensaje=at)
            )

    # ------------------------------------------------------------------ mensajes crudos
    async def insert_raw(
        self,
        *,
        device_id: str | None,
        declared: str,
        type_: MessageType,
        adapter: AdapterKind,
        state: MessageState,
        simulated: bool,
        payload: Any,
        received_at: datetime,
        session_cod: str | None = None,
        seq: int | None = None,
    ) -> int:
        dev = await self._dev(device_id) if device_id else None
        async with self.db.session() as s:
            res = await s.execute(
                T.tbl_mensaje_crudo.insert().values(
                    id_dispositivo=dev,
                    cod_dispositivo_declarado=declared[:120],
                    id_tipo_mensaje=cid("tbl_tipo_mensaje", type_),
                    id_tipo_adaptador=cid("tbl_tipo_adaptador", adapter),
                    id_estado_mensaje=cid("tbl_estado_mensaje", state),
                    es_simulado=simulated,
                    cod_sesion_arranque=session_cod,
                    num_secuencia=seq,
                    payload=payload,
                    fecha_recepcion=received_at,
                    fecha_procesamiento=utcnow(),
                )
            )
            return int(res.inserted_primary_key[0])

    # ------------------------------------------------------------------ telemetría
    async def insert_telemetry(
        self, t: Telemetry, session_id: int, raw_id: int | None = None
    ) -> bool:
        """Inserta; devuelve False si (dispositivo, sesión, secuencia) ya existía (deduplicación)."""
        dev = await self._dev(t.device_id)
        values = {
            "id_dispositivo": dev,
            "id_sesion_arranque": session_id,
            "num_secuencia": t.secuencia,
            "id_mensaje_crudo": raw_id,
            "id_tipo_adaptador": cid("tbl_tipo_adaptador", t.source),
            "es_simulado": t.simulated,
            "fecha_medicion": t.recorded_at,  # NULL si el dispositivo no tiene reloj UTC fiable
            "fecha_recepcion": t.received_at,
            "fecha_procesamiento": t.processed_at,
            "fecha_referencia": t.reference_at,
            "id_origen_fecha_medicion": cid("tbl_origen_fecha_medicion", t.timestamp_source),
            "num_version_esquema": t.schema_version,
            **_medicion_values(t),
        }
        async with self.db.session() as s:
            stmt = (
                sqlite_insert(T.tbl_telemetria)
                .values(**values)
                .on_conflict_do_nothing(
                    index_elements=["id_dispositivo", "id_sesion_arranque", "num_secuencia"]
                )
            )
            res = await s.execute(stmt)
            return (res.rowcount or 0) > 0

    async def telemetry_exists(self, device_id: str, session_id: int, seq: int) -> bool:
        dev = await self._dev(device_id)
        t = T.tbl_telemetria
        async with self.db.session() as s:
            return (
                await s.execute(
                    select(func.count()).where(
                        t.c.id_dispositivo == dev,
                        t.c.id_sesion_arranque == session_id,
                        t.c.num_secuencia == seq,
                    )
                )
            ).scalar_one() > 0

    @staticmethod
    def _telemetry_filter(dev: int, start: datetime | None, end: datetime | None):
        conds = [view_telemetria.c.id_dispositivo == dev]
        if start:
            conds.append(view_telemetria.c.fecha_referencia >= start)
        if end:
            conds.append(view_telemetria.c.fecha_referencia <= end)
        return conds

    async def list_telemetry(
        self,
        device_id: str,
        start: datetime | None,
        end: datetime | None,
        limit: int,
        offset: int,
        descending: bool = True,
    ) -> tuple[list[Telemetry], int]:
        dev = await self._dev(device_id)
        conds = self._telemetry_filter(dev, start, end)
        v = view_telemetria
        order = v.c.fecha_referencia.desc() if descending else v.c.fecha_referencia.asc()
        async with self.db.session() as s:
            total = (
                await s.execute(select(func.count()).select_from(v).where(*conds))
            ).scalar_one()
            rows = (
                await s.execute(
                    select(v)
                    .where(*conds)
                    .order_by(order, v.c.id_telemetria)
                    .limit(limit)
                    .offset(offset)
                )
            ).all()
        return [_telemetry_from_row(r._mapping) for r in rows], int(total)

    async def iter_telemetry(
        self, device_id: str, start: datetime | None, end: datetime | None, chunk: int = 1000
    ) -> AsyncIterator[list[Telemetry]]:
        """Itera en orden cronológico con paginación por llave (sin cargar todo en memoria)."""
        dev = await self._dev(device_id)
        conds = self._telemetry_filter(dev, start, end)
        v = view_telemetria
        last: tuple[datetime, int] | None = None
        while True:
            q = select(v).where(*conds)
            if last is not None:
                q = q.where(
                    or_(
                        v.c.fecha_referencia > last[0],
                        and_(v.c.fecha_referencia == last[0], v.c.id_telemetria > last[1]),
                    )
                )
            q = q.order_by(v.c.fecha_referencia, v.c.id_telemetria).limit(chunk)
            async with self.db.session() as s:
                rows = (await s.execute(q)).all()
            if not rows:
                return
            last = (rows[-1].fecha_referencia, rows[-1].id_telemetria)
            yield [_telemetry_from_row(r._mapping) for r in rows]
            if len(rows) < chunk:
                return

    async def telemetry_series(
        self, device_id: str, variable: str, start: datetime, end: datetime, bucket_s: int
    ) -> list[dict[str, Any]]:
        dev = await self._dev(device_id)
        t = T.tbl_telemetria
        col = TELEMETRY_VARIABLES[variable]
        epoch = cast(func.strftime("%s", t.c.fecha_referencia), Integer)
        bucket = (epoch - epoch % bucket_s).label("b")
        q = (
            select(
                bucket,
                func.avg(col).label("avg"),
                func.min(col).label("min"),
                func.max(col).label("max"),
                func.count(col).label("count"),
            )
            .where(
                t.c.id_dispositivo == dev,
                t.c.fecha_referencia >= start,
                t.c.fecha_referencia <= end,
                col.is_not(None),
            )
            .group_by("b")
            .order_by("b")
        )
        async with self.db.session() as s:
            rows = (await s.execute(q)).all()
        return [
            {
                "t": datetime.fromtimestamp(int(r.b), UTC),
                "avg": r.avg,
                "min": r.min,
                "max": r.max,
                "count": r.count,
            }
            for r in rows
        ]

    async def telemetry_stats(
        self, device_id: str, start: datetime | None, end: datetime | None
    ) -> dict[str, Any]:
        dev = await self._dev(device_id)
        t = T.tbl_telemetria
        aggs: list[Any] = [
            func.count().label("rows"),
            func.min(t.c.fecha_referencia).label("first"),
            func.max(t.c.fecha_referencia).label("last"),
        ]
        for name, col in TELEMETRY_VARIABLES.items():
            aggs += [
                func.avg(col).label(f"{name}__avg"),
                func.min(col).label(f"{name}__min"),
                func.max(col).label(f"{name}__max"),
                func.count(col).label(f"{name}__count"),
            ]
        conds = [t.c.id_dispositivo == dev]
        if start:
            conds.append(t.c.fecha_referencia >= start)
        if end:
            conds.append(t.c.fecha_referencia <= end)
        async with self.db.session() as s:
            r = (await s.execute(select(*aggs).where(*conds))).one()
        m = r._mapping
        out: dict[str, Any] = {
            "rows": m["rows"],
            "first": ensure_utc(m["first"]) if m["first"] else None,
            "last": ensure_utc(m["last"]) if m["last"] else None,
            "variables": {},
        }
        for name in TELEMETRY_VARIABLES:
            out["variables"][name] = {
                "avg": m[f"{name}__avg"],
                "min": m[f"{name}__min"],
                "max": m[f"{name}__max"],
                "count": m[f"{name}__count"],
            }
        return out

    async def prune_telemetry(self, before: datetime) -> int:
        async with self.db.session() as s:
            res = await s.execute(
                delete(T.tbl_telemetria).where(T.tbl_telemetria.c.fecha_referencia < before)
            )
            return res.rowcount or 0

    async def prune_raw(self, before: datetime) -> int:
        async with self.db.session() as s:
            res = await s.execute(
                delete(T.tbl_mensaje_crudo).where(T.tbl_mensaje_crudo.c.fecha_recepcion < before)
            )
            return res.rowcount or 0

    async def prune_events(self, before: datetime) -> int:
        n = 0
        async with self.db.session() as s:
            for tbl in (T.tbl_evento_actuador, T.tbl_alerta, T.tbl_evento_sistema):
                res = await s.execute(delete(tbl).where(tbl.c.fecha_evento < before))
                n += res.rowcount or 0
            res = await s.execute(
                delete(T.tbl_error_calidad).where(T.tbl_error_calidad.c.fecha_deteccion < before)
            )
            n += res.rowcount or 0
        return n

    # ------------------------------------------------------------------ estado actual
    async def ensure_latest(self, device_id: str) -> None:
        dev = await self._dev(device_id)
        async with self.db.session() as s:
            await s.execute(
                sqlite_insert(T.tbl_estado_actual)
                .values(
                    id_dispositivo=dev,
                    id_estado_conexion=cid("tbl_estado_conexion", Connection.UNKNOWN),
                    fecha_actualizacion=utcnow(),
                )
                .on_conflict_do_nothing(index_elements=["id_dispositivo"])
            )

    async def get_latest(self, device_id: str) -> LatestRecord | None:
        v = view_estado
        async with self.db.session() as s:
            row = (await s.execute(select(v).where(v.c.cod_dispositivo == device_id))).one_or_none()
        if row is None or row.cod_estado_conexion is None:
            return None
        m = row._mapping
        telemetry = None
        if m["fecha_referencia"] is not None and m["cod_sesion_arranque"] is not None:
            telemetry = _telemetry_from_row({**m, "num_version_esquema": 1})
        return LatestRecord(
            device_id=device_id,
            telemetry=telemetry,
            connection=Connection(m["cod_estado_conexion"]),
            connection_reason=m["desc_motivo_conexion"],
            last_seen_at=m["fecha_ultimo_mensaje"],
            last_measurement_at=m["fecha_medicion"],
            num_orden_sesion=m["num_orden_sesion"],
            num_secuencia=m["num_secuencia"],
        )

    async def advance_latest(self, rec: LatestRecord, t: Telemetry, session: SessionRef) -> bool:
        """Avanza la instantánea SÓLO si (orden de sesión, secuencia) es estrictamente mayor.

        La comparación se ejecuta en el propio `UPDATE … WHERE`: un mensaje fuera de orden no
        puede reemplazar al más reciente ni siquiera con escrituras concurrentes.
        """
        e = T.tbl_estado_actual
        dev = await self._dev(rec.device_id)
        values = {
            "id_sesion_arranque": session.id,
            "num_orden_sesion": session.orden,
            "num_secuencia": t.secuencia,
            "fecha_medicion": t.recorded_at,  # NULL si el dispositivo no tiene reloj UTC fiable
            "fecha_recepcion": t.received_at,
            "fecha_procesamiento": t.processed_at,
            "fecha_referencia": t.reference_at,
            "id_origen_fecha_medicion": cid("tbl_origen_fecha_medicion", t.timestamp_source),
            **_medicion_values(t),
            "fecha_ultimo_mensaje": rec.last_seen_at,
            "id_estado_conexion": cid("tbl_estado_conexion", rec.connection),
            "desc_motivo_conexion": rec.connection_reason,
            "fecha_actualizacion": utcnow(),
        }
        async with self.db.session() as s:
            res = await s.execute(
                update(e)
                .where(
                    e.c.id_dispositivo == dev,
                    or_(
                        e.c.num_orden_sesion.is_(None),
                        tuple_(literal(session.orden), literal(t.secuencia))
                        > tuple_(e.c.num_orden_sesion, e.c.num_secuencia),
                    ),
                )
                .values(**values)
            )
            return (res.rowcount or 0) > 0

    async def save_connection(self, rec: LatestRecord) -> None:
        """Actualiza sólo conexión y último mensaje (nunca toca la medición)."""
        e = T.tbl_estado_actual
        dev = await self._dev(rec.device_id)
        async with self.db.session() as s:
            await s.execute(
                update(e)
                .where(e.c.id_dispositivo == dev)
                .values(
                    id_estado_conexion=cid("tbl_estado_conexion", rec.connection),
                    desc_motivo_conexion=rec.connection_reason,
                    fecha_ultimo_mensaje=rec.last_seen_at,
                    fecha_actualizacion=utcnow(),
                )
            )

    # ------------------------------------------------------------------ calidad
    async def insert_quality_error(self, q: QualityError, raw_id: int | None = None) -> bool:
        dev = await self._dev(q.device_id) if q.device_id else None
        async with self.db.session() as s:
            stmt = (
                sqlite_insert(T.tbl_error_calidad)
                .values(
                    id_dispositivo=dev,
                    id_mensaje_crudo=raw_id,
                    id_tipo_error_calidad=cid("tbl_tipo_error_calidad", q.tipo),
                    id_tipo_sensor=cid("tbl_tipo_sensor", q.sensor) if q.sensor else None,
                    desc_detalle=q.detalle[:500],
                    valor_original=q.valor_original,
                    cod_dedup=q.cod_dedup,
                    es_simulado=q.simulated,
                    fecha_deteccion=q.detected_at,
                )
                .on_conflict_do_nothing(index_elements=["id_dispositivo", "cod_dedup"])
            )
            res = await s.execute(stmt)
            return (res.rowcount or 0) > 0

    async def list_quality_errors(
        self,
        device_id: str,
        start: datetime | None,
        end: datetime | None,
        limit: int,
        offset: int,
    ) -> tuple[list[dict[str, Any]], int]:
        dev = await self._dev(device_id)
        q, te, ts = T.tbl_error_calidad, T.tbl_tipo_error_calidad, T.tbl_tipo_sensor
        conds = [q.c.id_dispositivo == dev]
        if start:
            conds.append(q.c.fecha_deteccion >= start)
        if end:
            conds.append(q.c.fecha_deteccion <= end)
        async with self.db.session() as s:
            total = (
                await s.execute(select(func.count()).select_from(q).where(*conds))
            ).scalar_one()
            rows = (
                await s.execute(
                    select(
                        q.c.id_error_calidad,
                        te.c.cod_tipo_error_calidad,
                        ts.c.cod_tipo_sensor,
                        q.c.desc_detalle,
                        q.c.valor_original,
                        q.c.fecha_deteccion,
                    )
                    .join(te, te.c.id_tipo_error_calidad == q.c.id_tipo_error_calidad)
                    .outerjoin(ts, ts.c.id_tipo_sensor == q.c.id_tipo_sensor)
                    .where(*conds)
                    .order_by(q.c.fecha_deteccion.desc(), q.c.id_error_calidad.desc())
                    .limit(limit)
                    .offset(offset)
                )
            ).all()
        return [
            {
                "id": str(r.id_error_calidad),
                "tipo": r.cod_tipo_error_calidad,
                "sensor": r.cod_tipo_sensor,
                "detalle": r.desc_detalle,
                "valor_original": r.valor_original,
                "detected_at": r.fecha_deteccion,
            }
            for r in rows
        ], int(total)

    async def quality_summary(
        self, device_id: str, start: datetime | None, end: datetime | None
    ) -> dict[str, int]:
        dev = await self._dev(device_id)
        q, te = T.tbl_error_calidad, T.tbl_tipo_error_calidad
        conds = [q.c.id_dispositivo == dev]
        if start:
            conds.append(q.c.fecha_deteccion >= start)
        if end:
            conds.append(q.c.fecha_deteccion <= end)
        async with self.db.session() as s:
            rows = (
                await s.execute(
                    select(te.c.cod_tipo_error_calidad, func.count())
                    .join(te, te.c.id_tipo_error_calidad == q.c.id_tipo_error_calidad)
                    .where(*conds)
                    .group_by(te.c.cod_tipo_error_calidad)
                )
            ).all()
        return {c: n for c, n in rows}

    # ------------------------------------------------------------------ eventos
    async def insert_event(self, e: Event) -> bool:
        """Enruta por categoría a tbl_evento_actuador / tbl_alerta / tbl_evento_sistema."""
        dev = await self._dev(e.device_id)
        cat = EVENT_CATEGORY[e.type]
        base = {
            "id_dispositivo": dev,
            "id_tipo_evento": cid("tbl_tipo_evento", e.type),
            "id_tipo_adaptador": cid("tbl_tipo_adaptador", e.source),
            "es_simulado": e.simulated,
            "cod_dedup": e.event_uid or f"id:{e.id}",
            "desc_mensaje": e.message,
            "detalle": e.details,
            "fecha_evento": e.occurred_at,
            "fecha_recepcion": e.received_at,
            "fecha_procesamiento": e.processed_at,
        }
        command_id = e.details.get("command_id")
        async with self.db.session() as s:
            if cat is EventCategory.ACTUADOR:
                tbl, prefix = T.tbl_evento_actuador, "actuador"
                f = actuator_fields(e.type, e.details)
                base.update(
                    id_tipo_actuador=cid("tbl_tipo_actuador", f["actuador"]),
                    es_activo=f["activo"],
                    id_modo_operacion=_mode_id(f["modo"]),
                    duracion_s=f["duracion_s"],
                    es_duracion_estimada=f["duracion_estimada"],
                    id_comando=command_id,
                )
            elif cat is EventCategory.ALERTA:
                tbl, prefix = T.tbl_alerta, "alerta"
                base.update(
                    id_severidad=cid("tbl_severidad", e.severity),
                    fecha_resolucion=None,
                    id_comando=command_id,
                )
            else:
                tbl, prefix = T.tbl_evento_sistema, "sistema"
                base["id_severidad"] = cid("tbl_severidad", e.severity)
            res = await s.execute(
                sqlite_insert(tbl)
                .values(**base)
                .on_conflict_do_nothing(index_elements=["id_dispositivo", "cod_dedup"])
            )
            if (res.rowcount or 0) == 0:
                return False
            e.id = f"{prefix}:{res.inserted_primary_key[0]}"
            # un evento de recuperación cierra las alertas abiertas equivalentes
            if e.type in RECOVERY_RESOLVES:
                al = T.tbl_alerta
                conds = [
                    al.c.id_dispositivo == dev,
                    al.c.id_tipo_evento.in_(
                        [cid("tbl_tipo_evento", x) for x in RECOVERY_RESOLVES[e.type]]
                    ),
                    al.c.fecha_resolucion.is_(None),
                ]
                sensor = e.details.get("sensor")
                if sensor:
                    conds.append(func.json_extract(al.c.detalle, "$.sensor") == sensor)
                await s.execute(update(al).where(*conds).values(fecha_resolucion=e.occurred_at))
        return True

    @staticmethod
    def _event_conds(
        device_id: str | None,
        severities: list[str] | None,
        types: list[str] | None,
        categories: list[str] | None,
        start: datetime | None,
        end: datetime | None,
    ) -> list[Any]:
        v = view_evento
        conds: list[Any] = []
        if device_id:
            conds.append(v.c.cod_dispositivo == device_id)
        if severities:
            conds.append(v.c.cod_severidad.in_(severities))
        if types:
            conds.append(v.c.cod_tipo_evento.in_(types))
        if categories:
            conds.append(v.c.cod_categoria_evento.in_(categories))
        if start:
            conds.append(v.c.fecha_evento >= start)
        if end:
            conds.append(v.c.fecha_evento <= end)
        return conds

    async def list_events(
        self,
        device_id: str | None,
        severities: list[str] | None,
        types: list[str] | None,
        start: datetime | None,
        end: datetime | None,
        limit: int,
        offset: int,
        categories: list[str] | None = None,
    ) -> tuple[list[Event], int]:
        v = view_evento
        conds = self._event_conds(device_id, severities, types, categories, start, end)
        async with self.db.session() as s:
            total = (
                await s.execute(select(func.count()).select_from(v).where(*conds))
            ).scalar_one()
            rows = (
                await s.execute(
                    select(v)
                    .where(*conds)
                    .order_by(v.c.fecha_evento.desc(), v.c.id_evento)
                    .limit(limit)
                    .offset(offset)
                )
            ).all()
        return [_event_from_row(r._mapping) for r in rows], int(total)

    async def event_counts(
        self, device_id: str, start: datetime | None, end: datetime | None
    ) -> dict[str, int]:
        v = view_evento
        conds = self._event_conds(device_id, None, None, None, start, end)
        async with self.db.session() as s:
            rows = (
                await s.execute(
                    select(v.c.cod_tipo_evento, func.count())
                    .where(*conds)
                    .group_by(v.c.cod_tipo_evento)
                )
            ).all()
        return {t: c for t, c in rows}

    async def pump_usage(
        self, device_id: str, start: datetime | None, end: datetime | None
    ) -> tuple[int, float]:
        """(ciclos, segundos) a partir de eventos PUMP_STOP con duración derivada."""
        dev = await self._dev(device_id)
        a = T.tbl_evento_actuador
        conds = [
            a.c.id_dispositivo == dev,
            a.c.id_tipo_evento == cid("tbl_tipo_evento", EventType.PUMP_STOP),
        ]
        if start:
            conds.append(a.c.fecha_evento >= start)
        if end:
            conds.append(a.c.fecha_evento <= end)
        async with self.db.session() as s:
            cycles, secs = (
                await s.execute(
                    select(func.count(), func.coalesce(func.sum(a.c.duracion_s), 0)).where(*conds)
                )
            ).one()
        return int(cycles), float(secs)

    # ------------------------------------------------------------------ configuración
    async def get_config(self, device_id: str) -> ConfigState | None:
        v = view_config
        async with self.db.session() as s:
            r = (await s.execute(select(v).where(v.c.cod_dispositivo == device_id))).one_or_none()
        if r is None:
            return None
        m = r._mapping
        applied = None
        if m["num_version_aplicada"] is not None:
            applied = ConfigValues(
                umbral_humedad_suelo_pct=m["aplicada_umbral_humedad_suelo_pct"],
                umbral_iluminacion_pct=m["aplicada_umbral_iluminacion_pct"],
                duracion_manual_s=m["aplicada_duracion_manual_s"],
                intervalo_telemetria_s=m["aplicada_intervalo_telemetria_s"],
            )
        return ConfigState(
            device_id=device_id,
            desired=ConfigValues(
                umbral_humedad_suelo_pct=m["deseada_umbral_humedad_suelo_pct"],
                umbral_iluminacion_pct=m["deseada_umbral_iluminacion_pct"],
                duracion_manual_s=m["deseada_duracion_manual_s"],
                intervalo_telemetria_s=m["deseada_intervalo_telemetria_s"],
            ),
            desired_version=m["num_version_deseada"],
            desired_updated_at=m["deseada_fecha_creacion"],
            desired_updated_by=m["deseada_desc_actor"],
            applied=applied,
            applied_version=m["num_version_aplicada"],
            applied_at=m["fecha_aplicacion"],
            status=m["cod_estado_configuracion"],
            reject_reason=m["desc_motivo_rechazo"],
        )

    async def _ensure_version(
        self,
        s: Any,
        dev: int,
        version: int,
        values: ConfigValues,
        actor: str,
        origin: str,
        at: datetime,
    ) -> None:
        await s.execute(
            sqlite_insert(T.tbl_configuracion_version)
            .values(
                id_dispositivo=dev,
                num_version=version,
                desc_actor=actor,
                id_origen_comando=cid("tbl_origen_comando", origin),
                fecha_creacion=at,
                **values.model_dump(),
            )
            .on_conflict_do_nothing(index_elements=["id_dispositivo", "num_version"])
        )

    async def save_config(self, c: ConfigState, origin: str = "local") -> None:
        """Las versiones son inmutables: se crean si faltan; se actualiza sólo el puntero."""
        dev = await self._dev(c.device_id)
        now = utcnow()
        async with self.db.session() as s:
            await self._ensure_version(
                s, dev, c.desired_version, c.desired, c.desired_updated_by or "sistema", origin,
                c.desired_updated_at or now,
            )  # fmt: skip
            applied_version = c.applied_version
            if applied_version is not None and c.applied is not None:
                await self._ensure_version(
                    s, dev, applied_version, c.applied, "dispositivo", "local", c.applied_at or now
                )
            elif applied_version is not None:
                applied_version = None
            stmt = sqlite_insert(T.tbl_configuracion_dispositivo).values(
                id_dispositivo=dev,
                num_version_deseada=c.desired_version,
                num_version_aplicada=applied_version,
                id_estado_configuracion=cid("tbl_estado_configuracion", c.status),
                desc_motivo_rechazo=c.reject_reason,
                fecha_aplicacion=c.applied_at,
                fecha_actualizacion=now,
            )
            stmt = stmt.on_conflict_do_update(
                index_elements=["id_dispositivo"],
                set_={
                    k: getattr(stmt.excluded, k)
                    for k in (
                        "num_version_deseada",
                        "num_version_aplicada",
                        "id_estado_configuracion",
                        "desc_motivo_rechazo",
                        "fecha_aplicacion",
                        "fecha_actualizacion",
                    )
                },
            )
            await s.execute(stmt)

    # ------------------------------------------------------------------ comandos
    async def create_command(self, c: Command) -> bool:
        """Inserta; devuelve False si el identificador ya existía (idempotencia)."""
        dev = await self._dev(c.device_id)
        is_switch = c.comando in (CommandKind.RIEGO_MANUAL, CommandKind.ILUMINACION_MANUAL)
        async with self.db.session() as s:
            stmt = (
                sqlite_insert(T.tbl_comando)
                .values(
                    id_comando=c.id,
                    id_dispositivo=dev,
                    id_tipo_comando=cid("tbl_tipo_comando", c.comando),
                    es_activar=(c.estado_solicitado == "ON") if is_switch else None,
                    id_modo_operacion=None if is_switch else _mode_id(c.estado_solicitado),
                    duracion_s=c.duracion_s,
                    id_estado_comando=cid("tbl_estado_comando", c.state),
                    id_motivo_comando=cid("tbl_motivo_comando", c.reason)
                    if c.reason in Reason._value2member_map_
                    else None,
                    id_origen_comando=cid("tbl_origen_comando", c.origin),
                    desc_solicitante=c.requested_by or "desconocido",
                    es_simulado=c.simulated,
                    fecha_creacion=c.created_at,
                    fecha_envio=c.sent_at,
                    fecha_expiracion=c.expires_at,
                    fecha_resolucion=c.resolved_at,
                )
                .on_conflict_do_nothing(index_elements=["id_comando"])
            )
            res = await s.execute(stmt)
            return (res.rowcount or 0) > 0

    async def get_command(self, command_id: str) -> Command | None:
        v = view_comando
        async with self.db.session() as s:
            r = (await s.execute(select(v).where(v.c.id_comando == command_id))).one_or_none()
        return _command_from_row(r._mapping) if r else None

    async def transition_command(
        self,
        command_id: str,
        new_state: CommandState,
        allowed_from: set[CommandState],
        *,
        reason: str | None = None,
        resolved_at: datetime | None = None,
        sent_at: datetime | None = None,
    ) -> bool:
        """Transición atómica condicionada al estado actual (evita carreras/duplicados)."""
        values: dict[str, Any] = {"id_estado_comando": cid("tbl_estado_comando", new_state)}
        if reason is not None:
            values["id_motivo_comando"] = (
                cid("tbl_motivo_comando", reason) if reason in Reason._value2member_map_ else None
            )
        if resolved_at is not None:
            values["fecha_resolucion"] = resolved_at
        if sent_at is not None:
            values["fecha_envio"] = sent_at
        c = T.tbl_comando
        async with self.db.session() as s:
            res = await s.execute(
                update(c)
                .where(
                    c.c.id_comando == command_id,
                    c.c.id_estado_comando.in_(
                        [cid("tbl_estado_comando", st) for st in allowed_from]
                    ),
                )
                .values(**values)
            )
            return (res.rowcount or 0) > 0

    async def list_commands(
        self, device_id: str | None, states: list[CommandState] | None, limit: int, offset: int
    ) -> tuple[list[Command], int]:
        v = view_comando
        conds: list[Any] = []
        if device_id:
            conds.append(v.c.cod_dispositivo == device_id)
        if states:
            conds.append(v.c.cod_estado_comando.in_([s.value for s in states]))
        async with self.db.session() as s:
            total = (
                await s.execute(select(func.count()).select_from(v).where(*conds))
            ).scalar_one()
            rows = (
                await s.execute(
                    select(v)
                    .where(*conds)
                    .order_by(v.c.fecha_creacion.desc())
                    .limit(limit)
                    .offset(offset)
                )
            ).all()
        return [_command_from_row(r._mapping) for r in rows], int(total)

    async def open_commands_expired(self, now: datetime) -> list[Command]:
        v = view_comando
        async with self.db.session() as s:
            rows = (
                await s.execute(
                    select(v).where(
                        v.c.cod_estado_comando.in_(
                            [CommandState.PENDIENTE.value, CommandState.ENVIADO.value]
                        ),
                        v.c.fecha_expiracion <= now,
                    )
                )
            ).all()
        return [_command_from_row(r._mapping) for r in rows]

    async def insert_ack(self, ack: CommandAck, received_at: datetime | None = None) -> bool:
        """Registra la confirmación del dispositivo; idempotente por (comando, estado, fecha)."""
        k = T.tbl_confirmacion_comando
        now = utcnow()
        async with self.db.session() as s:
            res = await s.execute(
                sqlite_insert(k)
                .values(
                    id_comando=ack.command_id,
                    id_estado_comando=cid("tbl_estado_comando", ack.estado),
                    id_motivo_comando=cid("tbl_motivo_comando", ack.motivo)
                    if ack.motivo in Reason._value2member_map_
                    else None,
                    desc_motivo_dispositivo=(ack.motivo or None) and ack.motivo[:200],
                    es_bomba_activa=ack.bomba,
                    es_iluminacion_activa=ack.iluminacion,
                    fecha_confirmacion=ack.acked_at,
                    fecha_recepcion=received_at or now,
                    fecha_procesamiento=now,
                )
                .on_conflict_do_nothing(
                    index_elements=["id_comando", "id_estado_comando", "fecha_confirmacion"]
                )
            )
            return (res.rowcount or 0) > 0

    async def count_acks(self, command_id: str) -> int:
        k = T.tbl_confirmacion_comando
        async with self.db.session() as s:
            return (
                await s.execute(
                    select(func.count()).select_from(k).where(k.c.id_comando == command_id)
                )
            ).scalar_one()

    # ------------------------------------------------------------------ auditoría
    async def add_audit(
        self,
        actor: str,
        role: str | None,
        action: str,
        target_type: str | None = None,
        target_id: str | None = None,
        details: dict[str, Any] | None = None,
    ) -> None:
        dev = None
        if target_type == "device" and target_id:
            try:
                dev = await self._dev(target_id)
            except KeyError:
                dev = None
        async with self.db.session() as s:
            await s.execute(
                T.tbl_auditoria.insert().values(
                    fecha_evento=utcnow(),
                    desc_actor=actor,
                    id_rol=cid("tbl_rol", role) if role in CATALOG_IDS["tbl_rol"] else None,
                    id_tipo_accion_auditoria=cid("tbl_tipo_accion_auditoria", action),
                    id_dispositivo=dev,
                    cod_objetivo=f"{target_type}:{target_id}" if target_type else None,
                    detalle=details or {},
                )
            )

    # ------------------------------------------------------------------ mantenimiento
    @staticmethod
    def _maintenance_row(r: Any) -> dict[str, Any]:
        def iso(d: datetime | None) -> str | None:
            return d.isoformat().replace("+00:00", "Z") if d else None

        return {
            "id": r.id_mantenimiento,
            "device_id": r.cod_dispositivo,
            "simulated": bool(r.es_simulado),
            "type": r.cod_tipo_mantenimiento,
            "type_label": r.desc_tipo_mantenimiento,
            "component": r.cod_componente,
            "detail": r.desc_detalle,
            "performed_at": iso(r.fecha_realizado),
            "registered_at": iso(r.fecha_registro),
            "registered_by": r.desc_registrante,
            "voided": bool(r.es_anulado),
            "voided_at": iso(r.fecha_anulacion),
            "voided_by": r.desc_anulador,
            "void_reason": r.desc_motivo_anulacion,
        }

    def _maintenance_select(self):
        m, d, t = T.tbl_mantenimiento, T.tbl_dispositivo, T.tbl_tipo_mantenimiento
        return (
            select(
                m,
                d.c.cod_dispositivo,
                d.c.es_simulado,
                t.c.cod_tipo_mantenimiento,
                t.c.desc_tipo_mantenimiento,
            )
            .join(d, d.c.id_dispositivo == m.c.id_dispositivo)
            .join(t, t.c.id_tipo_mantenimiento == m.c.id_tipo_mantenimiento)
        )

    async def list_maintenance_types(self) -> list[dict[str, str]]:
        t = T.tbl_tipo_mantenimiento
        async with self.db.session() as s:
            rows = (
                await s.execute(
                    select(t.c.cod_tipo_mantenimiento, t.c.desc_tipo_mantenimiento)
                    .where(t.c.es_activo.is_(True))
                    .order_by(t.c.id_tipo_mantenimiento)
                )
            ).all()
        return [{"code": r[0], "label": r[1]} for r in rows]

    async def list_maintenance(
        self, device_id: str, limit: int, offset: int
    ) -> tuple[list[dict[str, Any]], int]:
        m = T.tbl_mantenimiento
        dev = await self._dev(device_id)
        async with self.db.session() as s:
            total = (
                await s.execute(
                    select(func.count()).select_from(m).where(m.c.id_dispositivo == dev)
                )
            ).scalar_one()
            rows = (
                await s.execute(
                    self._maintenance_select()
                    .where(m.c.id_dispositivo == dev)
                    .order_by(m.c.fecha_realizado.desc(), m.c.id_mantenimiento.desc())
                    .limit(limit)
                    .offset(offset)
                )
            ).all()
        return [self._maintenance_row(r) for r in rows], total

    async def get_maintenance(self, mid: int) -> dict[str, Any] | None:
        async with self.db.session() as s:
            r = (
                await s.execute(
                    self._maintenance_select().where(T.tbl_mantenimiento.c.id_mantenimiento == mid)
                )
            ).one_or_none()
        return self._maintenance_row(r) if r else None

    async def device_components(self, device_id: str) -> set[str]:
        """Sensores y actuadores inventariados del dispositivo (componentes mantenibles)."""
        dev = await self._dev(device_id)
        async with self.db.session() as s:
            sensors = (
                await s.execute(
                    select(T.tbl_sensor.c.cod_sensor).where(T.tbl_sensor.c.id_dispositivo == dev)
                )
            ).scalars()
            out = set(sensors)
            actuators = (
                await s.execute(
                    select(T.tbl_actuador.c.cod_actuador).where(
                        T.tbl_actuador.c.id_dispositivo == dev
                    )
                )
            ).scalars()
            out |= set(actuators)
        return out

    async def count_maintenance_since(self, registrant: str, since: datetime) -> int:
        m = T.tbl_mantenimiento
        async with self.db.session() as s:
            return (
                await s.execute(
                    select(func.count())
                    .select_from(m)
                    .where(m.c.desc_registrante == registrant, m.c.fecha_registro > since)
                )
            ).scalar_one()

    async def add_maintenance(
        self,
        device_id: str,
        type_code: str,
        component: str | None,
        detail: str,
        performed_at: datetime,
        registrant: str,
        role: str | None,
    ) -> dict[str, Any]:
        dev = await self._dev(device_id)
        m = T.tbl_mantenimiento
        async with self.db.session() as s:
            res = await s.execute(
                m.insert().values(
                    id_dispositivo=dev,
                    id_tipo_mantenimiento=cid("tbl_tipo_mantenimiento", type_code),
                    cod_componente=component,
                    desc_detalle=detail,
                    fecha_realizado=performed_at,
                    fecha_registro=utcnow(),
                    desc_registrante=registrant,
                )
            )
            mid = res.inserted_primary_key[0]
            await s.execute(
                T.tbl_auditoria.insert().values(
                    fecha_evento=utcnow(),
                    desc_actor=registrant,
                    id_rol=cid("tbl_rol", role) if role in CATALOG_IDS["tbl_rol"] else None,
                    id_tipo_accion_auditoria=cid("tbl_tipo_accion_auditoria", "maintenance.create"),
                    id_dispositivo=dev,
                    cod_objetivo=f"maintenance:{mid}",
                    detalle={"tipo": type_code, "componente": component},
                )
            )
        row = await self.get_maintenance(mid)
        assert row is not None
        return row

    async def void_maintenance(
        self, mid: int, reason: str, actor: str, role: str | None
    ) -> dict[str, Any]:
        m = T.tbl_mantenimiento
        now = utcnow()
        async with self.db.session() as s:
            dev = (
                await s.execute(select(m.c.id_dispositivo).where(m.c.id_mantenimiento == mid))
            ).scalar_one()
            await s.execute(
                update(m)
                .where(m.c.id_mantenimiento == mid, m.c.es_anulado.is_(False))
                .values(
                    es_anulado=True,
                    fecha_anulacion=now,
                    desc_anulador=actor,
                    desc_motivo_anulacion=reason,
                )
            )
            await s.execute(
                T.tbl_auditoria.insert().values(
                    fecha_evento=now,
                    desc_actor=actor,
                    id_rol=cid("tbl_rol", role) if role in CATALOG_IDS["tbl_rol"] else None,
                    id_tipo_accion_auditoria=cid("tbl_tipo_accion_auditoria", "maintenance.void"),
                    id_dispositivo=dev,
                    cod_objetivo=f"maintenance:{mid}",
                    detalle={"motivo": reason},
                )
            )
        row = await self.get_maintenance(mid)
        assert row is not None
        return row

    async def list_audit(self, limit: int, offset: int) -> tuple[list[dict[str, Any]], int]:
        a, r, ac = T.tbl_auditoria, T.tbl_rol, T.tbl_tipo_accion_auditoria
        async with self.db.session() as s:
            total = (await s.execute(select(func.count()).select_from(a))).scalar_one()
            rows = (
                await s.execute(
                    select(a, r.c.cod_rol, ac.c.cod_tipo_accion_auditoria)
                    .join(ac, ac.c.id_tipo_accion_auditoria == a.c.id_tipo_accion_auditoria)
                    .outerjoin(r, r.c.id_rol == a.c.id_rol)
                    .order_by(a.c.fecha_evento.desc(), a.c.id_auditoria.desc())
                    .limit(limit)
                    .offset(offset)
                )
            ).all()
        out = []
        for x in rows:
            ttype, _, tid = (x.cod_objetivo or "").partition(":")
            out.append(
                {
                    "id": str(x.id_auditoria),
                    "at": x.fecha_evento,
                    "actor": x.desc_actor,
                    "role": x.cod_rol,
                    "action": x.cod_tipo_accion_auditoria,
                    "target_type": ttype or None,
                    "target_id": tid or None,
                    "details": x.detalle,
                }
            )
        return out, int(total)

    # ------------------------------------------------------------------ outbox
    async def outbox_enqueue(self, kind: str, dedupe_key: str, payload: dict[str, Any]) -> bool:
        now = utcnow()
        q = T.tbl_cola_sincronizacion
        async with self.db.session() as s:
            res = await s.execute(
                sqlite_insert(q)
                .values(
                    cod_tipo=kind,
                    cod_clave_dedup=dedupe_key,
                    payload=payload,
                    fecha_creacion=now,
                    fecha_proximo_intento=now,
                    num_intentos=0,
                    cod_estado="pendiente",
                )
                .on_conflict_do_nothing(index_elements=["cod_clave_dedup"])
            )
            return (res.rowcount or 0) > 0

    async def outbox_due(self, now: datetime, limit: int) -> list[dict[str, Any]]:
        q = T.tbl_cola_sincronizacion
        async with self.db.session() as s:
            rows = (
                await s.execute(
                    select(q)
                    .where(q.c.cod_estado == "pendiente", q.c.fecha_proximo_intento <= now)
                    .order_by(q.c.id_cola)
                    .limit(limit)
                )
            ).all()
        return [
            {
                "id": r.id_cola,
                "kind": r.cod_tipo,
                "key": r.cod_clave_dedup,
                "payload": r.payload,
                "attempts": r.num_intentos,
            }
            for r in rows
        ]

    async def outbox_done(self, ids: list[int]) -> None:
        if not ids:
            return
        q = T.tbl_cola_sincronizacion
        async with self.db.session() as s:
            await s.execute(delete(q).where(q.c.id_cola.in_(ids)))

    async def outbox_failed(
        self, ids: list[int], error: str, next_attempt_at: datetime, dead: bool = False
    ) -> None:
        if not ids:
            return
        q = T.tbl_cola_sincronizacion
        async with self.db.session() as s:
            await s.execute(
                update(q)
                .where(q.c.id_cola.in_(ids))
                .values(
                    num_intentos=q.c.num_intentos + 1,
                    desc_ultimo_error=error[:500],
                    fecha_proximo_intento=next_attempt_at,
                    cod_estado="muerto" if dead else "pendiente",
                )
            )

    async def outbox_stats(self) -> dict[str, Any]:
        q = T.tbl_cola_sincronizacion
        async with self.db.session() as s:
            rows = (
                await s.execute(
                    select(q.c.cod_estado, func.count(), func.min(q.c.fecha_creacion)).group_by(
                        q.c.cod_estado
                    )
                )
            ).all()
            last_err = (
                await s.execute(
                    select(q.c.desc_ultimo_error)
                    .where(q.c.desc_ultimo_error.is_not(None))
                    .order_by(q.c.id_cola.desc())
                    .limit(1)
                )
            ).scalar_one_or_none()
        by = {st: (n, oldest) for st, n, oldest in rows}
        oldest = by.get("pendiente", (0, None))[1]
        return {
            "pending": by.get("pendiente", (0, None))[0],
            "dead": by.get("muerto", (0, None))[0],
            "oldest_pending_at": ensure_utc(oldest) if oldest else None,
            "last_error": last_err,
        }

    async def outbox_trim(self, max_rows: int) -> int:
        """Si la cola supera el máximo, descarta primero la telemetría más antigua."""
        q = T.tbl_cola_sincronizacion
        async with self.db.session() as s:
            total = (await s.execute(select(func.count()).select_from(q))).scalar_one()
            if total <= max_rows:
                return 0
            ids = (
                (
                    await s.execute(
                        select(q.c.id_cola)
                        .where(q.c.cod_tipo == "telemetry")
                        .order_by(q.c.id_cola)
                        .limit(total - max_rows)
                    )
                )
                .scalars()
                .all()
            )
            if ids:
                await s.execute(delete(q).where(q.c.id_cola.in_(ids)))
            return len(ids)
