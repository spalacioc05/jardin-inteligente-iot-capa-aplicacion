"""Reglas de seguridad puras (sin E/S) del firmware vigente.

Son la referencia ejecutable de las reglas obligatorias. El backend las usa para
validar solicitudes (defensa en profundidad) y el simulador para emular el firmware.
La ESP32 conserva la autoridad final: estas reglas NO sustituyen las del firmware.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from enum import StrEnum

from app.domain import constants as C
from app.domain.models import Indicator, Mode, Reason


class DistanceStatus(StrEnum):
    SEGURO = "SEGURO"  # 2 <= d < 4
    ADVERTENCIA = "ADVERTENCIA"  # 4 <= d <= 5
    EMERGENCIA = "EMERGENCIA"  # d > 5
    INVALIDA = "INVALIDA"  # None / fuera de 2..400 cm


def is_valid_distance(d: float | None) -> bool:
    return (
        d is not None
        and math.isfinite(d)
        and C.DISTANCE_MIN_VALID_CM <= d <= C.DISTANCE_MAX_VALID_CM
    )


def classify_distance(d: float | None) -> DistanceStatus:
    if not is_valid_distance(d):
        return DistanceStatus.INVALIDA
    assert d is not None
    if d < C.PUMP_CUTOFF_DISTANCE_CM:
        return DistanceStatus.SEGURO
    if d <= C.EMERGENCY_DISTANCE_CM:
        return DistanceStatus.ADVERTENCIA
    return DistanceStatus.EMERGENCIA


def tank_indicator(d: float | None) -> tuple[Indicator, bool]:
    """Devuelve (LED indicador, buzzer). Independiente de la bomba y de la iluminación."""
    status = classify_distance(d)
    if status is DistanceStatus.SEGURO:
        return Indicator.VERDE, False
    if status is DistanceStatus.ADVERTENCIA:
        return Indicator.AMARILLO, False
    return Indicator.ROJO, True


def tank_blocker(d: float | None) -> Reason | None:
    status = classify_distance(d)
    return {
        DistanceStatus.SEGURO: None,
        DistanceStatus.ADVERTENCIA: Reason.NIVEL_TANQUE_INSUFICIENTE,
        DistanceStatus.EMERGENCIA: Reason.EMERGENCIA_TANQUE,
        DistanceStatus.INVALIDA: Reason.SENSOR_DISTANCIA_INVALIDO,
    }[status]


def adc_to_percent(adc: float, dry: int = C.SOIL_DRY_ADC, wet: int = C.SOIL_WET_ADC) -> float:
    """Porcentaje relativo calibrado (no es humedad volumétrica). Suelo seco = 0 %."""
    pct = (dry - adc) / (dry - wet) * 100.0
    return max(0.0, min(100.0, pct))


def percent_to_adc(pct: float, dry: int = C.SOIL_DRY_ADC, wet: int = C.SOIL_WET_ADC) -> int:
    return round(dry - (max(0.0, min(100.0, pct)) / 100.0) * (dry - wet))


@dataclass(frozen=True)
class PumpContext:
    distance_cm: float | None
    soil_pct: float | None
    soil_threshold_pct: float
    rest_remaining_s: float = 0.0
    pump_on: bool = False
    pump_mode: Mode | None = None  # None = el dispositivo no reporta el modo


def pump_start_blockers(ctx: PumpContext, *, manual: bool) -> list[Reason]:
    """Condiciones que impiden ARRANCAR la bomba (automática o manual).

    Reglas 1, 2, 10 y 11: el control manual no ignora tanque, humedad ni reposo.
    """
    blockers: list[Reason] = []
    tank = tank_blocker(ctx.distance_cm)
    if tank is not None:
        blockers.append(tank)
    if ctx.soil_pct is None or not math.isfinite(ctx.soil_pct):
        blockers.append(Reason.SENSOR_SUELO_INVALIDO)
    elif ctx.soil_pct >= ctx.soil_threshold_pct:
        blockers.append(Reason.SUELO_HUMEDO)
    if ctx.rest_remaining_s > 0:
        blockers.append(Reason.REPOSO_OBLIGATORIO)
    if manual:
        if ctx.pump_mode is Mode.AUTO:
            blockers.append(Reason.MODO_AUTOMATICO_ACTIVO)
        if ctx.pump_on:
            blockers.append(Reason.BOMBA_YA_ACTIVA)
    return blockers


def pump_stop_reason(ctx: PumpContext) -> Reason | None:
    """Condiciones inseguras que obligan a DETENER una bomba en marcha (cualquier modo)."""
    tank = tank_blocker(ctx.distance_cm)
    if tank is not None:
        return tank
    if ctx.soil_pct is None:
        return Reason.SENSOR_SUELO_INVALIDO
    if ctx.soil_pct >= ctx.soil_threshold_pct:
        return Reason.SUELO_HUMEDO
    return None


def auto_light_should_run(light_pct: float | None, threshold_pct: float) -> bool:
    """Regla 8: iluminación ON cuando luz <= umbral. Sin lectura válida permanece apagada."""
    if light_pct is None or not math.isfinite(light_pct):
        return False
    return light_pct <= threshold_pct
