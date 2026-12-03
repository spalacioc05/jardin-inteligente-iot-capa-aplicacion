"""Catálogos de dominio con identificadores ESTABLES (espejo de `catalog_schema`).

Los identificadores nunca se renumeran: los `CHECK` de la base de datos y este módulo dependen de
ellos. Una prueba (`test_data_model.py`) verifica que coinciden con los catálogos sembrados por las
migraciones de SQLite (y la migración de Supabase usa los mismos valores).
"""

from __future__ import annotations

from enum import StrEnum

from app.domain.models import (
    AdapterKind,
    CommandKind,
    CommandState,
    Connection,
    EventType,
    Indicator,
    Mode,
    Quality,
    Reason,
    Severity,
    TimestampSource,
)


class EventCategory(StrEnum):
    ACTUADOR = "ACTUADOR"
    ALERTA = "ALERTA"
    SISTEMA = "SISTEMA"


class ActuatorKind(StrEnum):
    BOMBA = "bomba"
    ILUMINACION = "iluminacion"
    BUZZER = "buzzer"


class MessageType(StrEnum):
    TELEMETRIA = "telemetria"
    EVENTO = "evento"
    CONFIRMACION_COMANDO = "confirmacion_comando"
    ESTADO_CONFIGURACION = "estado_configuracion"


class MessageState(StrEnum):
    PROCESADO = "PROCESADO"
    DUPLICADO = "DUPLICADO"
    RECHAZADO = "RECHAZADO"


class QualityErrorType(StrEnum):
    FUERA_DE_RANGO = "FUERA_DE_RANGO"
    SENSOR_FALLO = "SENSOR_FALLO"
    ESQUEMA_INVALIDO = "ESQUEMA_INVALIDO"
    DUPLICADO = "DUPLICADO"
    FUERA_DE_ORDEN = "FUERA_DE_ORDEN"
    DISPOSITIVO_NO_REGISTRADO = "DISPOSITIVO_NO_REGISTRADO"
    RELOJ_NO_CONFIABLE = "RELOJ_NO_CONFIABLE"


class Unit(StrEnum):
    """Unidades de medida (catálogo `tbl_unidad_medida`)."""

    PORCENTAJE = "PORCENTAJE"
    CENTIMETRO = "CENTIMETRO"
    GRADO_CELSIUS = "GRADO_CELSIUS"
    CONTEO_ADC = "CONTEO_ADC"
    SEGUNDO = "SEGUNDO"
    LITRO_POR_HORA = "LITRO_POR_HORA"


class GpioMode(StrEnum):
    ENTRADA_ANALOGICA = "ENTRADA_ANALOGICA"
    ENTRADA_DIGITAL = "ENTRADA_DIGITAL"
    SALIDA_DIGITAL = "SALIDA_DIGITAL"
    SALIDA_PWM = "SALIDA_PWM"


# símbolo de cada unidad (columna `desc_simbolo`) y unidad de cada tipo de sensor
UNIT_SYMBOL: dict[Unit, str] = {
    Unit.PORCENTAJE: "%",
    Unit.CENTIMETRO: "cm",
    Unit.GRADO_CELSIUS: "°C",
    Unit.CONTEO_ADC: "ADC",
    Unit.SEGUNDO: "s",
    Unit.LITRO_POR_HORA: "L/h",
}
SENSOR_UNIT: dict[str, Unit] = {
    "suelo": Unit.PORCENTAJE,
    "distancia": Unit.CENTIMETRO,
    "luz": Unit.PORCENTAJE,
    "temperatura": Unit.GRADO_CELSIUS,
    "humedad_aire": Unit.PORCENTAJE,
}


class AuditAction(StrEnum):
    COMMAND_REQUEST = "command.request"
    COMMAND_BLOCKED = "command.blocked"
    CONFIG_UPDATE = "config.update"
    ADAPTER_SWITCH = "adapter.switch"
    SIMULATOR_SCENARIO = "simulator.scenario"
    SIMULATOR_FAULT = "simulator.fault"
    MAINTENANCE_CREATE = "maintenance.create"
    MAINTENANCE_VOID = "maintenance.void"
    PLANT_ASSIGN = "plant.assign"


class MaintenanceType(StrEnum):
    """Tipos de mantenimiento (catálogo `tbl_tipo_mantenimiento`, migración 9 de Supabase)."""

    CALIBRACION = "CALIBRACION"
    LIMPIEZA = "LIMPIEZA"
    REVISION = "REVISION"
    REEMPLAZO = "REEMPLAZO"
    RECARGA_TANQUE = "RECARGA_TANQUE"
    CABLEADO = "CABLEADO"
    OTRO = "OTRO"


class PlantGroup(StrEnum):
    """Grupo de planta (catálogo `tbl_grupo_planta`, migración 11 de Supabase)."""

    SUCULENTA_ROSETA = "suculenta_roseta"
    SUCULENTA_HOJA_GRUESA = "suculenta_hoja_gruesa"
    RASTRERA = "rastrera"
    INTERIOR = "interior"
    OTRA = "otra"


class DifficultyLevel(StrEnum):
    """Dificultad de cultivo (catálogo `tbl_nivel_dificultad`)."""

    FACIL = "facil"
    MEDIA = "media"
    DIFICIL = "dificil"


class BotanicalSource(StrEnum):
    """Fuente de datos botánicos (catálogo `tbl_fuente_datos_botanicos`)."""

    GBIF = "gbif"
    WIKIPEDIA_ES = "wikipedia_es"
    WIKIPEDIA_EN = "wikipedia_en"
    ASPCA = "aspca"
    WIKIMEDIA_COMMONS = "wikimedia_commons"
    PERENUAL = "perenual"
    CURADO_PROYECTO = "curado_proyecto"
    MANUAL_USUARIO = "manual_usuario"


class ImageLicense(StrEnum):
    """Familia de licencia reutilizable de una imagen (catálogo `tbl_licencia_imagen`)."""

    CC0 = "CC0"
    CC_BY = "CC_BY"
    CC_BY_SA = "CC_BY_SA"
    DOMINIO_PUBLICO = "DOMINIO_PUBLICO"


class IdentificationState(StrEnum):
    """Certeza de la identificación de la planta física (catálogo `tbl_estado_identificacion`)."""

    CONFIRMADA = "CONFIRMADA"
    TENTATIVA = "TENTATIVA"
    NO_CONFIRMADA = "NO_CONFIRMADA"


# piezas que no son sensor ni actuador pero sí se pueden mantener
STRUCTURAL_COMPONENTS = ("tanque", "manguera", "caja_circuitos", "estructura", "esp32")


class Role(StrEnum):
    ADMIN = "admin"
    OPERATOR = "operator"
    VIEWER = "viewer"


# cod → id (estables). Clave = nombre de la tabla de catálogo.
CATALOG_IDS: dict[str, dict[str, int]] = {
    "tbl_tipo_adaptador": {
        AdapterKind.SIMULATOR: 1,
        AdapterKind.HTTP: 2,
        AdapterKind.MQTT: 3,
        AdapterKind.RAINMAKER: 4,
        AdapterKind.NONE: 5,
        AdapterKind.SERIAL_USB: 6,
    },
    "tbl_estado_conexion": {Connection.ONLINE: 1, Connection.OFFLINE: 2, Connection.UNKNOWN: 3},
    "tbl_calidad_lectura": {Quality.OK: 1, Quality.INVALIDA: 2, Quality.SIN_DATO: 3},
    "tbl_indicador_tanque": {Indicator.VERDE: 1, Indicator.AMARILLO: 2, Indicator.ROJO: 3},
    "tbl_modo_operacion": {Mode.AUTO: 1, Mode.MANUAL: 2},
    "tbl_tipo_comando": {
        CommandKind.RIEGO_MANUAL: 1,
        CommandKind.ILUMINACION_MANUAL: 2,
        CommandKind.MODO_BOMBA: 3,
        CommandKind.MODO_ILUMINACION: 4,
    },
    "tbl_estado_comando": {
        CommandState.PENDIENTE: 1,
        CommandState.ENVIADO: 2,
        CommandState.CONFIRMADO: 3,
        CommandState.RECHAZADO: 4,
        CommandState.EXPIRADO: 5,
        CommandState.FALLIDO: 6,
    },
    "tbl_motivo_comando": {
        Reason.NIVEL_TANQUE_INSUFICIENTE: 1,
        Reason.EMERGENCIA_TANQUE: 2,
        Reason.SENSOR_DISTANCIA_INVALIDO: 3,
        Reason.SENSOR_SUELO_INVALIDO: 4,
        Reason.SUELO_HUMEDO: 5,
        Reason.REPOSO_OBLIGATORIO: 6,
        Reason.BOMBA_YA_ACTIVA: 7,
        Reason.MODO_AUTOMATICO_ACTIVO: 8,
        Reason.DURACION_INVALIDA: 9,
        Reason.COMANDO_EXPIRADO: 10,
        Reason.COMANDO_DUPLICADO: 11,
        Reason.DISPOSITIVO_DESCONECTADO: 12,
        Reason.ESTADO_DESCONOCIDO: 13,
        Reason.COMANDO_NO_SOPORTADO: 14,
        Reason.CONFIGURACION_INVALIDA: 15,
        Reason.ERROR_DE_ENVIO: 16,
        Reason.SIN_CONFIRMACION: 17,
    },
    "tbl_severidad": {Severity.INFO: 1, Severity.WARNING: 2, Severity.CRITICAL: 3},
    "tbl_categoria_evento": {
        EventCategory.ACTUADOR: 1,
        EventCategory.ALERTA: 2,
        EventCategory.SISTEMA: 3,
    },
    "tbl_tipo_evento": {
        EventType.PUMP_START: 1,
        EventType.PUMP_STOP: 2,
        EventType.LIGHT_ON: 3,
        EventType.LIGHT_OFF: 4,
        EventType.MODE_CHANGE: 5,
        EventType.TANK_EMERGENCY: 6,
        EventType.TANK_WARNING: 7,
        EventType.SENSOR_FAILURE: 8,
        EventType.DEVICE_OFFLINE: 9,
        EventType.COMMAND_REJECTED: 10,
        EventType.SAFETY_BLOCK: 11,
        EventType.SAFETY_INCONSISTENCY: 12,
        EventType.TANK_NORMAL: 13,
        EventType.SENSOR_RECOVERED: 14,
        EventType.DEVICE_ONLINE: 15,
        EventType.CONFIG_CHANGE: 16,
        EventType.CONFIG_APPLIED: 17,
        EventType.SYSTEM: 18,
    },
    "tbl_rol": {Role.ADMIN: 1, Role.OPERATOR: 2, Role.VIEWER: 3},
    "tbl_estado_configuracion": {
        "CONFIRMADA": 1,
        "PENDIENTE": 2,
        "RECHAZADA": 3,
        "SIN_CONFIRMAR": 4,
    },
    "tbl_origen_comando": {"local": 1, "cloud": 2},
    "tbl_tipo_sensor": {
        "suelo": 1,
        "distancia": 2,
        "luz": 3,
        "temperatura": 4,
        "humedad_aire": 5,
    },
    "tbl_tipo_actuador": {
        ActuatorKind.BOMBA: 1,
        ActuatorKind.ILUMINACION: 2,
        ActuatorKind.BUZZER: 3,
    },
    "tbl_tipo_mensaje": {
        MessageType.TELEMETRIA: 1,
        MessageType.EVENTO: 2,
        MessageType.CONFIRMACION_COMANDO: 3,
        MessageType.ESTADO_CONFIGURACION: 4,
    },
    "tbl_estado_mensaje": {
        MessageState.PROCESADO: 1,
        MessageState.DUPLICADO: 2,
        MessageState.RECHAZADO: 3,
    },
    "tbl_origen_fecha_medicion": {
        TimestampSource.DISPOSITIVO_UTC: 1,
        TimestampSource.RECEPCION: 2,
        TimestampSource.RELOJ_NO_CONFIABLE: 3,
    },
    "tbl_unidad_medida": {
        Unit.PORCENTAJE: 1,
        Unit.CENTIMETRO: 2,
        Unit.GRADO_CELSIUS: 3,
        Unit.CONTEO_ADC: 4,
        Unit.SEGUNDO: 5,
        Unit.LITRO_POR_HORA: 6,
    },
    "tbl_modo_gpio": {
        GpioMode.ENTRADA_ANALOGICA: 1,
        GpioMode.ENTRADA_DIGITAL: 2,
        GpioMode.SALIDA_DIGITAL: 3,
        GpioMode.SALIDA_PWM: 4,
    },
    "tbl_tipo_error_calidad": {
        QualityErrorType.FUERA_DE_RANGO: 1,
        QualityErrorType.SENSOR_FALLO: 2,
        QualityErrorType.ESQUEMA_INVALIDO: 3,
        QualityErrorType.DUPLICADO: 4,
        QualityErrorType.FUERA_DE_ORDEN: 5,
        QualityErrorType.DISPOSITIVO_NO_REGISTRADO: 6,
        QualityErrorType.RELOJ_NO_CONFIABLE: 7,
    },
    "tbl_tipo_accion_auditoria": {
        AuditAction.COMMAND_REQUEST: 1,
        AuditAction.COMMAND_BLOCKED: 2,
        AuditAction.CONFIG_UPDATE: 3,
        AuditAction.ADAPTER_SWITCH: 4,
        AuditAction.SIMULATOR_SCENARIO: 5,
        AuditAction.SIMULATOR_FAULT: 6,
        AuditAction.MAINTENANCE_CREATE: 7,
        AuditAction.MAINTENANCE_VOID: 8,
        AuditAction.PLANT_ASSIGN: 9,
    },
    "tbl_tipo_mantenimiento": {
        MaintenanceType.CALIBRACION: 1,
        MaintenanceType.LIMPIEZA: 2,
        MaintenanceType.REVISION: 3,
        MaintenanceType.REEMPLAZO: 4,
        MaintenanceType.RECARGA_TANQUE: 5,
        MaintenanceType.CABLEADO: 6,
        MaintenanceType.OTRO: 7,
    },
    "tbl_grupo_planta": {
        PlantGroup.SUCULENTA_ROSETA: 1,
        PlantGroup.SUCULENTA_HOJA_GRUESA: 2,
        PlantGroup.RASTRERA: 3,
        PlantGroup.INTERIOR: 4,
        PlantGroup.OTRA: 5,
    },
    "tbl_nivel_dificultad": {
        DifficultyLevel.FACIL: 1,
        DifficultyLevel.MEDIA: 2,
        DifficultyLevel.DIFICIL: 3,
    },
    "tbl_fuente_datos_botanicos": {
        BotanicalSource.GBIF: 1,
        BotanicalSource.WIKIPEDIA_ES: 2,
        BotanicalSource.WIKIPEDIA_EN: 3,
        BotanicalSource.ASPCA: 4,
        BotanicalSource.WIKIMEDIA_COMMONS: 5,
        BotanicalSource.PERENUAL: 6,
        BotanicalSource.CURADO_PROYECTO: 7,
        BotanicalSource.MANUAL_USUARIO: 8,
    },
    "tbl_licencia_imagen": {
        ImageLicense.CC0: 1,
        ImageLicense.CC_BY: 2,
        ImageLicense.CC_BY_SA: 3,
        ImageLicense.DOMINIO_PUBLICO: 4,
    },
    "tbl_estado_identificacion": {
        IdentificationState.CONFIRMADA: 1,
        IdentificationState.TENTATIVA: 2,
        IdentificationState.NO_CONFIRMADA: 3,
    },
}

# ids que usan los CHECK de las tablas (deben coincidir con la migración)
QUALITY_OK_ID = CATALOG_IDS["tbl_calidad_lectura"][Quality.OK]
TS_DEVICE_UTC_ID = CATALOG_IDS["tbl_origen_fecha_medicion"][TimestampSource.DISPOSITIVO_UTC]

# categoría de cada tipo de evento (determina la tabla destino)
EVENT_CATEGORY: dict[EventType, EventCategory] = {
    EventType.PUMP_START: EventCategory.ACTUADOR,
    EventType.PUMP_STOP: EventCategory.ACTUADOR,
    EventType.LIGHT_ON: EventCategory.ACTUADOR,
    EventType.LIGHT_OFF: EventCategory.ACTUADOR,
    EventType.MODE_CHANGE: EventCategory.ACTUADOR,
    EventType.TANK_EMERGENCY: EventCategory.ALERTA,
    EventType.TANK_WARNING: EventCategory.ALERTA,
    EventType.SENSOR_FAILURE: EventCategory.ALERTA,
    EventType.DEVICE_OFFLINE: EventCategory.ALERTA,
    EventType.COMMAND_REJECTED: EventCategory.ALERTA,
    EventType.SAFETY_BLOCK: EventCategory.ALERTA,
    EventType.SAFETY_INCONSISTENCY: EventCategory.ALERTA,
    EventType.TANK_NORMAL: EventCategory.SISTEMA,
    EventType.SENSOR_RECOVERED: EventCategory.SISTEMA,
    EventType.DEVICE_ONLINE: EventCategory.SISTEMA,
    EventType.CONFIG_CHANGE: EventCategory.SISTEMA,
    EventType.CONFIG_APPLIED: EventCategory.SISTEMA,
    EventType.SYSTEM: EventCategory.SISTEMA,
}

# evento de recuperación → alertas abiertas que cierra
RECOVERY_RESOLVES: dict[EventType, tuple[EventType, ...]] = {
    EventType.TANK_NORMAL: (EventType.TANK_EMERGENCY, EventType.TANK_WARNING),
    EventType.SENSOR_RECOVERED: (EventType.SENSOR_FAILURE,),
    EventType.DEVICE_ONLINE: (EventType.DEVICE_OFFLINE,),
}

ACTUATOR_OF_EVENT: dict[EventType, ActuatorKind] = {
    EventType.PUMP_START: ActuatorKind.BOMBA,
    EventType.PUMP_STOP: ActuatorKind.BOMBA,
    EventType.LIGHT_ON: ActuatorKind.ILUMINACION,
    EventType.LIGHT_OFF: ActuatorKind.ILUMINACION,
}


def actuator_fields(type_: EventType, details: dict) -> dict:
    """Campos tipados de un evento de actuador (se usan en SQLite y en el contrato del puente)."""
    actuator = ACTUATOR_OF_EVENT.get(type_) or ActuatorKind(details.get("actuador", "bomba"))
    activo = (
        True
        if type_ in (EventType.PUMP_START, EventType.LIGHT_ON)
        else False
        if type_ in (EventType.PUMP_STOP, EventType.LIGHT_OFF)
        else None
    )
    modo = details.get("modo")
    return {
        "actuador": actuator.value,
        "activo": activo,
        "modo": getattr(modo, "value", modo),
        "duracion_s": details.get("duration_s"),
        "duracion_estimada": bool(details.get("duracion_estimada", False)),
    }


def cid(table: str, cod: object) -> int:
    """id de catálogo para un código (acepta enums o texto). KeyError si no existe."""
    return CATALOG_IDS[table][cod.value if hasattr(cod, "value") else cod]  # type: ignore[index]


def cod_of(table: str, ident: int) -> str:
    for cod, i in CATALOG_IDS[table].items():
        if i == ident:
            return cod.value if hasattr(cod, "value") else cod  # type: ignore[return-value]
    raise KeyError(f"{table}: id {ident} desconocido")


_REVERSE: dict[str, dict[int, str]] = {
    t: {i: (c.value if hasattr(c, "value") else c) for c, i in m.items()}  # type: ignore[union-attr]
    for t, m in CATALOG_IDS.items()
}


def cod_for(table: str, ident: int | None) -> str | None:
    return None if ident is None else _REVERSE[table][ident]
