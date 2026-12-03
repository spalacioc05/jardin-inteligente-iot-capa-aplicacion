"""Constantes de negocio del firmware vigente (ESP32).

Los valores marcados como *límites críticos* NO son configurables desde la aplicación:
la ESP32 conserva la autoridad final y los aplica de forma independiente.
"""

from __future__ import annotations

SCHEMA_VERSION = 1

# Hora de medición enviada por el dispositivo: sólo es creíble si el reloj estaba sincronizado.
# Un ESP32 sin NTP arranca en 1970 (o 2000/2021 según el SDK): se descarta como medición.
MIN_PLAUSIBLE_DEVICE_TIME_ISO = "2020-01-01T00:00:00+00:00"
MAX_DEVICE_CLOCK_AHEAD_S = (
    600  # un reloj adelantado más de 10 min respecto a la recepción no es fiable
)

# Ultrasónico HC-SR04: rango válido de lectura
DISTANCE_MIN_VALID_CM = 2.0
DISTANCE_MAX_VALID_CM = 400.0

# Límites críticos del tanque (distancia sensor → agua)
PUMP_CUTOFF_DISTANCE_CM = 4.0  # >= 4 cm: bomba apagada
EMERGENCY_DISTANCE_CM = 5.0  # > 5 cm: emergencia (LED rojo + buzzer)

# Límites críticos de temporización de la bomba
PUMP_MAX_CONTINUOUS_S = 30
PUMP_MIN_REST_S = 5

# Calibración provisional del sensor de suelo (ADC 12 bits)
SOIL_DRY_ADC = 4095
SOIL_WET_ADC = 2100

# Caudal nominal de la bomba (NO es una medición): se usa sólo para estimar volumen
PUMP_NOMINAL_FLOW_L_PER_H = 240.0

# Valores iniciales configurables
DEFAULT_SOIL_THRESHOLD_PCT = 50.0
DEFAULT_LIGHT_THRESHOLD_PCT = 3.0
DEFAULT_MANUAL_DURATION_S = 10
DEFAULT_TELEMETRY_INTERVAL_S = 5

DEFAULT_COMMAND_TTL_S = 20
MAX_COMMAND_TTL_S = 120

CRITICAL_LIMITS: tuple[dict[str, object], ...] = (
    {
        "key": "distancia_corte_bomba_cm",
        "label": "Distancia de corte de bomba",
        "value": PUMP_CUTOFF_DISTANCE_CM,
        "unit": "cm",
        "description": "Con distancia ≥ 4 cm la bomba permanece apagada.",
    },
    {
        "key": "distancia_emergencia_cm",
        "label": "Distancia de emergencia del tanque",
        "value": EMERGENCY_DISTANCE_CM,
        "unit": "cm",
        "description": "Con distancia > 5 cm (o fallo del ultrasónico) se activa LED rojo y buzzer.",
    },
    {
        "key": "bomba_max_continua_s",
        "label": "Tiempo máximo de bomba continua",
        "value": PUMP_MAX_CONTINUOUS_S,
        "unit": "s",
        "description": "La bomba se detiene tras 30 s de activación continua.",
    },
    {
        "key": "bomba_reposo_min_s",
        "label": "Reposo mínimo de la bomba",
        "value": PUMP_MIN_REST_S,
        "unit": "s",
        "description": "Tras cada parada la bomba no puede reactivarse durante 5 s.",
    },
    {
        "key": "suelo_adc_seco",
        "label": "Calibración provisional: suelo seco",
        "value": SOIL_DRY_ADC,
        "unit": "ADC",
        "description": "Calibración provisional, pendiente de validar con el montaje físico.",
    },
    {
        "key": "suelo_adc_mojado",
        "label": "Calibración provisional: suelo mojado",
        "value": SOIL_WET_ADC,
        "unit": "ADC",
        "description": "Calibración provisional, pendiente de validar con el montaje físico.",
    },
)
