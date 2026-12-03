"""Vectores dorados de paridad entre el firmware de referencia (Python) y el laboratorio virtual (TypeScript).

El laboratorio del frontend reimplementa `PumpController` y `LightController`. Para que las dos copias no
puedan divergir en silencio:

  1. Este módulo ejecuta el modelo de referencia con guiones deterministas (semilla fija, sin reloj real)
     y compara el resultado con `frontend/src/lib/lab/parity.fixture.json`.
  2. `frontend/src/lib/lab/firmware.test.ts` reproduce los mismos guiones con la versión TypeScript y exige
     resultados idénticos paso a paso.

Si cambia el modelo de referencia, este test falla hasta regenerar el fichero:
    REGENERATE_LAB_PARITY=1 python -m pytest tests/test_lab_parity_fixture.py
"""

from __future__ import annotations

import json
import os
import random
from pathlib import Path

from app.domain.firmware_model import LightController, PumpController
from app.domain.models import Mode

FIXTURE = (
    Path(__file__).resolve().parents[2] / "frontend" / "src" / "lib" / "lab" / "parity.fixture.json"
)
DT = 1.0
STEPS = 600  # 600 s por guion

DISTANCES: list[float | None] = [2.8, 3.2, 3.9, 3.99, 4.0, 4.5, 5.0, 5.01, 7.5, None, 1.0, 450.0]
SOILS: list[float | None] = [10.0, 32.0, 49.9, 50.0, 50.1, 62.0, 100.0, None]
STEP_KEYS = ["t", "dist", "soil", "light", "thr", "lthr", "op"]
EXPECT_KEYS = [
    "op",
    "tr",
    "lightChanged",
    "pumpOn",
    "mode",
    "lockout",
    "rest",
    "lightOn",
    "lightMode",
]
LIGHTS: list[float | None] = [0.0, 1.0, 3.0, 3.1, 55.0, None]
THRESHOLDS = [30.0, 50.0, 100.0]


def _r(x: float | None, nd: int = 6) -> float | None:
    return None if x is None else round(x, nd)


def build_script(seed: int) -> dict:
    rng = random.Random(seed)
    steps: list[dict] = []
    dist, soil, light = 2.8, 40.0, 55.0
    thr, lthr = 50.0, 3.0
    next_change = 0.0
    for i in range(STEPS):
        t = i * DT
        if t >= next_change:
            dist = rng.choice(DISTANCES)
            soil = rng.choice(SOILS)
            light = rng.choice(LIGHTS)
            thr = rng.choice(THRESHOLDS)
            next_change = t + rng.uniform(5, 40)
        step: dict = {"t": t, "dist": dist, "soil": soil, "light": light, "thr": thr, "lthr": lthr}
        roll = rng.random()
        if roll < 0.04:
            step["op"] = {"k": "manual_on", "dur": rng.choice([0, 1, 10, 30, 31])}
        elif roll < 0.06:
            step["op"] = {"k": "manual_off"}
        elif roll < 0.08:
            step["op"] = {"k": "pump_mode", "mode": rng.choice(["AUTO", "MANUAL"])}
        elif roll < 0.10:
            step["op"] = {"k": "light_mode", "mode": rng.choice(["AUTO", "MANUAL"])}
        elif roll < 0.12:
            step["op"] = {"k": "light_manual", "on": rng.choice([True, False])}
        steps.append([step[k] for k in STEP_KEYS[:-1]] + [step.get("op")])
    return {"seed": seed, "dt": DT, "stepKeys": STEP_KEYS, "steps": steps}


def run_reference(script: dict) -> list[dict]:
    pump, light = PumpController(), LightController()
    out: list[dict] = []
    for row in script["steps"]:
        s = dict(zip(STEP_KEYS, row, strict=True))
        now, dist, soil, lgt = s["t"], s["dist"], s["soil"], s["light"]
        thr, lthr = s["thr"], s["lthr"]
        res: dict = {}
        op = s["op"]
        if op:
            k = op["k"]
            if k == "manual_on":
                ok, reasons, _ = pump.manual_on(now, op["dur"], dist, soil, thr)
                res = {"ok": ok, "reasons": [r.value for r in reasons]}
            elif k == "manual_off":
                tr = pump.manual_off(now)
                res = {"stopped": tr is not None}
            elif k == "pump_mode":
                trs = pump.set_mode(now, Mode(op["mode"]))
                res = {"stopped": len(trs) > 0}
            elif k == "light_mode":
                ch = light.set_mode(Mode(op["mode"]), lgt, lthr)
                res = {"changed": ch}
            else:
                ok, reasons = light.manual_set(op["on"])
                res = {"ok": ok, "reasons": [r.value for r in reasons]}
        trs = pump.step(now, dist, soil, thr)
        light_changed = light.step(lgt, lthr)
        out.append(
            [
                res,
                [
                    [t.kind, t.cause, t.reason.value if t.reason else None, _r(t.duration_s)]
                    for t in trs
                ],
                light_changed,
                pump.on,
                pump.mode.value,
                pump.time_lockout,
                _r(pump.rest_remaining(now)),
                light.on,
                light.mode.value,
            ]
        )
    return out


def build_fixture() -> dict:
    scripts = []
    for seed in (1, 2, 3, 4, 5):
        sc = build_script(seed)
        sc["expected"] = run_reference(sc)
        scripts.append(sc)
    return {
        "generatedBy": "backend/tests/test_lab_parity_fixture.py",
        "note": "Salida del modelo de referencia (app.domain.firmware_model). No editar a mano.",
        "expectKeys": EXPECT_KEYS,
        "scripts": scripts,
    }


def _dump(data: dict) -> str:
    return json.dumps(data, ensure_ascii=False, separators=(",", ":"), sort_keys=True) + "\n"


def test_fixture_matches_reference_model() -> None:
    fresh = _dump(build_fixture())
    if os.environ.get("REGENERATE_LAB_PARITY") == "1":
        FIXTURE.parent.mkdir(parents=True, exist_ok=True)
        FIXTURE.write_text(fresh, encoding="utf-8")
    assert FIXTURE.exists(), "falta el fichero de paridad; regenerarlo con REGENERATE_LAB_PARITY=1"
    assert FIXTURE.read_text(encoding="utf-8") == fresh, (
        "El modelo de referencia cambió: regenerar con REGENERATE_LAB_PARITY=1 y revisar el laboratorio TypeScript"
    )


def test_reference_scripts_exercise_the_rules() -> None:
    """El corpus debe ejercitar de verdad las reglas (no una traza trivial)."""
    data = build_fixture()
    causes: set[str] = set()
    reasons: set[str] = set()
    starts = 0
    for sc in data["scripts"]:
        for e in sc["expected"]:
            op_res, trs = e[0], e[1]
            for kind, cause, reason, _ in trs:
                causes.add(cause)
                if reason:
                    reasons.add(reason)
                starts += kind == "START"
            reasons.update(op_res.get("reasons", []))
    assert starts >= 10
    assert {"AUTO", "SEGURIDAD", "TIEMPO_MAXIMO"} <= causes
    assert {"EMERGENCIA_TANQUE", "SUELO_HUMEDO", "SENSOR_DISTANCIA_INVALIDO"} <= reasons
