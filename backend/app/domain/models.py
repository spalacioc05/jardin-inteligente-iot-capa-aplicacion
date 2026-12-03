"""Modelos tipados del dominio y contratos de datos (compartidos con el frontend y Supabase)."""

from __future__ import annotations

import math
from datetime import UTC, datetime
from enum import StrEnum
from typing import Any, Literal
from uuid import uuid4

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    ValidationInfo,
    computed_field,
    field_validator,
    model_validator,
)

from app.domain import constants as C


def utcnow() -> datetime:
    return datetime.now(UTC)


def new_id() -> str:
    return str(uuid4())


def ensure_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


# --------------------------------------------------------------------------- enums
class Indicator(StrEnum):
    VERDE = "VERDE"
    AMARILLO = "AMARILLO"
    ROJO = "ROJO"


class Mode(StrEnum):
    AUTO = "AUTO"
    MANUAL = "MANUAL"


class AdapterKind(StrEnum):
    SIMULATOR = "simulator"
    HTTP = "http"
    MQTT = "mqtt"
    RAINMAKER = "rainmaker"
    NONE = "none"
    SERIAL_USB = "serial_usb"


class Connection(StrEnum):
    ONLINE = "ONLINE"
    OFFLINE = "OFFLINE"
    UNKNOWN = "UNKNOWN"


class Quality(StrEnum):
    OK = "OK"
    INVALIDA = "INVALIDA"
    SIN_DATO = "SIN_DATO"


class CommandKind(StrEnum):
    RIEGO_MANUAL = "RIEGO_MANUAL"
    ILUMINACION_MANUAL = "ILUMINACION_MANUAL"
    MODO_BOMBA = "MODO_BOMBA"
    MODO_ILUMINACION = "MODO_ILUMINACION"


class CommandState(StrEnum):
    PENDIENTE = "PENDIENTE"
    ENVIADO = "ENVIADO"
    CONFIRMADO = "CONFIRMADO"
    RECHAZADO = "RECHAZADO"
    EXPIRADO = "EXPIRADO"
    FALLIDO = "FALLIDO"


TERMINAL_COMMAND_STATES = frozenset(
    {
        CommandState.CONFIRMADO,
        CommandState.RECHAZADO,
        CommandState.EXPIRADO,
        CommandState.FALLIDO,
    }
)


class Reason(StrEnum):
    """Motivos de rechazo / bloqueo (contrato de confirmaciones)."""

    NIVEL_TANQUE_INSUFICIENTE = "NIVEL_TANQUE_INSUFICIENTE"
    EMERGENCIA_TANQUE = "EMERGENCIA_TANQUE"
    SENSOR_DISTANCIA_INVALIDO = "SENSOR_DISTANCIA_INVALIDO"
    SENSOR_SUELO_INVALIDO = "SENSOR_SUELO_INVALIDO"
    SUELO_HUMEDO = "SUELO_HUMEDO"
    REPOSO_OBLIGATORIO = "REPOSO_OBLIGATORIO"
    BOMBA_YA_ACTIVA = "BOMBA_YA_ACTIVA"
    MODO_AUTOMATICO_ACTIVO = "MODO_AUTOMATICO_ACTIVO"
    DURACION_INVALIDA = "DURACION_INVALIDA"
    COMANDO_EXPIRADO = "COMANDO_EXPIRADO"
    COMANDO_DUPLICADO = "COMANDO_DUPLICADO"
    DISPOSITIVO_DESCONECTADO = "DISPOSITIVO_DESCONECTADO"
    ESTADO_DESCONOCIDO = "ESTADO_DESCONOCIDO"
    COMANDO_NO_SOPORTADO = "COMANDO_NO_SOPORTADO"
    CONFIGURACION_INVALIDA = "CONFIGURACION_INVALIDA"
    ERROR_DE_ENVIO = "ERROR_DE_ENVIO"
    SIN_CONFIRMACION = "SIN_CONFIRMACION"


REASON_TEXT: dict[Reason, str] = {
    Reason.NIVEL_TANQUE_INSUFICIENTE: "Nivel del tanque insuficiente (distancia ≥ 4 cm).",
    Reason.EMERGENCIA_TANQUE: "Emergencia del tanque (distancia > 5 cm).",
    Reason.SENSOR_DISTANCIA_INVALIDO: "El sensor ultrasónico no entrega una lectura válida.",
    Reason.SENSOR_SUELO_INVALIDO: "El sensor de humedad del suelo no entrega una lectura válida.",
    Reason.SUELO_HUMEDO: "La humedad del suelo ya alcanzó el umbral configurado.",
    Reason.REPOSO_OBLIGATORIO: "La bomba está en reposo obligatorio tras su última parada.",
    Reason.BOMBA_YA_ACTIVA: "La bomba ya está en funcionamiento.",
    Reason.MODO_AUTOMATICO_ACTIVO: "El actuador está en modo automático; cambie a manual primero.",
    Reason.DURACION_INVALIDA: "La duración solicitada está fuera de los límites permitidos.",
    Reason.COMANDO_EXPIRADO: "La orden caducó antes de ejecutarse.",
    Reason.COMANDO_DUPLICADO: "La orden ya fue recibida (idempotencia).",
    Reason.DISPOSITIVO_DESCONECTADO: "El dispositivo está desconectado.",
    Reason.ESTADO_DESCONOCIDO: "No hay estado conocido del dispositivo para validar la orden.",
    Reason.COMANDO_NO_SOPORTADO: "El dispositivo no soporta esta orden.",
    Reason.CONFIGURACION_INVALIDA: "El dispositivo rechazó la configuración.",
    Reason.ERROR_DE_ENVIO: "No fue posible entregar la orden al dispositivo.",
    Reason.SIN_CONFIRMACION: "El dispositivo no confirmó la orden antes de caducar.",
}


class Severity(StrEnum):
    INFO = "info"
    WARNING = "warning"
    CRITICAL = "critical"


class EventType(StrEnum):
    TANK_EMERGENCY = "TANK_EMERGENCY"
    TANK_WARNING = "TANK_WARNING"
    TANK_NORMAL = "TANK_NORMAL"
    SENSOR_FAILURE = "SENSOR_FAILURE"
    SENSOR_RECOVERED = "SENSOR_RECOVERED"
    PUMP_START = "PUMP_START"
    PUMP_STOP = "PUMP_STOP"
    LIGHT_ON = "LIGHT_ON"
    LIGHT_OFF = "LIGHT_OFF"
    DEVICE_OFFLINE = "DEVICE_OFFLINE"
    DEVICE_ONLINE = "DEVICE_ONLINE"
    CONFIG_CHANGE = "CONFIG_CHANGE"
    CONFIG_APPLIED = "CONFIG_APPLIED"
    COMMAND_REJECTED = "COMMAND_REJECTED"
    SAFETY_BLOCK = "SAFETY_BLOCK"
    SAFETY_INCONSISTENCY = "SAFETY_INCONSISTENCY"
    MODE_CHANGE = "MODE_CHANGE"
    SYSTEM = "SYSTEM"


SENSORS = ("suelo", "distancia", "luz", "temperatura", "humedad_aire")
SENSOR_LABELS = {
    "suelo": "Humedad del suelo",
    "distancia": "Ultrasónico HC-SR04",
    "luz": "Fotorresistencia LDR",
    "temperatura": "DHT11 · temperatura",
    "humedad_aire": "DHT11 · humedad del aire",
}


# --------------------------------------------------------------------------- telemetría
class TimestampSource(StrEnum):
    """Origen y calidad de la fecha de medición (trazabilidad del reloj del dispositivo)."""

    DISPOSITIVO_UTC = "DISPOSITIVO_UTC"  # el dispositivo informó una hora UTC verosímil
    RECEPCION = "RECEPCION"  # el dispositivo no informó hora: sólo se conoce la de recepción
    RELOJ_NO_CONFIABLE = "RELOJ_NO_CONFIABLE"  # informó una hora inverosímil / sin zona (sin NTP)


_MIN_DEVICE_TIME = datetime.fromisoformat(C.MIN_PLAUSIBLE_DEVICE_TIME_ISO)


def classify_device_time(
    raw: Any, reference: datetime | None = None
) -> tuple[datetime | None, TimestampSource]:
    """Decide si la hora enviada por el dispositivo puede usarse como fecha de medición.

    Devuelve ``(fecha_medicion | None, origen)``. La fecha de recepción NUNCA se devuelve como
    fecha de medición: si el dispositivo no tiene un reloj UTC fiable, la medición queda sin fecha.
    """
    if raw is None or raw == "":
        return None, TimestampSource.RECEPCION
    ref = reference or utcnow()
    try:
        if isinstance(raw, bool):
            raise ValueError("bool")
        if isinstance(raw, int | float):  # epoch UNIX (s o ms): por definición UTC
            seconds = raw / 1000 if raw > 1e11 else raw
            value = datetime.fromtimestamp(seconds, UTC)
        elif isinstance(raw, datetime):
            value = raw
        elif isinstance(raw, str):
            value = datetime.fromisoformat(
                raw.strip().replace("Z", "+00:00").replace("z", "+00:00")
            )
        else:
            raise ValueError("tipo")
    except (ValueError, OverflowError, OSError):
        return None, TimestampSource.RELOJ_NO_CONFIABLE
    if value.tzinfo is None:  # sin zona horaria no se puede afirmar que sea UTC
        return None, TimestampSource.RELOJ_NO_CONFIABLE
    value = value.astimezone(UTC)
    if value < _MIN_DEVICE_TIME or (value - ref).total_seconds() > C.MAX_DEVICE_CLOCK_AHEAD_S:
        return None, TimestampSource.RELOJ_NO_CONFIABLE
    return value, TimestampSource.DISPOSITIVO_UTC


def _finite_or_none(v: Any) -> Any:
    if isinstance(v, float) and not math.isfinite(v):
        return None
    return v


class TelemetryIn(BaseModel):
    """Telemetría tal como la entrega un dispositivo/adaptador (contrato v1).

    Las lecturas fuera de rango físico se transforman en ``None`` con calidad INVALIDA:
    una lectura inválida nunca se representa como cero.
    """

    model_config = ConfigDict(extra="ignore")

    schema_version: int = C.SCHEMA_VERSION
    device_id: str = Field(min_length=1, max_length=64)
    # Identidad del mensaje = (dispositivo, sesión de arranque, secuencia): base de la deduplicación.
    sesion_arranque: str = Field(min_length=1, max_length=64)
    secuencia: int = Field(ge=0)
    # fecha_medicion: SÓLO la hora UTC informada por el dispositivo y verosímil. Sin reloj fiable es
    # `None` (nunca se rellena con la hora de recepción) y `timestamp_source` explica por qué.
    recorded_at: datetime | None = None
    timestamp_source: TimestampSource = TimestampSource.RECEPCION

    humedad_suelo: float | None = None
    adc_suelo: int | None = Field(default=None, ge=0, le=4095)  # filtrado (media móvil de 8)
    adc_suelo_crudo: int | None = Field(default=None, ge=0, le=4095)
    distancia_tanque_cm: float | None = None
    iluminacion_pct: float | None = None
    adc_luz: int | None = Field(default=None, ge=0, le=4095)  # filtrado (media móvil de 8)
    adc_luz_crudo: int | None = Field(default=None, ge=0, le=4095)
    temperatura_ambiente: float | None = None
    humedad_ambiente: float | None = None

    bomba: StrictBool
    iluminacion: StrictBool
    buzzer: StrictBool
    indicador: Indicator | None = None
    emergencia: bool | None = None
    bloqueo_tiempo: StrictBool
    modo_bomba: Mode | None = None
    modo_iluminacion: Mode | None = None
    config_version: int | None = Field(default=None, ge=0)
    calidad: dict[str, Quality] = Field(default_factory=dict)
    # Valores originales descartados por estar fuera del rango físico (sólo para el registro de
    # calidad de datos; nunca se persisten como medición ni se exponen como 0).
    descartadas: dict[str, float] = Field(default_factory=dict, exclude=True)

    @field_validator(
        "humedad_suelo",
        "distancia_tanque_cm",
        "iluminacion_pct",
        "temperatura_ambiente",
        "humedad_ambiente",
        mode="before",
    )
    @classmethod
    def _nan_to_none(cls, v: Any) -> Any:
        return _finite_or_none(v)

    @model_validator(mode="before")
    @classmethod
    def _classify_timestamp(cls, data: Any, info: ValidationInfo) -> Any:
        """Clasifica la hora del dispositivo. El origen declarado por el emisor NO se acepta (un
        dispositivo no puede afirmar que su reloj es fiable); sólo lo hace el contexto de confianza
        con el que se rehidrata lo ya clasificado y guardado en la base de datos."""
        if not isinstance(data, dict):
            return data
        data = dict(data)
        if info.context and info.context.get("trusted_timestamp"):
            return data
        value, source = classify_device_time(data.get("recorded_at"))
        data["recorded_at"], data["timestamp_source"] = value, source
        return data

    @model_validator(mode="after")
    def _timestamp_consistent(self) -> TelemetryIn:
        if (self.timestamp_source is TimestampSource.DISPOSITIVO_UTC) != (
            self.recorded_at is not None
        ):
            raise ValueError("recorded_at sólo existe cuando timestamp_source=DISPOSITIVO_UTC")
        if self.recorded_at is not None:
            self.recorded_at = ensure_utc(self.recorded_at)
        return self

    @model_validator(mode="after")
    def _sanitize(self) -> TelemetryIn:
        ranges = {
            "suelo": ("humedad_suelo", 0.0, 100.0),
            "distancia": (
                "distancia_tanque_cm",
                C.DISTANCE_MIN_VALID_CM,
                C.DISTANCE_MAX_VALID_CM,
            ),
            "luz": ("iluminacion_pct", 0.0, 100.0),
            "temperatura": ("temperatura_ambiente", -40.0, 125.0),
            "humedad_aire": ("humedad_ambiente", 0.0, 100.0),
        }
        quality = dict(self.calidad)
        for sensor, (attr, lo, hi) in ranges.items():
            value = getattr(self, attr)
            if value is None:
                quality.setdefault(sensor, Quality.SIN_DATO)
                if quality[sensor] == Quality.OK:
                    quality[sensor] = Quality.SIN_DATO
            elif not lo <= value <= hi:
                self.descartadas[sensor] = float(value)
                setattr(self, attr, None)
                quality[sensor] = Quality.INVALIDA
            else:
                quality[sensor] = Quality.OK
        self.calidad = quality
        return self


class Telemetry(TelemetryIn):
    """Telemetría persistida: añade recepción, origen y marca de simulación."""

    received_at: datetime = Field(default_factory=utcnow)  # fecha_recepcion
    processed_at: datetime = Field(default_factory=utcnow)  # fecha_procesamiento
    source: AdapterKind = AdapterKind.NONE
    simulated: bool = False
    # mensaje original tal como llegó (se conserva en tbl_mensaje_crudo; no se expone por la API)
    raw_payload: dict[str, Any] | None = Field(default=None, exclude=True)

    @computed_field  # type: ignore[prop-decorator]
    @property
    def reference_at(self) -> datetime:
        """Instante de referencia para ordenar, graficar y retener: la medición si es fiable; si no,
        la recepción. NO es una fecha de medición salvo que `timestamp_source=DISPOSITIVO_UTC`."""
        return self.recorded_at or self.received_at

    @property
    def message_key(self) -> str:
        """Clave natural del mensaje: `sesion:secuencia` (única por dispositivo)."""
        return f"{self.sesion_arranque}:{self.secuencia}"


# --------------------------------------------------------------------------- configuración
class ConfigValues(BaseModel):
    model_config = ConfigDict(extra="forbid")

    umbral_humedad_suelo_pct: float = Field(default=C.DEFAULT_SOIL_THRESHOLD_PCT, ge=0, le=100)
    umbral_iluminacion_pct: float = Field(default=C.DEFAULT_LIGHT_THRESHOLD_PCT, ge=0, le=100)
    duracion_manual_s: int = Field(
        default=C.DEFAULT_MANUAL_DURATION_S, ge=1, le=C.PUMP_MAX_CONTINUOUS_S
    )
    intervalo_telemetria_s: int = Field(default=C.DEFAULT_TELEMETRY_INTERVAL_S, ge=2, le=300)


class ConfigUpdate(BaseModel):
    """Cuerpo de PUT /configuration. Sólo valores configurables; los críticos se rechazan."""

    model_config = ConfigDict(extra="forbid")

    values: ConfigValues
    expected_version: int | None = Field(
        default=None, ge=0, description="Versión deseada que el cliente vio (control optimista)."
    )


class ConfigState(BaseModel):
    device_id: str
    desired: ConfigValues
    desired_version: int
    desired_updated_at: datetime | None = None
    desired_updated_by: str | None = None
    applied: ConfigValues | None = None
    applied_version: int | None = None
    applied_at: datetime | None = None
    status: Literal["CONFIRMADA", "PENDIENTE", "RECHAZADA", "SIN_CONFIRMAR"] = "SIN_CONFIRMAR"
    reject_reason: str | None = None
    critical_limits: list[dict[str, Any]] = Field(default_factory=lambda: list(C.CRITICAL_LIMITS))


# --------------------------------------------------------------------------- comandos
class CommandRequest(BaseModel):
    """Solicitud de orden manual desde la aplicación (frontend → API/Supabase)."""

    model_config = ConfigDict(extra="forbid")

    command_id: str | None = Field(
        default=None,
        pattern=r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$",
        description="UUID generado por el cliente (idempotencia).",
    )
    comando: CommandKind
    estado: Literal["ON", "OFF", "AUTO", "MANUAL"]
    duracion_s: int | None = Field(default=None, ge=1, le=C.PUMP_MAX_CONTINUOUS_S)
    ttl_s: int | None = Field(default=None, ge=2, le=C.MAX_COMMAND_TTL_S)

    @model_validator(mode="after")
    def _coherent(self) -> CommandRequest:
        allowed: dict[CommandKind, set[str]] = {
            CommandKind.RIEGO_MANUAL: {"ON", "OFF"},
            CommandKind.ILUMINACION_MANUAL: {"ON", "OFF"},
            CommandKind.MODO_BOMBA: {"AUTO", "MANUAL"},
            CommandKind.MODO_ILUMINACION: {"AUTO", "MANUAL"},
        }
        if self.estado not in allowed[self.comando]:
            raise ValueError(
                f"estado '{self.estado}' inválido para {self.comando}: use {sorted(allowed[self.comando])}"
            )
        if self.duracion_s is not None and not (
            self.comando == CommandKind.RIEGO_MANUAL and self.estado == "ON"
        ):
            raise ValueError("duracion_s sólo aplica a RIEGO_MANUAL con estado ON")
        return self


class DeviceCommand(BaseModel):
    """Mensaje de orden hacia el dispositivo (contrato v1)."""

    schema_version: int = C.SCHEMA_VERSION
    command_id: str
    device_id: str
    comando: CommandKind
    estado: str
    duracion_s: int | None = None
    expires_at: datetime


class CommandAck(BaseModel):
    """Confirmación real emitida por el dispositivo (contrato v1)."""

    model_config = ConfigDict(extra="ignore")

    command_id: str
    estado: Literal["CONFIRMADO", "RECHAZADO", "FALLIDO", "EXPIRADO"]
    motivo: str | None = None
    bomba: bool | None = None
    iluminacion: bool | None = None
    acked_at: datetime = Field(default_factory=utcnow)


class Command(BaseModel):
    id: str
    device_id: str
    comando: CommandKind
    estado_solicitado: str
    duracion_s: int | None = None
    state: CommandState
    reason: str | None = None
    reason_text: str | None = None
    requested_by: str | None = None
    origin: Literal["local", "cloud"] = "local"
    simulated: bool = False
    created_at: datetime
    sent_at: datetime | None = None
    expires_at: datetime
    resolved_at: datetime | None = None
    device_bomba: bool | None = None
    device_iluminacion: bool | None = None


# --------------------------------------------------------------------------- eventos
class Event(BaseModel):
    id: str = Field(default_factory=new_id)
    event_uid: str | None = None
    device_id: str
    type: EventType
    severity: Severity = Severity.INFO
    message: str
    details: dict[str, Any] = Field(default_factory=dict)
    occurred_at: datetime = Field(default_factory=utcnow)  # fecha_evento
    received_at: datetime = Field(default_factory=utcnow)  # fecha_recepcion
    processed_at: datetime = Field(default_factory=utcnow)  # fecha_procesamiento
    simulated: bool = False
    source: AdapterKind = AdapterKind.NONE

    @computed_field  # type: ignore[prop-decorator]
    @property
    def categoria(self) -> str:
        """ACTUADOR | ALERTA | SISTEMA: determina la tabla de destino."""
        from app.domain.catalog import EVENT_CATEGORY

        return EVENT_CATEGORY[self.type].value


class QualityError(BaseModel):
    """Incidencia de calidad de datos (lectura descartada, duplicado, esquema inválido…)."""

    device_id: str | None = None
    tipo: str
    sensor: str | None = None
    detalle: str
    valor_original: float | None = None
    cod_dedup: str
    simulated: bool = False
    detected_at: datetime = Field(default_factory=utcnow)


# --------------------------------------------------------------------------- estado
class DeviceStatus(BaseModel):
    device_id: str
    name: str
    adapter: AdapterKind
    simulated: bool
    connection: Connection
    connection_reason: str | None = None
    last_seen_at: datetime | None = None
    # hora de medición informada por el dispositivo (None si no tiene reloj UTC fiable)
    last_measurement_at: datetime | None = None
    # hora de la última telemetría aceptada (puede ser la de recepción) y el origen de la fecha
    last_reference_at: datetime | None = None
    last_timestamp_source: TimestampSource | None = None
    telemetry: Telemetry | None = None
    lockouts: list[Reason] = Field(default_factory=list)
    scenario: str | None = None
    sensor_status: dict[str, Quality] = Field(default_factory=dict)
    stale: bool = False


class DeviceInfo(BaseModel):
    id: str
    name: str
    adapter: AdapterKind
    simulated: bool
    description: str | None = None
    created_at: datetime | None = None


class AdapterHealth(BaseModel):
    device_id: str
    kind: AdapterKind
    simulated: bool
    state: Literal["running", "stopped", "error", "pending_validation"]
    connected: bool
    last_message_at: datetime | None = None
    last_error: str | None = None
    messages_received: int = 0
    invalid_messages: int = 0
    duplicates: int = 0
    reconnects: int = 0
    note: str | None = None
    # Dispositivo de sólo lectura: la fuente transmite pero NO admite órdenes ni configuración.
    read_only: bool = False
    # Diagnóstico específico del enlace (p. ej. puerto serial, velocidad, tramas descartadas).
    details: dict[str, Any] | None = None
