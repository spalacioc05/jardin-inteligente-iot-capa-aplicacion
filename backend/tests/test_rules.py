import pytest

from app.domain.models import Indicator, Mode, Reason
from app.domain.rules import (
    DistanceStatus,
    PumpContext,
    adc_to_percent,
    auto_light_should_run,
    classify_distance,
    pump_start_blockers,
    tank_indicator,
)


@pytest.mark.parametrize(
    ("dist", "indicator", "buzzer", "status"),
    [
        (2.0, Indicator.VERDE, False, DistanceStatus.SEGURO),
        (3.99, Indicator.VERDE, False, DistanceStatus.SEGURO),
        (4.0, Indicator.AMARILLO, False, DistanceStatus.ADVERTENCIA),  # igual a 4 cm
        (5.0, Indicator.AMARILLO, False, DistanceStatus.ADVERTENCIA),  # igual a 5 cm
        (5.01, Indicator.ROJO, True, DistanceStatus.EMERGENCIA),  # mayor a 5 cm
        (120.0, Indicator.ROJO, True, DistanceStatus.EMERGENCIA),
        (None, Indicator.ROJO, True, DistanceStatus.INVALIDA),  # fallo del sensor
        (1.9, Indicator.ROJO, True, DistanceStatus.INVALIDA),  # bajo el rango válido
        (400.1, Indicator.ROJO, True, DistanceStatus.INVALIDA),
    ],
)
def test_tank_indicator(dist, indicator, buzzer, status):
    assert classify_distance(dist) is status
    assert tank_indicator(dist) == (indicator, buzzer)


def ctx(**kw):
    base = dict(distance_cm=3.0, soil_pct=30.0, soil_threshold_pct=50.0)
    base.update(kw)
    return PumpContext(**base)


def test_pump_auto_allowed_when_dry_and_tank_safe():
    assert pump_start_blockers(ctx(soil_pct=35.2), manual=False) == []
    assert pump_start_blockers(ctx(soil_pct=49.9), manual=False) == []


def test_pump_blocked_when_soil_equals_threshold():
    assert pump_start_blockers(ctx(soil_pct=50.0), manual=False) == [Reason.SUELO_HUMEDO]


@pytest.mark.parametrize(
    ("dist", "reason"),
    [
        (4.0, Reason.NIVEL_TANQUE_INSUFICIENTE),
        (5.0, Reason.NIVEL_TANQUE_INSUFICIENTE),
        (5.5, Reason.EMERGENCIA_TANQUE),
        (None, Reason.SENSOR_DISTANCIA_INVALIDO),
    ],
)
def test_pump_blocked_by_tank(dist, reason):
    assert reason in pump_start_blockers(ctx(distance_cm=dist), manual=False)
    # el control manual NO puede ignorar la protección del tanque (regla 11)
    assert reason in pump_start_blockers(ctx(distance_cm=dist, pump_mode=Mode.MANUAL), manual=True)


def test_invalid_soil_is_never_zero():
    assert Reason.SENSOR_SUELO_INVALIDO in pump_start_blockers(ctx(soil_pct=None), manual=False)


def test_manual_requires_manual_mode_and_respects_rest():
    b = pump_start_blockers(ctx(pump_mode=Mode.AUTO), manual=True)
    assert Reason.MODO_AUTOMATICO_ACTIVO in b
    b = pump_start_blockers(ctx(pump_mode=Mode.MANUAL, rest_remaining_s=2), manual=True)
    assert b == [Reason.REPOSO_OBLIGATORIO]


@pytest.mark.parametrize(
    ("light", "thr", "expected"),
    [(3.0, 3.0, True), (2.9, 3.0, True), (3.1, 3.0, False), (None, 3.0, False)],
)
def test_light_auto_rule(light, thr, expected):
    assert auto_light_should_run(light, thr) is expected


def test_adc_calibration_endpoints():
    assert adc_to_percent(4095) == 0.0
    assert adc_to_percent(2100) == 100.0
    assert adc_to_percent(5000) == 0.0
