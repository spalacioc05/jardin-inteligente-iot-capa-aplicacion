"""Analítica histórica: resumen, series agregadas y exportación CSV por bloques."""

from __future__ import annotations

import csv
import io
from collections.abc import AsyncIterator
from datetime import datetime, timedelta
from typing import Any

from app.domain import constants as C
from app.domain.models import utcnow
from app.infrastructure.persistence.repository import TELEMETRY_VARIABLES, Repository

UNITS = {
    "humedad_suelo": "%",
    "distancia_tanque_cm": "cm",
    "temperatura_ambiente": "°C",
    "humedad_ambiente": "%",
    "iluminacion_pct": "%",
}
BUCKETS_S = [10, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400, 21600, 43200, 86400]
MAX_EXPORT_ROWS = 200_000
MAX_SERIES_POINTS = 5000  # mismo tope que fn_agregar_telemetria en Supabase


class TooManyBuckets(ValueError):
    """El intervalo pedido produciría más puntos que el máximo permitido."""

    def __init__(self, n: int, min_bucket_s: int) -> None:
        super().__init__(
            f"El intervalo pedido produciría {n} puntos (máximo {MAX_SERIES_POINTS}): "
            f"use un intervalo de al menos {min_bucket_s} s."
        )
        self.min_bucket_s = min_bucket_s


def pick_bucket(start: datetime, end: datetime, max_points: int) -> int:
    span = max(1.0, (end - start).total_seconds())
    wanted = span / max(10, max_points)
    for b in BUCKETS_S:
        if b >= wanted:
            return b
    return BUCKETS_S[-1]


class AnalyticsService:
    def __init__(self, repo: Repository) -> None:
        self.repo = repo

    @staticmethod
    def resolve_range(start: datetime | None, end: datetime | None) -> tuple[datetime, datetime]:
        end = end or utcnow()
        return (start or end - timedelta(hours=24)), end

    async def summary(
        self, device_id: str, start: datetime | None, end: datetime | None
    ) -> dict[str, Any]:
        start, end = self.resolve_range(start, end)
        stats = await self.repo.telemetry_stats(device_id, start, end)
        cycles, seconds = await self.repo.pump_usage(device_id, start, end)
        by_type = await self.repo.event_counts(device_id, start, end)
        variables = {
            name: {"unit": UNITS[name], **vals} for name, vals in stats["variables"].items()
        }
        return {
            "device_id": device_id,
            "from": start,
            "to": end,
            "rows": stats["rows"],
            "first_at": stats["first"],
            "last_at": stats["last"],
            "variables": variables,
            "pump": {
                "cycles": cycles,
                "active_seconds": seconds,
                "estimated_water_l": round(seconds * C.PUMP_NOMINAL_FLOW_L_PER_H / 3600, 2),
                "is_estimate": True,
                "note": (
                    "Estimación a partir del caudal nominal (240 L/h) y la duración derivada de "
                    "marcas de tiempo. No existe caudalímetro: no es una medición."
                ),
            },
            "events": {
                "by_type": by_type,
                "tank_emergencies": by_type.get("TANK_EMERGENCY", 0),
                "sensor_failures": by_type.get("SENSOR_FAILURE", 0),
                "rejected_commands": by_type.get("COMMAND_REJECTED", 0)
                + by_type.get("SAFETY_BLOCK", 0),
            },
        }

    async def series(
        self,
        device_id: str,
        variable: str,
        start: datetime | None,
        end: datetime | None,
        max_points: int = 300,
        bucket_s: int | None = None,
    ) -> dict[str, Any]:
        if variable not in TELEMETRY_VARIABLES:
            raise ValueError(f"variable desconocida: {variable}")
        start, end = self.resolve_range(start, end)
        if bucket_s is None:
            bucket = pick_bucket(start, end, max_points)
        else:
            bucket = max(10, bucket_s)
            span = max(1.0, (end - start).total_seconds())
            n = int(span // bucket) + 1
            if n > MAX_SERIES_POINTS:
                raise TooManyBuckets(n, int(-(-span // (MAX_SERIES_POINTS - 1))))
        points = await self.repo.telemetry_series(device_id, variable, start, end, bucket)
        return {
            "device_id": device_id,
            "variable": variable,
            "unit": UNITS[variable],
            "from": start,
            "to": end,
            "bucket_s": bucket,
            "points": points,
            "empty": not points,
        }

    async def export_csv(
        self,
        device_id: str,
        start: datetime | None,
        end: datetime | None,
        resolution_s: int | None = None,
    ) -> AsyncIterator[str]:
        start, end = self.resolve_range(start, end)
        buf = io.StringIO()
        w = csv.writer(buf, lineterminator="\n")

        def flush() -> str:
            data = buf.getvalue()
            buf.seek(0)
            buf.truncate()
            return data

        if resolution_s:
            cols = list(TELEMETRY_VARIABLES)
            w.writerow(["bucket_start_utc", "resolution_s", *[f"{c}_avg" for c in cols]])
            merged: dict[datetime, dict[str, float | None]] = {}
            for c in cols:
                for p in await self.repo.telemetry_series(device_id, c, start, end, resolution_s):
                    merged.setdefault(p["t"], {})[c] = p["avg"]
            for t in sorted(merged):
                w.writerow(
                    [t.isoformat(), resolution_s]
                    + ["" if merged[t].get(c) is None else round(merged[t][c], 3) for c in cols]
                )
            yield flush()
            return

        header = [
            "fecha_medicion_utc", "origen_fecha_medicion", "fecha_recepcion_utc",
            "fecha_procesamiento_utc", "fecha_referencia_utc", "device_id",
            "sesion_arranque", "secuencia", "source", "simulated",
            *TELEMETRY_VARIABLES, "adc_suelo", "adc_luz", "bomba", "iluminacion", "buzzer",
            "indicador", "bloqueo_tiempo", "modo_bomba", "modo_iluminacion",
        ]  # fmt: skip
        w.writerow(header)
        yield flush()
        count = 0
        async for chunk in self.repo.iter_telemetry(device_id, start, end, chunk=1000):
            for t in chunk:
                row = t.model_dump(mode="json")
                w.writerow(
                    [
                        # vacío cuando el dispositivo no informó una hora UTC fiable
                        row["recorded_at"] or "", row["timestamp_source"], row["received_at"],
                        row["processed_at"], row["reference_at"], row["device_id"], row["sesion_arranque"], row["secuencia"],
                        row["source"], row["simulated"],
                        *["" if row[c] is None else row[c] for c in TELEMETRY_VARIABLES],
                        "" if row["adc_suelo"] is None else row["adc_suelo"],
                        "" if row["adc_luz"] is None else row["adc_luz"],
                        row["bomba"], row["iluminacion"], row["buzzer"], row["indicador"] or "",
                        row["bloqueo_tiempo"], row["modo_bomba"] or "", row["modo_iluminacion"] or "",
                    ]
                )  # fmt: skip
                count += 1
                if count >= MAX_EXPORT_ROWS:
                    yield flush()
                    return
            yield flush()
