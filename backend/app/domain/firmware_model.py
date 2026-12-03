"""Modelo de referencia del control local de la ESP32 (bomba e iluminación).

Máquina de estados determinista: el tiempo se inyecta (segundos monotónicos), de modo que
puede probarse sin esperas reales. El simulador la ejecuta con tiempo real.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from app.domain import constants as C
from app.domain.models import Mode, Reason
from app.domain.rules import (
    PumpContext,
    auto_light_should_run,
    pump_start_blockers,
    pump_stop_reason,
)


@dataclass
class PumpTransition:
    kind: str  # "START" | "STOP"
    cause: str  # AUTO | MANUAL | TANQUE | TIEMPO_MAXIMO | DURACION_CUMPLIDA | ...
    reason: Reason | None = None
    duration_s: float | None = None


@dataclass
class PumpController:
    mode: Mode = Mode.AUTO
    on: bool = False
    started_at: float | None = None
    manual_deadline: float | None = None
    rest_until: float = 0.0
    time_lockout: bool = False  # se detuvo por tiempo máximo (bloqueo_tiempo)
    transitions: list[PumpTransition] = field(default_factory=list)

    def rest_remaining(self, now: float) -> float:
        return max(0.0, self.rest_until - now)

    @property
    def lockout_active_flag(self) -> bool:
        return self.time_lockout

    def _stop(self, now: float, cause: str, reason: Reason | None = None) -> PumpTransition:
        duration = now - self.started_at if self.started_at is not None else None
        self.on = False
        self.started_at = None
        self.manual_deadline = None
        self.rest_until = now + C.PUMP_MIN_REST_S
        t = PumpTransition("STOP", cause, reason, duration)
        self.transitions.append(t)
        return t

    def _start(self, now: float, cause: str, duration_s: float | None = None) -> PumpTransition:
        self.on = True
        self.started_at = now
        self.manual_deadline = now + duration_s if duration_s is not None else None
        self.time_lockout = False
        t = PumpTransition("START", cause)
        self.transitions.append(t)
        return t

    def _ctx(self, now: float, distance: float | None, soil: float | None, thr: float):
        return PumpContext(
            distance_cm=distance,
            soil_pct=soil,
            soil_threshold_pct=thr,
            rest_remaining_s=self.rest_remaining(now),
            pump_on=self.on,
            pump_mode=self.mode,
        )

    def step(
        self, now: float, distance: float | None, soil: float | None, threshold: float
    ) -> list[PumpTransition]:
        """Ciclo de control (en firmware real, cada 50 ms)."""
        out: list[PumpTransition] = []
        if self.time_lockout and self.rest_remaining(now) <= 0:
            self.time_lockout = False
        ctx = self._ctx(now, distance, soil, threshold)
        if self.on:
            assert self.started_at is not None
            stop = pump_stop_reason(ctx)
            if stop is not None:
                out.append(self._stop(now, "SEGURIDAD", stop))
            elif now - self.started_at >= C.PUMP_MAX_CONTINUOUS_S:
                self.time_lockout = True
                out.append(self._stop(now, "TIEMPO_MAXIMO"))
            elif self.manual_deadline is not None and now >= self.manual_deadline:
                out.append(self._stop(now, "DURACION_CUMPLIDA"))
        elif self.mode is Mode.AUTO and not pump_start_blockers(ctx, manual=False):
            out.append(self._start(now, "AUTO"))
        return out

    def set_mode(self, now: float, mode: Mode) -> list[PumpTransition]:
        out: list[PumpTransition] = []
        if mode is self.mode:
            return out
        if self.on:
            out.append(self._stop(now, "CAMBIO_DE_MODO"))
        self.mode = mode
        return out

    def manual_on(
        self, now: float, duration_s: int, distance: float | None, soil: float | None, thr: float
    ) -> tuple[bool, list[Reason], PumpTransition | None]:
        if not 1 <= duration_s <= C.PUMP_MAX_CONTINUOUS_S:
            return False, [Reason.DURACION_INVALIDA], None
        blockers = pump_start_blockers(self._ctx(now, distance, soil, thr), manual=True)
        if blockers:
            return False, blockers, None
        return True, [], self._start(now, "MANUAL", duration_s)

    def manual_off(self, now: float) -> PumpTransition | None:
        return self._stop(now, "ORDEN_MANUAL") if self.on else None


@dataclass
class LightController:
    mode: Mode = Mode.AUTO
    on: bool = False

    def step(self, light_pct: float | None, threshold: float) -> bool | None:
        """Devuelve el nuevo estado si cambió. Independiente del indicador del tanque."""
        if self.mode is not Mode.AUTO:
            return None
        desired = auto_light_should_run(light_pct, threshold)
        if desired != self.on:
            self.on = desired
            return desired
        return None

    def set_mode(self, mode: Mode, light_pct: float | None, threshold: float) -> bool | None:
        self.mode = mode
        return self.step(light_pct, threshold) if mode is Mode.AUTO else None

    def manual_set(self, on: bool) -> tuple[bool, list[Reason]]:
        if self.mode is Mode.AUTO:
            return False, [Reason.MODO_AUTOMATICO_ACTIVO]
        self.on = on
        return True, []
