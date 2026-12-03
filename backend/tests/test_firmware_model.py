from app.domain import constants as C
from app.domain.firmware_model import LightController, PumpController
from app.domain.models import Mode, Reason

THR = 50.0


def run(p: PumpController, t0: float, seconds: int, dist=3.0, soil=30.0):
    out, t = [], t0
    for _ in range(seconds * 10):
        t += 0.1
        out += p.step(t, dist, soil, THR)
    return out, t


def test_auto_starts_when_dry_and_safe():
    p = PumpController()
    p.step(1.0, 3.0, 30.0, THR)
    assert p.on


def test_auto_does_not_start_at_threshold_or_unsafe_tank():
    for dist, soil in [
        (3.0, 50.0),
        (4.0, 30.0),
        (5.0, 30.0),
        (6.0, 30.0),
        (None, 30.0),
        (3.0, None),
    ]:
        p = PumpController()
        p.step(1.0, dist, soil, THR)
        assert not p.on, (dist, soil)


def test_pump_stops_after_max_continuous_time_then_rests():
    p = PumpController()
    out, t = run(p, 0, 31)
    stops = [x for x in out if x.kind == "STOP"]
    assert [s.cause for s in stops] == ["TIEMPO_MAXIMO"]
    assert 29.9 <= stops[0].duration_s <= 30.2
    assert not p.on and p.rest_remaining(t) > 0  # aún en reposo
    out2, _ = run(p, t, 6)  # tras 5 s de reposo vuelve a arrancar (suelo sigue seco)
    assert any(x.kind == "START" for x in out2)


def test_mandatory_rest_blocks_restart():
    p = PumpController()
    p.step(1.0, 3.0, 30.0, THR)
    p.manual_off(2.0)
    p.step(3.0, 3.0, 30.0, THR)
    assert not p.on  # 1 s tras detenerse: reposo
    p.step(7.5, 3.0, 30.0, THR)
    assert p.on


def test_manual_runs_exact_duration_and_stops():
    p = PumpController(mode=Mode.MANUAL)
    ok, reasons, _ = p.manual_on(0.0, 10, 3.0, 30.0, THR)
    assert ok and not reasons
    out, _ = run(p, 0, 11)
    assert [x.cause for x in out if x.kind == "STOP"] == ["DURACION_CUMPLIDA"]


def test_manual_rejects_unsafe_conditions_and_bad_duration():
    p = PumpController(mode=Mode.MANUAL)
    assert p.manual_on(0, 10, 4.5, 30.0, THR)[1] == [Reason.NIVEL_TANQUE_INSUFICIENTE]
    assert Reason.SUELO_HUMEDO in p.manual_on(0, 10, 3.0, 60.0, THR)[1]
    assert p.manual_on(0, C.PUMP_MAX_CONTINUOUS_S + 1, 3.0, 30.0, THR)[1] == [
        Reason.DURACION_INVALIDA
    ]
    assert p.manual_on(0, 0, 3.0, 30.0, THR)[1] == [Reason.DURACION_INVALIDA]
    assert not p.on


def test_manual_pump_stops_when_tank_becomes_unsafe():
    p = PumpController(mode=Mode.MANUAL)
    p.manual_on(0.0, 20, 3.0, 30.0, THR)
    out = p.step(1.0, 4.2, 30.0, THR)  # condición insegura durante operación manual
    assert out and out[0].cause == "SEGURIDAD" and not p.on


def test_manual_mode_never_leaves_pump_running_forever():
    p = PumpController(mode=Mode.MANUAL)
    p.manual_on(0.0, C.PUMP_MAX_CONTINUOUS_S, 3.0, 20.0, THR)
    out, _ = run(p, 0, 35, soil=20.0)
    assert not p.on and any(x.kind == "STOP" for x in out)


def test_mode_change_stops_pump():
    p = PumpController()
    p.step(1.0, 3.0, 30.0, THR)
    assert p.on
    p.set_mode(2.0, Mode.MANUAL)
    assert not p.on


def test_light_is_independent_from_tank_indicator():
    light = LightController()
    # LDR oscuro con tanque en emergencia: la luz se enciende igualmente
    light.step(1.0, 3.0)
    assert light.on
    # luz ambiente alta con tanque seguro: apagada
    light.step(60.0, 3.0)
    assert not light.on


def test_light_manual_requires_manual_mode():
    light = LightController()
    assert light.manual_set(True) == (False, [Reason.MODO_AUTOMATICO_ACTIVO])
    light.set_mode(Mode.MANUAL, 60.0, 3.0)
    assert light.manual_set(True) == (True, [])
    assert light.on
