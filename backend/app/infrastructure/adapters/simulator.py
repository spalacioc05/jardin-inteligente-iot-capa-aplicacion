"""SimulatorAdapter: emula la ESP32 aplicando las reglas de seguridad del firmware.

Todos los datos que produce se marcan como simulados. La física es determinista
(semilla configurable) y el tiempo es inyectable: `tick(now, wall)` permite pruebas
sin esperas reales, mientras que `start()` lo ejecuta en tiempo real.
"""

from __future__ import annotations

import asyncio
import contextlib
import math
import random
import time
from collections import deque
from dataclasses import dataclass
from datetime import datetime

from app.domain import constants as C
from app.domain.firmware_model import LightController, PumpController, PumpTransition
from app.domain.models import (
    AdapterKind,
    CommandAck,
    CommandKind,
    ConfigValues,
    DeviceCommand,
    Event,
    EventType,
    Mode,
    Reason,
    Severity,
    new_id,
    utcnow,
)
from app.domain.rules import adc_to_percent, percent_to_adc, tank_indicator
from app.infrastructure.adapters.base import AdapterError, AdapterSink, DeviceAdapter

SCENARIOS: dict[str, dict[str, object]] = {
    "normal": {
        "label": "Funcionamiento normal",
        "description": "Suelo ligeramente húmedo, tanque seguro y luz diurna.",
        "soil": 62.0,
        "dist": 2.8,
        "light": 55.0,
        "faults": (),
        "offline": False,
    },
    "suelo_seco": {
        "label": "Suelo seco",
        "description": "Humedad por debajo del umbral: la bomba automática debe regar.",
        "soil": 32.0,
        "dist": 2.6,
        "light": 55.0,
        "faults": (),
        "offline": False,
    },
    "tanque_bajo": {
        "label": "Tanque bajo",
        "description": "Distancia entre 4 y 5 cm: LED amarillo y bomba bloqueada.",
        "soil": 34.0,
        "dist": 4.5,
        "light": 55.0,
        "faults": (),
        "offline": False,
    },
    "emergencia_tanque": {
        "label": "Emergencia: tanque vacío",
        "description": "Distancia > 5 cm: LED rojo, buzzer y bomba bloqueada.",
        "soil": 34.0,
        "dist": 7.5,
        "light": 55.0,
        "faults": (),
        "offline": False,
    },
    "oscuridad": {
        "label": "Oscuridad",
        "description": "Luz ≤ umbral: la iluminación artificial se enciende en automático.",
        "soil": 62.0,
        "dist": 2.8,
        "light": 1.0,
        "faults": (),
        "offline": False,
    },
    "fallo_sensor": {
        "label": "Fallo del ultrasónico",
        "description": "Sin lectura válida de distancia: LED rojo y buzzer (modo seguro).",
        "soil": 40.0,
        "dist": 2.8,
        "light": 55.0,
        "faults": ("distancia",),
        "offline": False,
    },
    "desconectado": {
        "label": "Dispositivo desconectado",
        "description": "Sin mensajes ni confirmaciones; el control local seguiría activo.",
        "soil": 62.0,
        "dist": 2.8,
        "light": 55.0,
        "faults": (),
        "offline": True,
    },
}

SOIL_DRY_RATE = 0.05  # %/s de secado natural
PUMP_WET_RATE = 0.7  # %/s de aumento durante el riego
PUMP_DRAIN_CM_S = 0.02  # cm/s que aumenta la distancia al agua con la bomba activa
DHT_PERIOD_S = 2.5
FILTER_N = 8


@dataclass
class _Pending:
    apply_at: float
    cmd: DeviceCommand


@dataclass
class _PendingConfig:
    apply_at: float
    version: int
    values: ConfigValues


class SimulatorAdapter(DeviceAdapter):
    kind = AdapterKind.SIMULATOR
    simulated = True

    def __init__(
        self,
        device_id: str,
        *,
        seed: int = 42,
        latency_s: float = 0.6,
        tick_s: float = 0.5,
        monotonic=time.monotonic,
        wall=utcnow,
    ) -> None:
        super().__init__(device_id)
        self.seed = seed
        self.latency_s = latency_s
        self.tick_s = tick_s
        self._mono = monotonic
        self._wall = wall
        self._task: asyncio.Task | None = None
        self._rng = random.Random(seed)

        self.cfg = ConfigValues()
        self.cfg_version = 0
        self.pump = PumpController()
        self.light = LightController()
        self.scenario = "normal"
        self.offline = False
        self.faults: dict[str, bool] = {}

        # Estado físico "verdadero"
        self.soil_true = 62.0
        self.dist_true = 2.8
        self.light_base = 55.0
        self._light_walk = 0.0
        self._soil_buf: deque[int] = deque(maxlen=FILTER_N)
        self._light_buf: deque[int] = deque(maxlen=FILTER_N)
        self._raw_soil = 0
        self._raw_light = 0
        self._temp = 24.0
        self._hum = 65.0
        self._dht_next = 0.0
        self._t0: float | None = None
        self._last_tick: float | None = None
        self._next_emit = 0.0
        self._inbox: list[_Pending] = []
        self._cfg_inbox: list[_PendingConfig] = []
        self._results: dict[str, CommandAck] = {}
        self._seq = 0
        self._boot = f"sim-{self.seed}-{new_id()[:8]}"  # sesión de arranque simulada
        self._last_sig: tuple | None = None
        self._soil_reading: float | None = None
        self._dist_reading: float | None = None
        self._light_reading: float | None = None

    # ------------------------------------------------------------------ ciclo de vida
    async def start(self, sink: AdapterSink) -> None:
        self.sink = sink
        self._boot = f"sim-{self.seed}-{new_id()[:8]}"  # cada arranque = nueva sesión
        self._seq = 0
        self._state = "running"
        self._connected = not self.offline
        await self.apply_scenario("normal", announce=False)
        await sink.on_connectivity(True, "simulador activo")
        await sink.on_config_state(self.cfg, self.cfg_version, True)
        self._task = asyncio.create_task(self._run(), name=f"sim-{self.device_id}")

    async def stop(self) -> None:
        self._state = "stopped"
        self._connected = False
        if self._task:
            self._task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._task
            self._task = None

    async def _run(self) -> None:
        while True:
            await asyncio.sleep(self.tick_s)
            try:
                await self.tick(self._mono(), self._wall())
            except Exception as exc:  # pragma: no cover - el simulador nunca debe caerse
                self._error(f"tick: {exc}")

    # ------------------------------------------------------------------ escenarios y fallos
    async def apply_scenario(self, name: str, *, announce: bool = True) -> None:
        if name not in SCENARIOS:
            raise AdapterError("ESCENARIO_DESCONOCIDO", f"Escenario desconocido: {name}")
        sc = SCENARIOS[name]
        self._rng = random.Random(self.seed)
        self.scenario = name
        self.soil_true = float(sc["soil"])  # type: ignore[arg-type]
        self.dist_true = float(sc["dist"])  # type: ignore[arg-type]
        self.light_base = float(sc["light"])  # type: ignore[arg-type]
        self._light_walk = 0.0
        self.faults = {f: True for f in sc["faults"]}  # type: ignore[union-attr]
        self.pump = PumpController()
        self.light = LightController()
        self._inbox.clear()
        self._cfg_inbox.clear()
        self._soil_buf.clear()
        self._light_buf.clear()
        was_offline = self.offline
        self.offline = bool(sc["offline"])
        self._connected = not self.offline and self._state == "running"
        self._last_sig = None
        self._next_emit = 0.0
        if self.sink and announce:
            if self.offline != was_offline:
                await self.sink.on_connectivity(
                    not self.offline,
                    "simulado: dispositivo desconectado" if self.offline else "simulador activo",
                )
            await self.sink.on_event(
                self._event(
                    EventType.SYSTEM,
                    Severity.INFO,
                    f"Escenario de simulación: {sc['label']}.",
                    escenario=name,
                )
            )
        if not self.offline and self._last_tick is not None:
            # prellenar filtros para que la primera lectura sea coherente
            self._prime_filters()

    def set_fault(self, sensor: str, active: bool) -> None:
        # `reloj_sin_utc` (no envía hora) y `reloj_1970` (reloj sin sincronizar) simulan un ESP32 sin NTP
        if sensor not in {"distancia", "suelo", "luz", "dht", "reloj_sin_utc", "reloj_1970"}:
            raise AdapterError("SENSOR_DESCONOCIDO", f"Sensor desconocido: {sensor}")
        self.faults[sensor] = active
        self._next_emit = 0.0

    def _prime_filters(self) -> None:
        for _ in range(FILTER_N):
            self._sample_adc()

    # ------------------------------------------------------------------ enlace
    async def send_command(self, cmd: DeviceCommand) -> None:
        if self.offline or self._state != "running":
            raise AdapterError(Reason.DISPOSITIVO_DESCONECTADO, "El simulador está desconectado")
        self._counters["messages"] += 1
        self._inbox.append(_Pending(self._mono() + self.latency_s, cmd))

    async def send_config(self, version: int, values: ConfigValues) -> None:
        if self.offline or self._state != "running":
            raise AdapterError(Reason.DISPOSITIVO_DESCONECTADO, "El simulador está desconectado")
        self._cfg_inbox.append(_PendingConfig(self._mono() + self.latency_s, version, values))

    # ------------------------------------------------------------------ física
    def _sample_adc(self) -> None:
        soil_adc = percent_to_adc(self.soil_true) + round(self._rng.gauss(0, 7))
        self._raw_soil = max(0, min(4095, soil_adc))
        self._soil_buf.append(self._raw_soil)
        light_adc = round(self._light_pct_true() / 100 * 4095) + round(self._rng.gauss(0, 4))
        self._raw_light = max(0, min(4095, light_adc))
        self._light_buf.append(self._raw_light)

    def _light_pct_true(self) -> float:
        return max(0.0, min(100.0, self.light_base + self._light_walk))

    def _physics(self, now: float, dt: float) -> None:
        t = now - (self._t0 or now)
        self.soil_true = max(0.0, min(100.0, self.soil_true - SOIL_DRY_RATE * dt))
        if self.pump.on:
            self.soil_true = min(100.0, self.soil_true + PUMP_WET_RATE * dt)
            self.dist_true = min(C.DISTANCE_MAX_VALID_CM, self.dist_true + PUMP_DRAIN_CM_S * dt)
        # nubes: caminata aleatoria acotada y amortiguada
        if self.light_base > 10:
            self._light_walk = max(
                -12.0, min(12.0, self._light_walk * 0.98 + self._rng.gauss(0, 0.6))
            )
        else:
            self._light_walk = 0.0
        if now >= self._dht_next:
            self._dht_next = now + DHT_PERIOD_S
            self._temp = round(24 + 3 * math.sin(2 * math.pi * t / 600) + self._rng.gauss(0, 0.3))
            self._hum = round(
                max(20, min(95, 65 - 1.5 * (self._temp - 24) + self._rng.gauss(0, 0.8)))
            )
        self._sample_adc()

    def _readings(self) -> None:
        f = self.faults
        if f.get("suelo") or not self._soil_buf:
            self._soil_reading = None
        else:
            self._soil_reading = round(adc_to_percent(sum(self._soil_buf) / len(self._soil_buf)), 1)
        if f.get("distancia"):
            self._dist_reading = None
        else:
            d = self.dist_true + self._rng.gauss(0, 0.03)
            self._dist_reading = (
                round(d, 2) if C.DISTANCE_MIN_VALID_CM <= d <= C.DISTANCE_MAX_VALID_CM else None
            )
        if f.get("luz") or not self._light_buf:
            self._light_reading = None
        else:
            self._light_reading = round(sum(self._light_buf) / len(self._light_buf) / 4095 * 100, 1)

    # ------------------------------------------------------------------ ciclo principal
    async def tick(self, now: float, wall: datetime) -> None:
        if self._t0 is None:
            self._t0 = now
            self._prime_filters()
        dt = 0.0 if self._last_tick is None else max(0.0, min(now - self._last_tick, 5.0))
        self._last_tick = now
        self._physics(now, dt)
        self._readings()

        # 1) comandos y configuración recibidos (nada llega si el enlace está caído)
        if not self.offline:
            for p in [p for p in self._inbox if p.apply_at <= now]:
                self._inbox.remove(p)
                await self._execute(now, wall, p.cmd)
            for c in [c for c in self._cfg_inbox if c.apply_at <= now]:
                self._cfg_inbox.remove(c)
                self.cfg, self.cfg_version = c.values, c.version
                self._next_emit = 0.0
                if self.sink:
                    await self.sink.on_config_state(self.cfg, self.cfg_version, True)

        # 2) control local autónomo: continúa aunque no haya comunicación (regla 17)
        transitions = self.pump.step(
            now, self._dist_reading, self._soil_reading, self.cfg.umbral_humedad_suelo_pct
        )
        self.light.step(self._light_reading, self.cfg.umbral_iluminacion_pct)
        if self.offline:
            return
        await self._announce(transitions)

        # 3) telemetría: por intervalo o ante cualquier cambio de estado
        sig = self._signature(now)
        if now >= self._next_emit or sig != self._last_sig:
            self._next_emit = now + self.cfg.intervalo_telemetria_s
            self._last_sig = sig
            await self._emit(now, wall)

    def _signature(self, now: float) -> tuple:
        ind, buz = tank_indicator(self._dist_reading)
        return (
            self.pump.on,
            self.light.on,
            self.pump.mode,
            self.light.mode,
            ind,
            buz,
            self.pump.rest_remaining(now) > 0,
            self._soil_reading is None,
            self._dist_reading is None,
            self._light_reading is None,
            bool(self.faults.get("dht")),
        )

    async def _announce(self, transitions: list[PumpTransition]) -> None:
        if not self.sink:
            return
        for t in transitions:
            natural_end = t.reason is Reason.SUELO_HUMEDO  # objetivo de humedad alcanzado
            if t.kind == "STOP" and t.cause in {"TIEMPO_MAXIMO", "SEGURIDAD"} and not natural_end:
                msg = (
                    "Bomba detenida por tiempo máximo continuo (30 s)."
                    if t.cause == "TIEMPO_MAXIMO"
                    else f"Bomba detenida por seguridad: {t.reason.value if t.reason else ''}."
                )
                await self.sink.on_event(
                    self._event(
                        EventType.SAFETY_BLOCK,
                        Severity.WARNING,
                        msg,
                        causa=t.cause,
                        motivo=t.reason.value if t.reason else None,
                        duration_s=round(t.duration_s or 0, 1),
                    )
                )

    def _event(self, t: EventType, sev: Severity, msg: str, **details) -> Event:
        self._seq += 1
        now = self._wall()
        return Event(
            event_uid=f"{self.device_id}:sim-event:{self.seed}:{new_id()}",
            device_id=self.device_id,
            type=t,
            severity=sev,
            message=msg,
            details=details,
            occurred_at=now,
            received_at=now,
            simulated=True,
            source=AdapterKind.SIMULATOR,
        )

    async def _emit(self, now: float, wall: datetime) -> None:
        if not self.sink:
            return
        ind, buz = tank_indicator(self._dist_reading)
        dht_fail = bool(self.faults.get("dht"))
        soil_adc = round(sum(self._soil_buf) / len(self._soil_buf)) if self._soil_buf else None
        light_adc = round(sum(self._light_buf) / len(self._light_buf)) if self._light_buf else None
        self._seq += 1
        self._counters["messages"] += 1
        self._last_message_at = wall
        clock: dict[str, str] = {}
        if self.faults.get("reloj_1970"):
            clock = {"recorded_at": "1970-01-01T00:00:12+00:00"}  # reloj sin sincronizar
        elif not self.faults.get("reloj_sin_utc"):
            clock = {"recorded_at": wall.isoformat()}
        await self.sink.on_telemetry(
            {
                "schema_version": C.SCHEMA_VERSION,
                "sesion_arranque": self._boot,
                "secuencia": self._seq,
                "device_id": self.device_id,
                **clock,
                "humedad_suelo": self._soil_reading,
                "adc_suelo": None if self.faults.get("suelo") else soil_adc,
                "adc_suelo_crudo": None if self.faults.get("suelo") else self._raw_soil,
                "distancia_tanque_cm": self._dist_reading,
                "iluminacion_pct": self._light_reading,
                "adc_luz": None if self.faults.get("luz") else light_adc,
                "adc_luz_crudo": None if self.faults.get("luz") else self._raw_light,
                "temperatura_ambiente": None if dht_fail else float(self._temp),
                "humedad_ambiente": None if dht_fail else float(self._hum),
                "bomba": self.pump.on,
                "iluminacion": self.light.on,
                "buzzer": buz,
                "indicador": ind.value,
                "emergencia": ind.value == "ROJO",
                "bloqueo_tiempo": self.pump.rest_remaining(now) > 0,
                "modo_bomba": self.pump.mode.value,
                "modo_iluminacion": self.light.mode.value,
                "config_version": self.cfg_version,
            }
        )

    # ------------------------------------------------------------------ comandos
    async def _execute(self, now: float, wall: datetime, cmd: DeviceCommand) -> None:
        prior = self._results.get(cmd.command_id)
        if prior is not None:  # protección contra ejecución duplicada: no se vuelve a ejecutar
            self._counters["duplicates"] += 1
            if self.sink:
                await self.sink.on_ack(prior.model_copy(update={"acked_at": wall}))
            return
        if wall >= cmd.expires_at:
            ack = CommandAck(
                command_id=cmd.command_id,
                estado="EXPIRADO",
                motivo=Reason.COMANDO_EXPIRADO.value,
                bomba=self.pump.on,
                iluminacion=self.light.on,
                acked_at=wall,
            )
        else:
            ack = self._apply(now, wall, cmd)
        self._results[cmd.command_id] = ack
        if len(self._results) > 500:
            self._results.pop(next(iter(self._results)))
        self._next_emit = 0.0
        if self.sink:
            await self.sink.on_ack(ack)

    def _apply(self, now: float, wall: datetime, cmd: DeviceCommand) -> CommandAck:
        ok, reasons = True, []
        thr = self.cfg.umbral_humedad_suelo_pct
        if cmd.comando is CommandKind.RIEGO_MANUAL:
            if cmd.estado == "ON":
                ok, reasons, _ = self.pump.manual_on(
                    now,
                    cmd.duracion_s or self.cfg.duracion_manual_s,
                    self._dist_reading,
                    self._soil_reading,
                    thr,
                )
            else:
                self.pump.manual_off(now)
        elif cmd.comando is CommandKind.ILUMINACION_MANUAL:
            ok, reasons = self.light.manual_set(cmd.estado == "ON")
        elif cmd.comando is CommandKind.MODO_BOMBA:
            self.pump.set_mode(now, Mode(cmd.estado))
        elif cmd.comando is CommandKind.MODO_ILUMINACION:
            self.light.set_mode(
                Mode(cmd.estado), self._light_reading, self.cfg.umbral_iluminacion_pct
            )
        else:  # pragma: no cover
            ok, reasons = False, [Reason.COMANDO_NO_SOPORTADO]
        return CommandAck(
            command_id=cmd.command_id,
            estado="CONFIRMADO" if ok else "RECHAZADO",
            motivo=None if ok else reasons[0].value,
            bomba=self.pump.on,
            iluminacion=self.light.on,
            acked_at=wall,
        )
