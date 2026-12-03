"""Derivación de eventos de dominio a partir de transiciones de telemetría."""

from __future__ import annotations

from app.domain.models import (
    SENSOR_LABELS,
    SENSORS,
    Event,
    EventType,
    Quality,
    Severity,
    Telemetry,
    TimestampSource,
)
from app.domain.rules import DistanceStatus, classify_distance, tank_blocker


def derive_events(prev: Telemetry | None, cur: Telemetry) -> list[Event]:
    """Compara dos telemetrías consecutivas y produce eventos con identificador determinista.

    El ``event_uid`` incluye la clave del mensaje (sesión:secuencia) para que reintentos/duplicados no dupliquen eventos.
    """
    events: list[Event] = []

    def add(t: EventType, sev: Severity, msg: str, **details) -> None:
        events.append(
            Event(
                event_uid=f"{cur.device_id}:{cur.message_key}:{t.value}:{details.get('key', '')}",
                device_id=cur.device_id,
                type=t,
                severity=sev,
                message=msg,
                details={
                    **{k: v for k, v in details.items() if k != "key"},
                    # trazabilidad: si la hora no es del dispositivo, `occurred_at` es la de recepción
                    **(
                        {}
                        if cur.timestamp_source is TimestampSource.DISPOSITIVO_UTC
                        else {"origen_fecha": cur.timestamp_source.value}
                    ),
                },
                occurred_at=cur.reference_at,
                received_at=cur.received_at,
                processed_at=cur.processed_at,
                simulated=cur.simulated,
                source=cur.source,
            )
        )

    cur_status = classify_distance(cur.distancia_tanque_cm)
    prev_status = classify_distance(prev.distancia_tanque_cm) if prev else None
    if cur_status != prev_status:
        d = cur.distancia_tanque_cm
        if cur_status is DistanceStatus.EMERGENCIA or cur_status is DistanceStatus.INVALIDA:
            add(
                EventType.TANK_EMERGENCY,
                Severity.CRITICAL,
                "Emergencia del tanque: "
                + (
                    f"distancia {d:.1f} cm (> 5 cm)."
                    if cur_status is DistanceStatus.EMERGENCIA
                    else "sin lectura válida del ultrasónico."
                ),
                distancia_cm=d,
            )
        elif cur_status is DistanceStatus.ADVERTENCIA:
            add(
                EventType.TANK_WARNING,
                Severity.WARNING,
                f"Advertencia de nivel: distancia {d:.1f} cm (4–5 cm). Bomba bloqueada.",
                distancia_cm=d,
            )
        elif prev_status is not None:
            add(
                EventType.TANK_NORMAL,
                Severity.INFO,
                "Nivel del tanque restablecido.",
                distancia_cm=d,
            )

    if prev is not None:
        for sensor in SENSORS:
            before = prev.calidad.get(sensor, Quality.SIN_DATO)
            after = cur.calidad.get(sensor, Quality.SIN_DATO)
            if before == Quality.OK and after != Quality.OK:
                add(
                    EventType.SENSOR_FAILURE,
                    Severity.CRITICAL if sensor == "distancia" else Severity.WARNING,
                    f"Fallo de sensor: {SENSOR_LABELS[sensor]} sin lectura válida.",
                    sensor=sensor,
                    key=sensor,
                )
            elif before != Quality.OK and after == Quality.OK:
                add(
                    EventType.SENSOR_RECOVERED,
                    Severity.INFO,
                    f"Sensor recuperado: {SENSOR_LABELS[sensor]}.",
                    sensor=sensor,
                    key=sensor,
                )
        if cur.bomba != prev.bomba:
            if cur.bomba:
                add(EventType.PUMP_START, Severity.INFO, "Bomba activada.", modo=cur.modo_bomba)
            else:
                add(EventType.PUMP_STOP, Severity.INFO, "Bomba detenida.")
        if cur.iluminacion != prev.iluminacion:
            add(
                EventType.LIGHT_ON if cur.iluminacion else EventType.LIGHT_OFF,
                Severity.INFO,
                "Iluminación encendida." if cur.iluminacion else "Iluminación apagada.",
                modo=cur.modo_iluminacion,
            )
        if prev.modo_bomba and cur.modo_bomba and prev.modo_bomba != cur.modo_bomba:
            add(
                EventType.MODE_CHANGE,
                Severity.INFO,
                f"Modo de bomba: {cur.modo_bomba.value.lower()}.",
                actuador="bomba",
                modo=cur.modo_bomba.value,
                key="bomba",
            )
        if (
            prev.modo_iluminacion
            and cur.modo_iluminacion
            and prev.modo_iluminacion != cur.modo_iluminacion
        ):
            add(
                EventType.MODE_CHANGE,
                Severity.INFO,
                f"Modo de iluminación: {cur.modo_iluminacion.value.lower()}.",
                actuador="iluminacion",
                modo=cur.modo_iluminacion.value,
                key="iluminacion",
            )

    # Monitor de seguridad independiente: bomba activa con tanque inseguro
    if (
        cur.bomba
        and tank_blocker(cur.distancia_tanque_cm) is not None
        and not (
            prev is not None and prev.bomba and tank_blocker(prev.distancia_tanque_cm) is not None
        )
    ):
        add(
            EventType.SAFETY_INCONSISTENCY,
            Severity.CRITICAL,
            "Inconsistencia: el dispositivo reporta bomba activa con el tanque en condición insegura.",
            distancia_cm=cur.distancia_tanque_cm,
        )
    return events
