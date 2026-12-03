"""Pipeline de ingesta: validación → deduplicación → eventos → persistencia → difusión.

Fuente (adaptador) → `handle_telemetry` → SQLite (consolidada) → Publisher (WS / cola cloud).
"""

from __future__ import annotations

import json
import logging
from collections import OrderedDict
from datetime import datetime, timedelta
from typing import Any

from pydantic import ValidationError

from app.application.ports import Publisher
from app.domain import constants as C
from app.domain.catalog import MessageState, MessageType, QualityErrorType
from app.domain.events import derive_events
from app.domain.models import (
    Connection,
    DeviceInfo,
    DeviceStatus,
    Event,
    EventType,
    Quality,
    QualityError,
    Reason,
    Severity,
    Telemetry,
    TelemetryIn,
    TimestampSource,
    utcnow,
)
from app.domain.rules import PumpContext, pump_start_blockers
from app.infrastructure.persistence.repository import LatestRecord, Repository, SessionRef

log = logging.getLogger(__name__)

_DEDUPE_CACHE = 2048
_INVALID_LOG_EVERY_S = 10.0  # limita el registro de mensajes inválidos repetidos
SYNTHETIC_SESSION_PREFIX = (
    "adp-"  # sesión sintetizada por un adaptador (el dispositivo no la envía)
)


def _jsonable(payload: Any) -> Any:
    return json.loads(json.dumps(payload, default=str))


class IngestResult:
    __slots__ = ("duplicate", "invalid", "out_of_order", "persisted", "telemetry")

    def __init__(
        self, telemetry=None, persisted=False, duplicate=False, invalid=None, out_of_order=False
    ):
        self.telemetry: Telemetry | None = telemetry
        self.persisted = persisted
        self.duplicate = duplicate
        self.out_of_order = out_of_order
        self.invalid: str | None = invalid


class IngestService:
    def __init__(
        self,
        repo: Repository,
        publisher: Publisher,
        *,
        persist_interval_s: int = 10,
        offline_after_s: float = 15.0,
    ) -> None:
        self.repo = repo
        self.publisher = publisher
        self.persist_interval = timedelta(seconds=persist_interval_s)
        self.offline_after_s = offline_after_s
        self.devices: dict[str, DeviceInfo] = {}
        self._latest: dict[str, LatestRecord] = {}
        self._last_persisted: dict[str, tuple[datetime, tuple]] = {}
        self._seen: dict[str, OrderedDict[tuple[int, int], None]] = {}
        self._sessions: dict[tuple[str, str], SessionRef] = {}
        self._order: dict[str, tuple[int, int] | None] = {}  # (num_orden_sesion, secuencia)
        self._dup_logged: OrderedDict[tuple[str, int, int], None] = OrderedDict()
        self._invalid_logged_at: dict[str, datetime] = {}
        self._pump_started: dict[str, datetime | None] = {}
        self.config_observer = None  # callback(device_id, version) fijado por ConfigService
        self.on_online = None  # callback(device_id) cuando el dispositivo vuelve a estar online
        self.thresholds: dict[str, float] = {}  # umbral de suelo aplicado/deseado por dispositivo
        self.intervals: dict[str, int] = {}  # intervalo de telemetría configurado (s)

    # ------------------------------------------------------------------ registro
    async def register_device(self, info: DeviceInfo) -> None:
        await self.repo.upsert_device(info)
        self.devices[info.id] = info
        await self.repo.ensure_latest(info.id)
        rec = await self.repo.get_latest(info.id)
        if rec is None:  # pragma: no cover - ensure_latest garantiza la fila
            rec = LatestRecord(info.id, None, Connection.UNKNOWN, None, None, None)
        # tras un reinicio no se conoce el estado real del enlace hasta recibir datos nuevos
        rec.connection = Connection.UNKNOWN
        self._latest[info.id] = rec
        self._order[info.id] = (
            (rec.num_orden_sesion, rec.num_secuencia or 0)
            if rec.num_orden_sesion is not None
            else None
        )

    def latest(self, device_id: str) -> LatestRecord | None:
        return self._latest.get(device_id)

    # ------------------------------------------------------------------ crudo / calidad
    async def record_raw(
        self,
        device_id: str,
        type_: MessageType,
        payload: Any,
        state: MessageState = MessageState.PROCESADO,
    ) -> int | None:
        """Guarda el mensaje original inmutable (confirmaciones, eventos y estados de config)."""
        info = self.devices.get(device_id)
        if info is None:
            return None
        return await self.repo.insert_raw(
            device_id=device_id,
            declared=device_id,
            type_=type_,
            adapter=info.adapter,
            state=state,
            simulated=info.simulated,
            payload=_jsonable(payload),
            received_at=utcnow(),
        )

    async def _record_quality(self, q: QualityError, raw_id: int | None) -> None:
        if await self.repo.insert_quality_error(q, raw_id):
            await self.publisher.quality(q)

    async def _session(self, device_id: str, cod: str, at: datetime) -> SessionRef:
        ref = self._sessions.get((device_id, cod))
        if ref is None:
            ref = await self.repo.get_or_create_session(
                device_id, cod, synthetic=cod.startswith(SYNTHETIC_SESSION_PREFIX), at=at
            )
            self._sessions[(device_id, cod)] = ref
        return ref

    async def _reject(
        self,
        info: DeviceInfo | None,
        declared: str,
        payload: Any,
        now: datetime,
        tipo: QualityErrorType,
        detail: str,
    ) -> IngestResult:
        """Registra el mensaje rechazado (crudo + error de calidad), con límite de frecuencia."""
        last = self._invalid_logged_at.get(declared)
        if last is None or (now - last).total_seconds() >= _INVALID_LOG_EVERY_S:
            self._invalid_logged_at[declared] = now
            raw_id = await self.repo.insert_raw(
                device_id=info.id if info else None,
                declared=declared,
                type_=MessageType.TELEMETRIA,
                adapter=info.adapter if info else self._unknown_adapter(),
                state=MessageState.RECHAZADO,
                simulated=info.simulated if info else False,
                payload=_jsonable(payload),
                received_at=now,
            )
            await self._record_quality(
                QualityError(
                    device_id=info.id if info else None,
                    tipo=tipo.value,
                    detalle=detail,
                    cod_dedup=f"{tipo.value}:{raw_id}",
                    simulated=info.simulated if info else False,
                    detected_at=now,
                ),
                raw_id,
            )
        return IngestResult(invalid=detail)

    @staticmethod
    def _unknown_adapter():
        from app.domain.models import AdapterKind

        return AdapterKind.NONE

    async def _quality_errors(self, t: Telemetry, raw_id: int | None) -> None:
        """Lecturas descartadas (fuera de rango) y sensores en fallo, con su valor original."""
        if t.timestamp_source is TimestampSource.RELOJ_NO_CONFIABLE:
            await self._record_quality(
                QualityError(
                    device_id=t.device_id,
                    tipo=QualityErrorType.RELOJ_NO_CONFIABLE.value,
                    detalle=(
                        "El dispositivo informó una hora de medición inverosímil o sin zona horaria "
                        "(reloj sin sincronizar); se guardó SIN fecha de medición y se usa la de recepción "
                        "sólo como referencia."
                    ),
                    cod_dedup=f"{QualityErrorType.RELOJ_NO_CONFIABLE.value}:{t.message_key}",
                    simulated=t.simulated,
                    detected_at=t.received_at,
                ),
                raw_id,
            )
        for sensor, original in t.descartadas.items():
            await self._record_quality(
                QualityError(
                    device_id=t.device_id,
                    tipo=QualityErrorType.FUERA_DE_RANGO.value,
                    sensor=sensor,
                    detalle=f"Lectura de {sensor} fuera del rango físico; se almacenó como ausente (nunca 0).",
                    valor_original=original,
                    cod_dedup=f"{QualityErrorType.FUERA_DE_RANGO.value}:{t.message_key}:{sensor}",
                    simulated=t.simulated,
                    detected_at=t.received_at,
                ),
                raw_id,
            )
        for sensor, q in t.calidad.items():
            if q is Quality.INVALIDA and sensor not in t.descartadas:
                await self._record_quality(
                    QualityError(
                        device_id=t.device_id,
                        tipo=QualityErrorType.SENSOR_FALLO.value,
                        sensor=sensor,
                        detalle=f"El dispositivo reporta lectura inválida del sensor {sensor}.",
                        cod_dedup=f"{QualityErrorType.SENSOR_FALLO.value}:{t.message_key}:{sensor}",
                        simulated=t.simulated,
                        detected_at=t.received_at,
                    ),
                    raw_id,
                )

    async def _duplicate(self, t: Telemetry, session: SessionRef, payload: Any) -> IngestResult:
        """Duplicado descartado: se registra una vez (crudo DUPLICADO + error de calidad)."""
        key = (t.device_id, session.id, t.secuencia)
        if key not in self._dup_logged:
            self._dup_logged[key] = None
            if len(self._dup_logged) > _DEDUPE_CACHE:
                self._dup_logged.popitem(last=False)
            raw_id = await self.repo.insert_raw(
                device_id=t.device_id,
                declared=t.device_id,
                type_=MessageType.TELEMETRIA,
                adapter=t.source,
                state=MessageState.DUPLICADO,
                simulated=t.simulated,
                payload=_jsonable(payload),
                received_at=t.received_at,
                session_cod=t.sesion_arranque,
                seq=t.secuencia,
            )
            await self._record_quality(
                QualityError(
                    device_id=t.device_id,
                    tipo=QualityErrorType.DUPLICADO.value,
                    detalle=f"Mensaje duplicado {t.message_key}; se descartó sin efectos.",
                    cod_dedup=f"{QualityErrorType.DUPLICADO.value}:{t.message_key}",
                    simulated=t.simulated,
                    detected_at=t.received_at,
                ),
                raw_id,
            )
        return IngestResult(t, duplicate=True)

    # ------------------------------------------------------------------ telemetría
    async def handle_telemetry(self, device_id: str, raw: dict | TelemetryIn) -> IngestResult:
        now = utcnow()
        payload = raw.model_dump(mode="json") if isinstance(raw, TelemetryIn) else dict(raw)
        info = self.devices.get(device_id)
        if info is None:
            return await self._reject(
                None, device_id, payload, now, QualityErrorType.DISPOSITIVO_NO_REGISTRADO,
                "dispositivo no registrado",
            )  # fmt: skip
        try:
            payload.setdefault("device_id", device_id)
            if payload["device_id"] != device_id:
                return await self._reject(
                    info, device_id, payload, now, QualityErrorType.ESQUEMA_INVALIDO,
                    f"device_id '{payload['device_id']}' no coincide",
                )  # fmt: skip
            tin = TelemetryIn.model_validate(payload)
        except ValidationError as exc:
            log.warning("telemetría inválida de %s: %s", device_id, exc.error_count())
            return await self._reject(
                info, device_id, payload, now, QualityErrorType.ESQUEMA_INVALIDO,
                f"{exc.error_count()} errores de validación",
            )  # fmt: skip

        t = Telemetry.model_validate(
            {
                **tin.model_dump(),
                "received_at": now,
                "source": info.adapter,
                "simulated": info.simulated,
            },
            context={"trusted_timestamp": True},  # `tin` ya clasificó la hora del dispositivo
        )
        t.descartadas = dict(tin.descartadas)
        t.raw_payload = _jsonable(payload)
        session = await self._session(device_id, t.sesion_arranque, now)
        key = (session.id, t.secuencia)

        # deduplicación rápida en memoria (la garantía fuerte es el índice único en BD)
        seen = self._seen.setdefault(device_id, OrderedDict())
        if key in seen:
            return await self._duplicate(t, session, payload)
        seen[key] = None
        if len(seen) > _DEDUPE_CACHE:
            seen.popitem(last=False)

        rec = self._latest[device_id]
        prev = rec.telemetry
        order = (session.orden, t.secuencia)
        prev_order = self._order.get(device_id)
        is_newer = prev_order is None or order > prev_order
        was_online = rec.connection is Connection.ONLINE

        # persistencia consolidada: 1 fila / intervalo, o ante cambios de estado relevantes
        sig = (t.bomba, t.iluminacion, t.indicador, t.buzzer, t.modo_bomba, t.modo_iluminacion)
        last = self._last_persisted.get(device_id)
        should_persist = (
            last is None or sig != last[1] or abs(t.reference_at - last[0]) >= self.persist_interval
        )
        if should_persist and await self.repo.telemetry_exists(device_id, session.id, t.secuencia):
            return await self._duplicate(t, session, payload)  # visto antes de un reinicio

        raw_id: int | None = None
        persisted = False
        if should_persist or not is_newer:
            raw_id = await self.repo.insert_raw(
                device_id=device_id,
                declared=device_id,
                type_=MessageType.TELEMETRIA,
                adapter=info.adapter,
                state=MessageState.PROCESADO,
                simulated=info.simulated,
                payload=_jsonable(payload),
                received_at=now,
                session_cod=t.sesion_arranque,
                seq=t.secuencia,
            )
        if should_persist:
            t.processed_at = utcnow()
            persisted = await self.repo.insert_telemetry(t, session.id, raw_id)
            if not persisted:
                return IngestResult(t, duplicate=True)  # el índice único detectó el duplicado
            self._last_persisted[device_id] = (t.reference_at, sig)
            await self.repo.touch_session(session.id, now)
            await self._quality_errors(t, raw_id)

        out_of_order = False
        events: list[Event] = []
        if is_newer:
            events = derive_events(prev, t)
            self._track_pump(device_id, prev, t, events)
            if not was_online:
                events.append(
                    self._conn_event(
                        info,
                        EventType.DEVICE_ONLINE,
                        Severity.INFO,
                        "Dispositivo en línea.",
                        t.reference_at,
                    )
                )
            t.processed_at = utcnow()
            snapshot = LatestRecord(
                device_id,
                t,
                Connection.ONLINE,
                None,
                now,
                t.recorded_at,
                session.orden,
                t.secuencia,
            )
            if await self.repo.advance_latest(snapshot, t, session):
                rec.telemetry = t
                rec.connection = Connection.ONLINE
                rec.connection_reason = None
                rec.last_measurement_at = t.recorded_at
                rec.last_seen_at = now
                self._order[device_id] = order
            else:  # otra escritura más reciente ganó la carrera: se trata como tardío
                is_newer = False
                events = []
        if not is_newer:
            out_of_order = True
            rec.last_seen_at = now
            await self._record_quality(
                QualityError(
                    device_id=device_id,
                    tipo=QualityErrorType.FUERA_DE_ORDEN.value,
                    detalle=(
                        f"Mensaje {t.message_key} anterior al último estado conocido; "
                        "no reemplaza el estado actual."
                    ),
                    cod_dedup=f"{QualityErrorType.FUERA_DE_ORDEN.value}:{t.message_key}",
                    simulated=t.simulated,
                    detected_at=now,
                ),
                raw_id,
            )

        for e in events:
            if await self.repo.insert_event(e):
                await self.publisher.event(e)
        await self.publisher.telemetry(t, persisted)
        if is_newer:
            await self.publisher.status(self.build_status(device_id).model_dump(mode="json"))
        if is_newer and self.config_observer and t.config_version is not None:
            await self.config_observer(device_id, t.config_version)
        if is_newer and self.on_online and not was_online:
            await self.on_online(device_id)
        return IngestResult(t, persisted=persisted, out_of_order=out_of_order)

    def _track_pump(
        self, device_id: str, prev: Telemetry | None, cur: Telemetry, events: list[Event]
    ) -> None:
        if cur.bomba and (prev is None or not prev.bomba):
            self._pump_started[device_id] = cur.reference_at
        elif not cur.bomba and prev is not None and prev.bomba:
            started = self._pump_started.get(device_id)
            self._pump_started[device_id] = None
            if started is not None:
                dur = max(0.0, (cur.reference_at - started).total_seconds())
                for e in events:
                    if e.type is EventType.PUMP_STOP:
                        e.details["duration_s"] = round(dur)
                        e.details["duracion_estimada"] = True  # derivada de marcas de tiempo

    # ------------------------------------------------------------------ eventos del dispositivo
    async def handle_event(self, device_id: str, event: Event) -> None:
        info = self.devices.get(device_id)
        if info is None:
            return
        event.simulated = info.simulated
        event.source = info.adapter
        if await self.repo.insert_event(event):
            await self.publisher.event(event)

    async def system_event(
        self, device_id: str, type_: EventType, severity: Severity, message: str, **details
    ) -> None:
        info = self.devices.get(device_id)
        if info is None:
            return
        e = Event(
            device_id=device_id,
            type=type_,
            severity=severity,
            message=message,
            details=details,
            simulated=info.simulated,
            source=info.adapter,
        )
        if await self.repo.insert_event(e):
            await self.publisher.event(e)

    def _conn_event(self, info, type_, severity, message, at: datetime | None = None, **details):
        now = utcnow()
        return Event(
            event_uid=f"{info.id}:{type_.value}:{now.isoformat()}",
            device_id=info.id,
            type=type_,
            severity=severity,
            message=message,
            details=details,
            occurred_at=at or now,
            received_at=now,
            simulated=info.simulated,
            source=info.adapter,
        )

    # ------------------------------------------------------------------ conectividad
    async def set_connectivity(self, device_id: str, connected: bool, reason: str | None) -> None:
        info = self.devices.get(device_id)
        rec = self._latest.get(device_id)
        if info is None or rec is None:
            return
        target = Connection.ONLINE if connected else Connection.OFFLINE
        if rec.connection is target:
            return
        # "ONLINE" sólo se declara con datos reales; un enlace abierto sin telemetría = UNKNOWN
        if connected and rec.connection is Connection.UNKNOWN:
            return
        was = rec.connection
        rec.connection = target
        rec.connection_reason = reason
        await self.repo.save_connection(rec)
        if target is Connection.OFFLINE:
            e = self._conn_event(
                info,
                EventType.DEVICE_OFFLINE,
                Severity.WARNING,
                f"Dispositivo desconectado{': ' + reason if reason else '.'}",
            )
        else:
            e = self._conn_event(
                info, EventType.DEVICE_ONLINE, Severity.INFO, "Dispositivo reconectado."
            )
        if await self.repo.insert_event(e):
            await self.publisher.event(e)
        await self.publisher.status(self.build_status(device_id).model_dump(mode="json"))
        if target is Connection.ONLINE and was is not Connection.ONLINE and self.on_online:
            await self.on_online(device_id)

    async def check_staleness(self, device_id: str) -> None:
        rec = self._latest.get(device_id)
        if rec is None or rec.connection is not Connection.ONLINE or rec.last_seen_at is None:
            return
        limit = max(self.offline_after_s, 3.0 * self.intervals.get(device_id, 5))
        if (utcnow() - rec.last_seen_at).total_seconds() > limit:
            await self.set_connectivity(
                device_id, False, f"sin mensajes desde hace más de {int(limit)} s"
            )

    # ------------------------------------------------------------------ estado
    def pump_lockouts(self, device_id: str) -> list[Reason]:
        rec = self._latest.get(device_id)
        if rec is None or rec.telemetry is None:
            return [Reason.ESTADO_DESCONOCIDO]
        if rec.connection is not Connection.ONLINE:
            return [Reason.DISPOSITIVO_DESCONECTADO]
        t = rec.telemetry
        ctx = PumpContext(
            distance_cm=t.distancia_tanque_cm,
            soil_pct=t.humedad_suelo,
            soil_threshold_pct=self.thresholds.get(device_id, C.DEFAULT_SOIL_THRESHOLD_PCT),
            rest_remaining_s=1.0 if t.bloqueo_tiempo else 0.0,
            pump_on=t.bomba,
            pump_mode=t.modo_bomba,
        )
        return pump_start_blockers(ctx, manual=False)

    def build_status(self, device_id: str, scenario: str | None = None) -> DeviceStatus:
        info = self.devices[device_id]
        rec = self._latest.get(device_id)
        t = rec.telemetry if rec else None
        stale = bool(
            rec
            and rec.last_seen_at
            and (utcnow() - rec.last_seen_at).total_seconds() > self.offline_after_s
        )
        return DeviceStatus(
            device_id=device_id,
            name=info.name,
            adapter=info.adapter,
            simulated=info.simulated,
            connection=rec.connection if rec else Connection.UNKNOWN,
            connection_reason=rec.connection_reason if rec else None,
            last_seen_at=rec.last_seen_at if rec else None,
            last_measurement_at=rec.last_measurement_at if rec else None,
            last_reference_at=t.reference_at if t else None,
            last_timestamp_source=t.timestamp_source if t else None,
            telemetry=t,
            lockouts=self.pump_lockouts(device_id),
            scenario=scenario,
            sensor_status=dict(t.calidad) if t else {},
            stale=stale,
        )
