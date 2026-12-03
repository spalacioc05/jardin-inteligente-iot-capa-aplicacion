"""Modelo de datos v2: catálogos, núcleo normalizado, crudo, calidad, vistas y triggers.

Revisión base. Sustituye al esquema inicial previo (`devices`, `telemetry`, `events`, …) que nunca
se desplegó. El DDL de tablas está CONGELADO aquí (no depende de `app.*`): una migración ya
aplicada nunca debe cambiar; toda evolución futura es una revisión nueva.

Generado a partir de `app/infrastructure/persistence/tables.py`; vistas, triggers y semillas
escritos a mano. Ver `docs/datos/diccionario-datos.md`.
"""

from __future__ import annotations

from alembic import op

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None

TABLES_DDL = [
    """CREATE TABLE tbl_calidad_lectura (
	id_calidad_lectura SMALLINT NOT NULL, 
	cod_calidad_lectura VARCHAR(40) NOT NULL, 
	desc_calidad_lectura VARCHAR(200) NOT NULL, 
	es_activo BOOLEAN DEFAULT 1 NOT NULL, 
	PRIMARY KEY (id_calidad_lectura), 
	CONSTRAINT uq_calidad_lectura_cod UNIQUE (cod_calidad_lectura)
)""",
    """CREATE TABLE tbl_categoria_evento (
	id_categoria_evento SMALLINT NOT NULL, 
	cod_categoria_evento VARCHAR(40) NOT NULL, 
	desc_categoria_evento VARCHAR(200) NOT NULL, 
	es_activo BOOLEAN DEFAULT 1 NOT NULL, 
	PRIMARY KEY (id_categoria_evento), 
	CONSTRAINT uq_categoria_evento_cod UNIQUE (cod_categoria_evento)
)""",
    """CREATE TABLE tbl_cola_sincronizacion (
	id_cola INTEGER NOT NULL, 
	cod_tipo VARCHAR(30) NOT NULL, 
	cod_clave_dedup VARCHAR(300) NOT NULL, 
	payload JSON NOT NULL, 
	fecha_creacion DATETIME NOT NULL, 
	num_intentos INTEGER DEFAULT '0' NOT NULL, 
	fecha_proximo_intento DATETIME NOT NULL, 
	desc_ultimo_error TEXT, 
	cod_estado VARCHAR(10) DEFAULT 'pendiente' NOT NULL, 
	PRIMARY KEY (id_cola), 
	CONSTRAINT uq_cola_sincronizacion_dedup UNIQUE (cod_clave_dedup), 
	CONSTRAINT chk_cola_sincronizacion_tipo CHECK (cod_tipo IN ('telemetry', 'event', 'quality', 'command_result')), 
	CONSTRAINT chk_cola_sincronizacion_estado CHECK (cod_estado IN ('pendiente', 'muerto'))
)""",
    """CREATE INDEX idx_cola_sincronizacion_pendiente ON tbl_cola_sincronizacion (cod_estado, fecha_proximo_intento)""",
    """CREATE TABLE tbl_estado_comando (
	id_estado_comando SMALLINT NOT NULL, 
	cod_estado_comando VARCHAR(40) NOT NULL, 
	desc_estado_comando VARCHAR(200) NOT NULL, 
	es_terminal BOOLEAN NOT NULL, 
	es_activo BOOLEAN DEFAULT 1 NOT NULL, 
	PRIMARY KEY (id_estado_comando), 
	CONSTRAINT uq_estado_comando_cod UNIQUE (cod_estado_comando)
)""",
    """CREATE TABLE tbl_estado_conexion (
	id_estado_conexion SMALLINT NOT NULL, 
	cod_estado_conexion VARCHAR(40) NOT NULL, 
	desc_estado_conexion VARCHAR(200) NOT NULL, 
	es_activo BOOLEAN DEFAULT 1 NOT NULL, 
	PRIMARY KEY (id_estado_conexion), 
	CONSTRAINT uq_estado_conexion_cod UNIQUE (cod_estado_conexion)
)""",
    """CREATE TABLE tbl_estado_configuracion (
	id_estado_configuracion SMALLINT NOT NULL, 
	cod_estado_configuracion VARCHAR(40) NOT NULL, 
	desc_estado_configuracion VARCHAR(200) NOT NULL, 
	es_activo BOOLEAN DEFAULT 1 NOT NULL, 
	PRIMARY KEY (id_estado_configuracion), 
	CONSTRAINT uq_estado_configuracion_cod UNIQUE (cod_estado_configuracion)
)""",
    """CREATE TABLE tbl_estado_mensaje (
	id_estado_mensaje SMALLINT NOT NULL, 
	cod_estado_mensaje VARCHAR(40) NOT NULL, 
	desc_estado_mensaje VARCHAR(200) NOT NULL, 
	es_activo BOOLEAN DEFAULT 1 NOT NULL, 
	PRIMARY KEY (id_estado_mensaje), 
	CONSTRAINT uq_estado_mensaje_cod UNIQUE (cod_estado_mensaje)
)""",
    """CREATE TABLE tbl_indicador_tanque (
	id_indicador_tanque SMALLINT NOT NULL, 
	cod_indicador_tanque VARCHAR(40) NOT NULL, 
	desc_indicador_tanque VARCHAR(200) NOT NULL, 
	es_activo BOOLEAN DEFAULT 1 NOT NULL, 
	PRIMARY KEY (id_indicador_tanque), 
	CONSTRAINT uq_indicador_tanque_cod UNIQUE (cod_indicador_tanque)
)""",
    """CREATE TABLE tbl_modo_gpio (
	id_modo_gpio SMALLINT NOT NULL, 
	cod_modo_gpio VARCHAR(40) NOT NULL, 
	desc_modo_gpio VARCHAR(200) NOT NULL, 
	es_activo BOOLEAN DEFAULT 1 NOT NULL, 
	PRIMARY KEY (id_modo_gpio), 
	CONSTRAINT uq_modo_gpio_cod UNIQUE (cod_modo_gpio)
)""",
    """CREATE TABLE tbl_modo_operacion (
	id_modo_operacion SMALLINT NOT NULL, 
	cod_modo_operacion VARCHAR(40) NOT NULL, 
	desc_modo_operacion VARCHAR(200) NOT NULL, 
	es_activo BOOLEAN DEFAULT 1 NOT NULL, 
	PRIMARY KEY (id_modo_operacion), 
	CONSTRAINT uq_modo_operacion_cod UNIQUE (cod_modo_operacion)
)""",
    """CREATE TABLE tbl_motivo_comando (
	id_motivo_comando SMALLINT NOT NULL, 
	cod_motivo_comando VARCHAR(40) NOT NULL, 
	desc_motivo_comando VARCHAR(200) NOT NULL, 
	es_activo BOOLEAN DEFAULT 1 NOT NULL, 
	PRIMARY KEY (id_motivo_comando), 
	CONSTRAINT uq_motivo_comando_cod UNIQUE (cod_motivo_comando)
)""",
    """CREATE TABLE tbl_origen_comando (
	id_origen_comando SMALLINT NOT NULL, 
	cod_origen_comando VARCHAR(40) NOT NULL, 
	desc_origen_comando VARCHAR(200) NOT NULL, 
	es_activo BOOLEAN DEFAULT 1 NOT NULL, 
	PRIMARY KEY (id_origen_comando), 
	CONSTRAINT uq_origen_comando_cod UNIQUE (cod_origen_comando)
)""",
    """CREATE TABLE tbl_origen_fecha_medicion (
	id_origen_fecha_medicion SMALLINT NOT NULL, 
	cod_origen_fecha_medicion VARCHAR(40) NOT NULL, 
	desc_origen_fecha_medicion VARCHAR(200) NOT NULL, 
	es_activo BOOLEAN DEFAULT 1 NOT NULL, 
	PRIMARY KEY (id_origen_fecha_medicion), 
	CONSTRAINT uq_origen_fecha_medicion_cod UNIQUE (cod_origen_fecha_medicion)
)""",
    """CREATE TABLE tbl_rol (
	id_rol SMALLINT NOT NULL, 
	cod_rol VARCHAR(40) NOT NULL, 
	desc_rol VARCHAR(200) NOT NULL, 
	num_nivel SMALLINT NOT NULL, 
	es_activo BOOLEAN DEFAULT 1 NOT NULL, 
	PRIMARY KEY (id_rol), 
	CONSTRAINT uq_rol_cod UNIQUE (cod_rol)
)""",
    """CREATE TABLE tbl_severidad (
	id_severidad SMALLINT NOT NULL, 
	cod_severidad VARCHAR(40) NOT NULL, 
	desc_severidad VARCHAR(200) NOT NULL, 
	es_activo BOOLEAN DEFAULT 1 NOT NULL, 
	PRIMARY KEY (id_severidad), 
	CONSTRAINT uq_severidad_cod UNIQUE (cod_severidad)
)""",
    """CREATE TABLE tbl_tipo_accion_auditoria (
	id_tipo_accion_auditoria SMALLINT NOT NULL, 
	cod_tipo_accion_auditoria VARCHAR(40) NOT NULL, 
	desc_tipo_accion_auditoria VARCHAR(200) NOT NULL, 
	es_activo BOOLEAN DEFAULT 1 NOT NULL, 
	PRIMARY KEY (id_tipo_accion_auditoria), 
	CONSTRAINT uq_tipo_accion_auditoria_cod UNIQUE (cod_tipo_accion_auditoria)
)""",
    """CREATE TABLE tbl_tipo_actuador (
	id_tipo_actuador SMALLINT NOT NULL, 
	cod_tipo_actuador VARCHAR(40) NOT NULL, 
	desc_tipo_actuador VARCHAR(200) NOT NULL, 
	es_activo BOOLEAN DEFAULT 1 NOT NULL, 
	PRIMARY KEY (id_tipo_actuador), 
	CONSTRAINT uq_tipo_actuador_cod UNIQUE (cod_tipo_actuador)
)""",
    """CREATE TABLE tbl_tipo_adaptador (
	id_tipo_adaptador SMALLINT NOT NULL, 
	cod_tipo_adaptador VARCHAR(40) NOT NULL, 
	desc_tipo_adaptador VARCHAR(200) NOT NULL, 
	es_activo BOOLEAN DEFAULT 1 NOT NULL, 
	PRIMARY KEY (id_tipo_adaptador), 
	CONSTRAINT uq_tipo_adaptador_cod UNIQUE (cod_tipo_adaptador)
)""",
    """CREATE TABLE tbl_tipo_comando (
	id_tipo_comando SMALLINT NOT NULL, 
	cod_tipo_comando VARCHAR(40) NOT NULL, 
	desc_tipo_comando VARCHAR(200) NOT NULL, 
	es_activo BOOLEAN DEFAULT 1 NOT NULL, 
	PRIMARY KEY (id_tipo_comando), 
	CONSTRAINT uq_tipo_comando_cod UNIQUE (cod_tipo_comando)
)""",
    """CREATE TABLE tbl_tipo_error_calidad (
	id_tipo_error_calidad SMALLINT NOT NULL, 
	cod_tipo_error_calidad VARCHAR(40) NOT NULL, 
	desc_tipo_error_calidad VARCHAR(200) NOT NULL, 
	es_activo BOOLEAN DEFAULT 1 NOT NULL, 
	PRIMARY KEY (id_tipo_error_calidad), 
	CONSTRAINT uq_tipo_error_calidad_cod UNIQUE (cod_tipo_error_calidad)
)""",
    """CREATE TABLE tbl_tipo_mensaje (
	id_tipo_mensaje SMALLINT NOT NULL, 
	cod_tipo_mensaje VARCHAR(40) NOT NULL, 
	desc_tipo_mensaje VARCHAR(200) NOT NULL, 
	es_activo BOOLEAN DEFAULT 1 NOT NULL, 
	PRIMARY KEY (id_tipo_mensaje), 
	CONSTRAINT uq_tipo_mensaje_cod UNIQUE (cod_tipo_mensaje)
)""",
    """CREATE TABLE tbl_unidad_medida (
	id_unidad_medida SMALLINT NOT NULL, 
	cod_unidad_medida VARCHAR(40) NOT NULL, 
	desc_unidad_medida VARCHAR(200) NOT NULL, 
	desc_simbolo VARCHAR(10) NOT NULL, 
	es_activo BOOLEAN DEFAULT 1 NOT NULL, 
	PRIMARY KEY (id_unidad_medida), 
	CONSTRAINT uq_unidad_medida_cod UNIQUE (cod_unidad_medida)
)""",
    """CREATE TABLE tbl_dispositivo (
	id_dispositivo INTEGER NOT NULL, 
	cod_dispositivo VARCHAR(64) NOT NULL, 
	desc_nombre VARCHAR(120) NOT NULL, 
	desc_dispositivo TEXT, 
	id_tipo_adaptador SMALLINT NOT NULL, 
	es_simulado BOOLEAN NOT NULL, 
	fecha_creacion DATETIME NOT NULL, 
	fecha_actualizacion DATETIME NOT NULL, 
	PRIMARY KEY (id_dispositivo), 
	CONSTRAINT uq_dispositivo_cod UNIQUE (cod_dispositivo), 
	CONSTRAINT uq_dispositivo_simulado UNIQUE (id_dispositivo, es_simulado), 
	CONSTRAINT fk_dispositivo_tipo_adaptador FOREIGN KEY(id_tipo_adaptador) REFERENCES tbl_tipo_adaptador (id_tipo_adaptador)
)""",
    """CREATE TABLE tbl_tipo_evento (
	id_tipo_evento SMALLINT NOT NULL, 
	cod_tipo_evento VARCHAR(40) NOT NULL, 
	desc_tipo_evento VARCHAR(200) NOT NULL, 
	id_categoria_evento SMALLINT NOT NULL, 
	id_severidad_defecto SMALLINT NOT NULL, 
	es_activo BOOLEAN DEFAULT 1 NOT NULL, 
	PRIMARY KEY (id_tipo_evento), 
	CONSTRAINT uq_tipo_evento_cod UNIQUE (cod_tipo_evento), 
	CONSTRAINT fk_tipo_evento_categoria FOREIGN KEY(id_categoria_evento) REFERENCES tbl_categoria_evento (id_categoria_evento), 
	CONSTRAINT fk_tipo_evento_severidad FOREIGN KEY(id_severidad_defecto) REFERENCES tbl_severidad (id_severidad)
)""",
    """CREATE TABLE tbl_tipo_sensor (
	id_tipo_sensor SMALLINT NOT NULL, 
	cod_tipo_sensor VARCHAR(40) NOT NULL, 
	desc_tipo_sensor VARCHAR(200) NOT NULL, 
	id_unidad_medida SMALLINT NOT NULL, 
	es_activo BOOLEAN DEFAULT 1 NOT NULL, 
	PRIMARY KEY (id_tipo_sensor), 
	CONSTRAINT uq_tipo_sensor_cod UNIQUE (cod_tipo_sensor), 
	CONSTRAINT fk_tipo_sensor_unidad_medida FOREIGN KEY(id_unidad_medida) REFERENCES tbl_unidad_medida (id_unidad_medida)
)""",
    """CREATE TABLE tbl_actuador (
	id_actuador INTEGER NOT NULL, 
	id_dispositivo INTEGER NOT NULL, 
	id_tipo_actuador SMALLINT NOT NULL, 
	cod_actuador VARCHAR(40) NOT NULL, 
	desc_modelo VARCHAR(120), 
	es_activo BOOLEAN DEFAULT 1 NOT NULL, 
	fecha_creacion DATETIME NOT NULL, 
	PRIMARY KEY (id_actuador), 
	CONSTRAINT uq_actuador_dispositivo_cod UNIQUE (id_dispositivo, cod_actuador), 
	CONSTRAINT uq_actuador_dispositivo UNIQUE (id_actuador, id_dispositivo), 
	CONSTRAINT fk_actuador_dispositivo FOREIGN KEY(id_dispositivo) REFERENCES tbl_dispositivo (id_dispositivo) ON DELETE CASCADE, 
	CONSTRAINT fk_actuador_tipo_actuador FOREIGN KEY(id_tipo_actuador) REFERENCES tbl_tipo_actuador (id_tipo_actuador)
)""",
    """CREATE TABLE tbl_auditoria (
	id_auditoria INTEGER NOT NULL, 
	fecha_evento DATETIME NOT NULL, 
	desc_actor VARCHAR(120) NOT NULL, 
	id_rol SMALLINT, 
	id_tipo_accion_auditoria SMALLINT NOT NULL, 
	id_dispositivo INTEGER, 
	cod_objetivo VARCHAR(160), 
	detalle JSON NOT NULL, 
	PRIMARY KEY (id_auditoria), 
	CONSTRAINT fk_auditoria_rol FOREIGN KEY(id_rol) REFERENCES tbl_rol (id_rol), 
	CONSTRAINT fk_auditoria_tipo_accion FOREIGN KEY(id_tipo_accion_auditoria) REFERENCES tbl_tipo_accion_auditoria (id_tipo_accion_auditoria), 
	CONSTRAINT fk_auditoria_dispositivo FOREIGN KEY(id_dispositivo) REFERENCES tbl_dispositivo (id_dispositivo) ON DELETE SET NULL
)""",
    """CREATE INDEX idx_auditoria_fecha ON tbl_auditoria (fecha_evento)""",
    """CREATE TABLE tbl_comando (
	id_comando VARCHAR(36) NOT NULL, 
	id_dispositivo INTEGER NOT NULL, 
	id_tipo_comando SMALLINT NOT NULL, 
	es_activar BOOLEAN, 
	id_modo_operacion SMALLINT, 
	duracion_s INTEGER, 
	id_estado_comando SMALLINT NOT NULL, 
	id_motivo_comando SMALLINT, 
	id_origen_comando SMALLINT NOT NULL, 
	desc_solicitante VARCHAR(120) NOT NULL, 
	es_simulado BOOLEAN NOT NULL, 
	fecha_creacion DATETIME NOT NULL, 
	fecha_reclamo DATETIME, 
	fecha_envio DATETIME, 
	fecha_expiracion DATETIME NOT NULL, 
	fecha_resolucion DATETIME, 
	PRIMARY KEY (id_comando), 
	CONSTRAINT fk_comando_dispositivo_simulado FOREIGN KEY(id_dispositivo, es_simulado) REFERENCES tbl_dispositivo (id_dispositivo, es_simulado) ON DELETE CASCADE, 
	CONSTRAINT chk_comando_valor CHECK ((id_tipo_comando IN (1, 2) AND es_activar IS NOT NULL AND id_modo_operacion IS NULL) OR (id_tipo_comando IN (3, 4) AND es_activar IS NULL AND id_modo_operacion IS NOT NULL)), 
	CONSTRAINT chk_comando_duracion CHECK (duracion_s IS NULL OR (id_tipo_comando = 1 AND es_activar = 1 AND duracion_s BETWEEN 1 AND 30)), 
	CONSTRAINT fk_comando_tipo_comando FOREIGN KEY(id_tipo_comando) REFERENCES tbl_tipo_comando (id_tipo_comando), 
	CONSTRAINT fk_comando_modo_operacion FOREIGN KEY(id_modo_operacion) REFERENCES tbl_modo_operacion (id_modo_operacion), 
	CONSTRAINT fk_comando_estado_comando FOREIGN KEY(id_estado_comando) REFERENCES tbl_estado_comando (id_estado_comando), 
	CONSTRAINT fk_comando_motivo_comando FOREIGN KEY(id_motivo_comando) REFERENCES tbl_motivo_comando (id_motivo_comando), 
	CONSTRAINT fk_comando_origen_comando FOREIGN KEY(id_origen_comando) REFERENCES tbl_origen_comando (id_origen_comando)
)""",
    """CREATE INDEX idx_comando_dispositivo_fecha ON tbl_comando (id_dispositivo, fecha_creacion)""",
    """CREATE INDEX idx_comando_estado_expiracion ON tbl_comando (id_estado_comando, fecha_expiracion)""",
    """CREATE TABLE tbl_configuracion_version (
	id_configuracion_version INTEGER NOT NULL, 
	id_dispositivo INTEGER NOT NULL, 
	num_version INTEGER NOT NULL, 
	umbral_humedad_suelo_pct FLOAT NOT NULL, 
	umbral_iluminacion_pct FLOAT NOT NULL, 
	duracion_manual_s INTEGER NOT NULL, 
	intervalo_telemetria_s INTEGER NOT NULL, 
	desc_actor VARCHAR(120) NOT NULL, 
	id_origen_comando SMALLINT NOT NULL, 
	fecha_creacion DATETIME NOT NULL, 
	PRIMARY KEY (id_configuracion_version), 
	CONSTRAINT uq_configuracion_version UNIQUE (id_dispositivo, num_version), 
	CONSTRAINT chk_config_version_num CHECK (num_version >= 0), 
	CONSTRAINT chk_config_umbral_suelo CHECK (umbral_humedad_suelo_pct BETWEEN 0 AND 100), 
	CONSTRAINT chk_config_umbral_luz CHECK (umbral_iluminacion_pct BETWEEN 0 AND 100), 
	CONSTRAINT chk_config_duracion_manual CHECK (duracion_manual_s BETWEEN 1 AND 30), 
	CONSTRAINT chk_config_intervalo CHECK (intervalo_telemetria_s BETWEEN 2 AND 300), 
	CONSTRAINT fk_config_version_dispositivo FOREIGN KEY(id_dispositivo) REFERENCES tbl_dispositivo (id_dispositivo) ON DELETE CASCADE, 
	CONSTRAINT fk_config_version_origen FOREIGN KEY(id_origen_comando) REFERENCES tbl_origen_comando (id_origen_comando)
)""",
    """CREATE TABLE tbl_evento_sistema (
	id_evento_sistema INTEGER NOT NULL, 
	id_dispositivo INTEGER NOT NULL, 
	id_tipo_evento SMALLINT NOT NULL, 
	id_tipo_adaptador SMALLINT NOT NULL, 
	es_simulado BOOLEAN NOT NULL, 
	cod_dedup VARCHAR(300) NOT NULL, 
	desc_mensaje TEXT NOT NULL, 
	detalle JSON NOT NULL, 
	fecha_evento DATETIME NOT NULL, 
	fecha_recepcion DATETIME NOT NULL, 
	fecha_procesamiento DATETIME NOT NULL, 
	id_severidad SMALLINT NOT NULL, 
	PRIMARY KEY (id_evento_sistema), 
	CONSTRAINT fk_evento_sistema_dispositivo_simulado FOREIGN KEY(id_dispositivo, es_simulado) REFERENCES tbl_dispositivo (id_dispositivo, es_simulado) ON DELETE CASCADE, 
	CONSTRAINT uq_evento_sistema_dedup UNIQUE (id_dispositivo, cod_dedup), 
	CONSTRAINT fk_evento_sistema_tipo_evento FOREIGN KEY(id_tipo_evento) REFERENCES tbl_tipo_evento (id_tipo_evento), 
	CONSTRAINT fk_evento_sistema_tipo_adaptador FOREIGN KEY(id_tipo_adaptador) REFERENCES tbl_tipo_adaptador (id_tipo_adaptador), 
	CONSTRAINT fk_evento_sistema_severidad FOREIGN KEY(id_severidad) REFERENCES tbl_severidad (id_severidad)
)""",
    """CREATE INDEX idx_evento_sistema_dispositivo_fecha ON tbl_evento_sistema (id_dispositivo, fecha_evento)""",
    """CREATE TABLE tbl_mensaje_crudo (
	id_mensaje_crudo INTEGER NOT NULL, 
	id_dispositivo INTEGER, 
	cod_dispositivo_declarado VARCHAR(120) NOT NULL, 
	id_tipo_mensaje SMALLINT NOT NULL, 
	id_tipo_adaptador SMALLINT NOT NULL, 
	id_estado_mensaje SMALLINT NOT NULL, 
	es_simulado BOOLEAN NOT NULL, 
	cod_sesion_arranque VARCHAR(64), 
	num_secuencia INTEGER, 
	payload JSON NOT NULL, 
	fecha_recepcion DATETIME NOT NULL, 
	fecha_procesamiento DATETIME NOT NULL, 
	PRIMARY KEY (id_mensaje_crudo), 
	CONSTRAINT fk_mensaje_crudo_dispositivo_simulado FOREIGN KEY(id_dispositivo, es_simulado) REFERENCES tbl_dispositivo (id_dispositivo, es_simulado) ON DELETE CASCADE, 
	CONSTRAINT fk_mensaje_crudo_tipo_mensaje FOREIGN KEY(id_tipo_mensaje) REFERENCES tbl_tipo_mensaje (id_tipo_mensaje), 
	CONSTRAINT fk_mensaje_crudo_tipo_adaptador FOREIGN KEY(id_tipo_adaptador) REFERENCES tbl_tipo_adaptador (id_tipo_adaptador), 
	CONSTRAINT fk_mensaje_crudo_estado_mensaje FOREIGN KEY(id_estado_mensaje) REFERENCES tbl_estado_mensaje (id_estado_mensaje)
)""",
    """CREATE INDEX idx_mensaje_crudo_dispositivo_fecha ON tbl_mensaje_crudo (id_dispositivo, fecha_recepcion)""",
    """CREATE INDEX idx_mensaje_crudo_fecha ON tbl_mensaje_crudo (fecha_recepcion)""",
    """CREATE TABLE tbl_sensor (
	id_sensor INTEGER NOT NULL, 
	id_dispositivo INTEGER NOT NULL, 
	id_tipo_sensor SMALLINT NOT NULL, 
	cod_sensor VARCHAR(40) NOT NULL, 
	desc_modelo VARCHAR(120), 
	es_activo BOOLEAN DEFAULT 1 NOT NULL, 
	fecha_creacion DATETIME NOT NULL, 
	PRIMARY KEY (id_sensor), 
	CONSTRAINT uq_sensor_dispositivo_cod UNIQUE (id_dispositivo, cod_sensor), 
	CONSTRAINT uq_sensor_dispositivo UNIQUE (id_sensor, id_dispositivo), 
	CONSTRAINT fk_sensor_dispositivo FOREIGN KEY(id_dispositivo) REFERENCES tbl_dispositivo (id_dispositivo) ON DELETE CASCADE, 
	CONSTRAINT fk_sensor_tipo_sensor FOREIGN KEY(id_tipo_sensor) REFERENCES tbl_tipo_sensor (id_tipo_sensor)
)""",
    """CREATE TABLE tbl_sesion_arranque (
	id_sesion_arranque INTEGER NOT NULL, 
	id_dispositivo INTEGER NOT NULL, 
	cod_sesion_arranque VARCHAR(64) NOT NULL, 
	num_orden INTEGER NOT NULL, 
	es_sintetica BOOLEAN NOT NULL, 
	fecha_primer_mensaje DATETIME NOT NULL, 
	fecha_ultimo_mensaje DATETIME NOT NULL, 
	PRIMARY KEY (id_sesion_arranque), 
	CONSTRAINT uq_sesion_dispositivo_cod UNIQUE (id_dispositivo, cod_sesion_arranque), 
	CONSTRAINT uq_sesion_dispositivo_orden UNIQUE (id_dispositivo, num_orden), 
	CONSTRAINT chk_sesion_orden CHECK (num_orden >= 1), 
	CONSTRAINT fk_sesion_dispositivo FOREIGN KEY(id_dispositivo) REFERENCES tbl_dispositivo (id_dispositivo) ON DELETE CASCADE
)""",
    """CREATE TABLE tbl_alerta (
	id_alerta INTEGER NOT NULL, 
	id_dispositivo INTEGER NOT NULL, 
	id_tipo_evento SMALLINT NOT NULL, 
	id_tipo_adaptador SMALLINT NOT NULL, 
	es_simulado BOOLEAN NOT NULL, 
	cod_dedup VARCHAR(300) NOT NULL, 
	desc_mensaje TEXT NOT NULL, 
	detalle JSON NOT NULL, 
	fecha_evento DATETIME NOT NULL, 
	fecha_recepcion DATETIME NOT NULL, 
	fecha_procesamiento DATETIME NOT NULL, 
	id_severidad SMALLINT NOT NULL, 
	fecha_resolucion DATETIME, 
	id_comando VARCHAR(36), 
	PRIMARY KEY (id_alerta), 
	CONSTRAINT fk_alerta_dispositivo_simulado FOREIGN KEY(id_dispositivo, es_simulado) REFERENCES tbl_dispositivo (id_dispositivo, es_simulado) ON DELETE CASCADE, 
	CONSTRAINT uq_alerta_dedup UNIQUE (id_dispositivo, cod_dedup), 
	CONSTRAINT fk_alerta_tipo_evento FOREIGN KEY(id_tipo_evento) REFERENCES tbl_tipo_evento (id_tipo_evento), 
	CONSTRAINT fk_alerta_tipo_adaptador FOREIGN KEY(id_tipo_adaptador) REFERENCES tbl_tipo_adaptador (id_tipo_adaptador), 
	CONSTRAINT fk_alerta_severidad FOREIGN KEY(id_severidad) REFERENCES tbl_severidad (id_severidad), 
	CONSTRAINT fk_alerta_comando FOREIGN KEY(id_comando) REFERENCES tbl_comando (id_comando) ON DELETE SET NULL
)""",
    """CREATE INDEX idx_alerta_abierta ON tbl_alerta (id_dispositivo, id_tipo_evento, fecha_resolucion)""",
    """CREATE INDEX idx_alerta_dispositivo_fecha ON tbl_alerta (id_dispositivo, fecha_evento)""",
    """CREATE TABLE tbl_asignacion_gpio (
	id_asignacion_gpio INTEGER NOT NULL, 
	id_dispositivo INTEGER NOT NULL, 
	num_gpio SMALLINT NOT NULL, 
	id_modo_gpio SMALLINT NOT NULL, 
	id_sensor INTEGER, 
	id_actuador INTEGER, 
	desc_funcion VARCHAR(60), 
	fecha_creacion DATETIME NOT NULL, 
	PRIMARY KEY (id_asignacion_gpio), 
	CONSTRAINT fk_gpio_sensor_dispositivo FOREIGN KEY(id_sensor, id_dispositivo) REFERENCES tbl_sensor (id_sensor, id_dispositivo) ON DELETE CASCADE, 
	CONSTRAINT fk_gpio_actuador_dispositivo FOREIGN KEY(id_actuador, id_dispositivo) REFERENCES tbl_actuador (id_actuador, id_dispositivo) ON DELETE CASCADE, 
	CONSTRAINT uq_gpio_dispositivo_pin UNIQUE (id_dispositivo, num_gpio), 
	CONSTRAINT chk_gpio_numero CHECK (num_gpio BETWEEN 0 AND 48), 
	CONSTRAINT chk_gpio_sensor_o_actuador CHECK ((id_sensor IS NOT NULL) <> (id_actuador IS NOT NULL)), 
	CONSTRAINT fk_gpio_dispositivo FOREIGN KEY(id_dispositivo) REFERENCES tbl_dispositivo (id_dispositivo) ON DELETE CASCADE, 
	CONSTRAINT fk_gpio_modo_gpio FOREIGN KEY(id_modo_gpio) REFERENCES tbl_modo_gpio (id_modo_gpio)
)""",
    """CREATE TABLE tbl_configuracion_dispositivo (
	id_dispositivo INTEGER NOT NULL, 
	num_version_deseada INTEGER NOT NULL, 
	num_version_aplicada INTEGER, 
	id_estado_configuracion SMALLINT NOT NULL, 
	desc_motivo_rechazo VARCHAR(200), 
	fecha_aplicacion DATETIME, 
	fecha_actualizacion DATETIME NOT NULL, 
	PRIMARY KEY (id_dispositivo), 
	CONSTRAINT fk_config_dispositivo_version_deseada FOREIGN KEY(id_dispositivo, num_version_deseada) REFERENCES tbl_configuracion_version (id_dispositivo, num_version), 
	CONSTRAINT fk_config_dispositivo_version_aplicada FOREIGN KEY(id_dispositivo, num_version_aplicada) REFERENCES tbl_configuracion_version (id_dispositivo, num_version), 
	CONSTRAINT fk_config_dispositivo_dispositivo FOREIGN KEY(id_dispositivo) REFERENCES tbl_dispositivo (id_dispositivo) ON DELETE CASCADE, 
	CONSTRAINT fk_config_dispositivo_estado FOREIGN KEY(id_estado_configuracion) REFERENCES tbl_estado_configuracion (id_estado_configuracion)
)""",
    """CREATE TABLE tbl_confirmacion_comando (
	id_confirmacion INTEGER NOT NULL, 
	id_comando VARCHAR(36) NOT NULL, 
	id_estado_comando SMALLINT NOT NULL, 
	id_motivo_comando SMALLINT, 
	desc_motivo_dispositivo VARCHAR(200), 
	es_bomba_activa BOOLEAN, 
	es_iluminacion_activa BOOLEAN, 
	fecha_confirmacion DATETIME NOT NULL, 
	fecha_recepcion DATETIME NOT NULL, 
	fecha_procesamiento DATETIME NOT NULL, 
	PRIMARY KEY (id_confirmacion), 
	CONSTRAINT uq_confirmacion_dedup UNIQUE (id_comando, id_estado_comando, fecha_confirmacion), 
	CONSTRAINT fk_confirmacion_comando FOREIGN KEY(id_comando) REFERENCES tbl_comando (id_comando) ON DELETE CASCADE, 
	CONSTRAINT fk_confirmacion_estado_comando FOREIGN KEY(id_estado_comando) REFERENCES tbl_estado_comando (id_estado_comando), 
	CONSTRAINT fk_confirmacion_motivo_comando FOREIGN KEY(id_motivo_comando) REFERENCES tbl_motivo_comando (id_motivo_comando)
)""",
    """CREATE INDEX idx_confirmacion_comando ON tbl_confirmacion_comando (id_comando)""",
    """CREATE TABLE tbl_error_calidad (
	id_error_calidad INTEGER NOT NULL, 
	id_dispositivo INTEGER, 
	id_mensaje_crudo INTEGER, 
	id_tipo_error_calidad SMALLINT NOT NULL, 
	id_tipo_sensor SMALLINT, 
	desc_detalle TEXT NOT NULL, 
	valor_original FLOAT, 
	cod_dedup VARCHAR(300) NOT NULL, 
	es_simulado BOOLEAN NOT NULL, 
	fecha_deteccion DATETIME NOT NULL, 
	PRIMARY KEY (id_error_calidad), 
	CONSTRAINT fk_error_calidad_dispositivo_simulado FOREIGN KEY(id_dispositivo, es_simulado) REFERENCES tbl_dispositivo (id_dispositivo, es_simulado) ON DELETE CASCADE, 
	CONSTRAINT uq_error_calidad_dedup UNIQUE (id_dispositivo, cod_dedup), 
	CONSTRAINT fk_error_calidad_mensaje_crudo FOREIGN KEY(id_mensaje_crudo) REFERENCES tbl_mensaje_crudo (id_mensaje_crudo) ON DELETE SET NULL, 
	CONSTRAINT fk_error_calidad_tipo FOREIGN KEY(id_tipo_error_calidad) REFERENCES tbl_tipo_error_calidad (id_tipo_error_calidad), 
	CONSTRAINT fk_error_calidad_tipo_sensor FOREIGN KEY(id_tipo_sensor) REFERENCES tbl_tipo_sensor (id_tipo_sensor)
)""",
    """CREATE INDEX idx_error_calidad_dispositivo_fecha ON tbl_error_calidad (id_dispositivo, fecha_deteccion)""",
    """CREATE TABLE tbl_estado_actual (
	id_dispositivo INTEGER NOT NULL, 
	id_sesion_arranque INTEGER, 
	num_orden_sesion INTEGER, 
	num_secuencia INTEGER, 
	fecha_medicion DATETIME, 
	fecha_recepcion DATETIME, 
	fecha_procesamiento DATETIME, 
	fecha_referencia DATETIME, 
	id_origen_fecha_medicion SMALLINT, 
	humedad_suelo FLOAT, 
	adc_suelo INTEGER, 
	adc_suelo_crudo INTEGER, 
	distancia_tanque_cm FLOAT, 
	iluminacion_pct FLOAT, 
	adc_luz INTEGER, 
	adc_luz_crudo INTEGER, 
	temperatura_ambiente FLOAT, 
	humedad_ambiente FLOAT, 
	es_bomba_activa BOOLEAN, 
	es_iluminacion_activa BOOLEAN, 
	es_buzzer_activo BOOLEAN, 
	es_bloqueo_tiempo BOOLEAN, 
	es_emergencia BOOLEAN, 
	id_indicador_tanque SMALLINT, 
	id_modo_bomba SMALLINT, 
	id_modo_iluminacion SMALLINT, 
	num_version_configuracion INTEGER, 
	id_calidad_suelo SMALLINT, 
	id_calidad_distancia SMALLINT, 
	id_calidad_luz SMALLINT, 
	id_calidad_temperatura SMALLINT, 
	id_calidad_humedad_aire SMALLINT, 
	fecha_ultimo_mensaje DATETIME, 
	id_estado_conexion SMALLINT NOT NULL, 
	desc_motivo_conexion VARCHAR(200), 
	fecha_actualizacion DATETIME NOT NULL, 
	PRIMARY KEY (id_dispositivo), 
	CONSTRAINT chk_estado_actual_humedad_suelo_rango CHECK (humedad_suelo IS NULL OR humedad_suelo BETWEEN 0 AND 100), 
	CONSTRAINT chk_estado_actual_adc_suelo_rango CHECK (adc_suelo IS NULL OR adc_suelo BETWEEN 0 AND 4095), 
	CONSTRAINT chk_estado_actual_adc_suelo_crudo_rango CHECK (adc_suelo_crudo IS NULL OR adc_suelo_crudo BETWEEN 0 AND 4095), 
	CONSTRAINT chk_estado_actual_distancia_tanque_cm_rango CHECK (distancia_tanque_cm IS NULL OR distancia_tanque_cm BETWEEN 2 AND 400), 
	CONSTRAINT chk_estado_actual_iluminacion_pct_rango CHECK (iluminacion_pct IS NULL OR iluminacion_pct BETWEEN 0 AND 100), 
	CONSTRAINT chk_estado_actual_adc_luz_rango CHECK (adc_luz IS NULL OR adc_luz BETWEEN 0 AND 4095), 
	CONSTRAINT chk_estado_actual_adc_luz_crudo_rango CHECK (adc_luz_crudo IS NULL OR adc_luz_crudo BETWEEN 0 AND 4095), 
	CONSTRAINT chk_estado_actual_temperatura_ambiente_rango CHECK (temperatura_ambiente IS NULL OR temperatura_ambiente BETWEEN -40 AND 125), 
	CONSTRAINT chk_estado_actual_humedad_ambiente_rango CHECK (humedad_ambiente IS NULL OR humedad_ambiente BETWEEN 0 AND 100), 
	CONSTRAINT chk_estado_actual_version_configuracion CHECK (num_version_configuracion IS NULL OR num_version_configuracion >= 0), 
	CONSTRAINT chk_estado_actual_calidad_suelo CHECK (humedad_suelo IS NULL OR id_calidad_suelo = 1), 
	CONSTRAINT chk_estado_actual_calidad_distancia CHECK (distancia_tanque_cm IS NULL OR id_calidad_distancia = 1), 
	CONSTRAINT chk_estado_actual_calidad_luz CHECK (iluminacion_pct IS NULL OR id_calidad_luz = 1), 
	CONSTRAINT chk_estado_actual_calidad_temperatura CHECK (temperatura_ambiente IS NULL OR id_calidad_temperatura = 1), 
	CONSTRAINT chk_estado_actual_calidad_humedad_aire CHECK (humedad_ambiente IS NULL OR id_calidad_humedad_aire = 1), 
	CONSTRAINT chk_estado_actual_origen_fecha CHECK (id_origen_fecha_medicion IS NULL OR ((id_origen_fecha_medicion = 1) = (fecha_medicion IS NOT NULL))), 
	CONSTRAINT fk_estado_actual_dispositivo FOREIGN KEY(id_dispositivo) REFERENCES tbl_dispositivo (id_dispositivo) ON DELETE CASCADE, 
	CONSTRAINT fk_estado_actual_sesion_arranque FOREIGN KEY(id_sesion_arranque) REFERENCES tbl_sesion_arranque (id_sesion_arranque), 
	CONSTRAINT fk_estado_actual_origen_fecha_medicion FOREIGN KEY(id_origen_fecha_medicion) REFERENCES tbl_origen_fecha_medicion (id_origen_fecha_medicion), 
	CONSTRAINT fk_estado_actual_indicador_tanque FOREIGN KEY(id_indicador_tanque) REFERENCES tbl_indicador_tanque (id_indicador_tanque), 
	CONSTRAINT fk_estado_actual_modo_bomba FOREIGN KEY(id_modo_bomba) REFERENCES tbl_modo_operacion (id_modo_operacion), 
	CONSTRAINT fk_estado_actual_modo_iluminacion FOREIGN KEY(id_modo_iluminacion) REFERENCES tbl_modo_operacion (id_modo_operacion), 
	CONSTRAINT fk_estado_actual_calidad_suelo FOREIGN KEY(id_calidad_suelo) REFERENCES tbl_calidad_lectura (id_calidad_lectura), 
	CONSTRAINT fk_estado_actual_calidad_distancia FOREIGN KEY(id_calidad_distancia) REFERENCES tbl_calidad_lectura (id_calidad_lectura), 
	CONSTRAINT fk_estado_actual_calidad_luz FOREIGN KEY(id_calidad_luz) REFERENCES tbl_calidad_lectura (id_calidad_lectura), 
	CONSTRAINT fk_estado_actual_calidad_temperatura FOREIGN KEY(id_calidad_temperatura) REFERENCES tbl_calidad_lectura (id_calidad_lectura), 
	CONSTRAINT fk_estado_actual_calidad_humedad_aire FOREIGN KEY(id_calidad_humedad_aire) REFERENCES tbl_calidad_lectura (id_calidad_lectura), 
	CONSTRAINT fk_estado_actual_estado_conexion FOREIGN KEY(id_estado_conexion) REFERENCES tbl_estado_conexion (id_estado_conexion)
)""",
    """CREATE TABLE tbl_evento_actuador (
	id_evento_actuador INTEGER NOT NULL, 
	id_dispositivo INTEGER NOT NULL, 
	id_tipo_evento SMALLINT NOT NULL, 
	id_tipo_adaptador SMALLINT NOT NULL, 
	es_simulado BOOLEAN NOT NULL, 
	cod_dedup VARCHAR(300) NOT NULL, 
	desc_mensaje TEXT NOT NULL, 
	detalle JSON NOT NULL, 
	fecha_evento DATETIME NOT NULL, 
	fecha_recepcion DATETIME NOT NULL, 
	fecha_procesamiento DATETIME NOT NULL, 
	id_tipo_actuador SMALLINT NOT NULL, 
	es_activo BOOLEAN, 
	id_modo_operacion SMALLINT, 
	duracion_s INTEGER, 
	es_duracion_estimada BOOLEAN DEFAULT '0' NOT NULL, 
	id_comando VARCHAR(36), 
	PRIMARY KEY (id_evento_actuador), 
	CONSTRAINT fk_evento_actuador_dispositivo_simulado FOREIGN KEY(id_dispositivo, es_simulado) REFERENCES tbl_dispositivo (id_dispositivo, es_simulado) ON DELETE CASCADE, 
	CONSTRAINT uq_evento_actuador_dedup UNIQUE (id_dispositivo, cod_dedup), 
	CONSTRAINT chk_evento_actuador_duracion CHECK (duracion_s IS NULL OR duracion_s >= 0), 
	CONSTRAINT fk_evento_actuador_tipo_evento FOREIGN KEY(id_tipo_evento) REFERENCES tbl_tipo_evento (id_tipo_evento), 
	CONSTRAINT fk_evento_actuador_tipo_adaptador FOREIGN KEY(id_tipo_adaptador) REFERENCES tbl_tipo_adaptador (id_tipo_adaptador), 
	CONSTRAINT fk_evento_actuador_tipo_actuador FOREIGN KEY(id_tipo_actuador) REFERENCES tbl_tipo_actuador (id_tipo_actuador), 
	CONSTRAINT fk_evento_actuador_modo_operacion FOREIGN KEY(id_modo_operacion) REFERENCES tbl_modo_operacion (id_modo_operacion), 
	CONSTRAINT fk_evento_actuador_comando FOREIGN KEY(id_comando) REFERENCES tbl_comando (id_comando) ON DELETE SET NULL
)""",
    """CREATE INDEX idx_evento_actuador_dispositivo_fecha ON tbl_evento_actuador (id_dispositivo, fecha_evento)""",
    """CREATE TABLE tbl_telemetria (
	id_telemetria INTEGER NOT NULL, 
	id_dispositivo INTEGER NOT NULL, 
	id_sesion_arranque INTEGER NOT NULL, 
	num_secuencia INTEGER NOT NULL, 
	id_mensaje_crudo INTEGER, 
	id_tipo_adaptador SMALLINT NOT NULL, 
	es_simulado BOOLEAN NOT NULL, 
	fecha_medicion DATETIME, 
	fecha_recepcion DATETIME NOT NULL, 
	fecha_procesamiento DATETIME NOT NULL, 
	fecha_referencia DATETIME NOT NULL, 
	id_origen_fecha_medicion SMALLINT NOT NULL, 
	humedad_suelo FLOAT, 
	adc_suelo INTEGER, 
	adc_suelo_crudo INTEGER, 
	distancia_tanque_cm FLOAT, 
	iluminacion_pct FLOAT, 
	adc_luz INTEGER, 
	adc_luz_crudo INTEGER, 
	temperatura_ambiente FLOAT, 
	humedad_ambiente FLOAT, 
	es_bomba_activa BOOLEAN NOT NULL, 
	es_iluminacion_activa BOOLEAN NOT NULL, 
	es_buzzer_activo BOOLEAN NOT NULL, 
	es_bloqueo_tiempo BOOLEAN NOT NULL, 
	es_emergencia BOOLEAN, 
	id_indicador_tanque SMALLINT, 
	id_modo_bomba SMALLINT, 
	id_modo_iluminacion SMALLINT, 
	num_version_configuracion INTEGER, 
	id_calidad_suelo SMALLINT NOT NULL, 
	id_calidad_distancia SMALLINT NOT NULL, 
	id_calidad_luz SMALLINT NOT NULL, 
	id_calidad_temperatura SMALLINT NOT NULL, 
	id_calidad_humedad_aire SMALLINT NOT NULL, 
	num_version_esquema INTEGER DEFAULT '1' NOT NULL, 
	PRIMARY KEY (id_telemetria), 
	CONSTRAINT chk_telemetria_humedad_suelo_rango CHECK (humedad_suelo IS NULL OR humedad_suelo BETWEEN 0 AND 100), 
	CONSTRAINT chk_telemetria_adc_suelo_rango CHECK (adc_suelo IS NULL OR adc_suelo BETWEEN 0 AND 4095), 
	CONSTRAINT chk_telemetria_adc_suelo_crudo_rango CHECK (adc_suelo_crudo IS NULL OR adc_suelo_crudo BETWEEN 0 AND 4095), 
	CONSTRAINT chk_telemetria_distancia_tanque_cm_rango CHECK (distancia_tanque_cm IS NULL OR distancia_tanque_cm BETWEEN 2 AND 400), 
	CONSTRAINT chk_telemetria_iluminacion_pct_rango CHECK (iluminacion_pct IS NULL OR iluminacion_pct BETWEEN 0 AND 100), 
	CONSTRAINT chk_telemetria_adc_luz_rango CHECK (adc_luz IS NULL OR adc_luz BETWEEN 0 AND 4095), 
	CONSTRAINT chk_telemetria_adc_luz_crudo_rango CHECK (adc_luz_crudo IS NULL OR adc_luz_crudo BETWEEN 0 AND 4095), 
	CONSTRAINT chk_telemetria_temperatura_ambiente_rango CHECK (temperatura_ambiente IS NULL OR temperatura_ambiente BETWEEN -40 AND 125), 
	CONSTRAINT chk_telemetria_humedad_ambiente_rango CHECK (humedad_ambiente IS NULL OR humedad_ambiente BETWEEN 0 AND 100), 
	CONSTRAINT chk_telemetria_version_configuracion CHECK (num_version_configuracion IS NULL OR num_version_configuracion >= 0), 
	CONSTRAINT chk_telemetria_calidad_suelo CHECK (humedad_suelo IS NULL OR id_calidad_suelo = 1), 
	CONSTRAINT chk_telemetria_calidad_distancia CHECK (distancia_tanque_cm IS NULL OR id_calidad_distancia = 1), 
	CONSTRAINT chk_telemetria_calidad_luz CHECK (iluminacion_pct IS NULL OR id_calidad_luz = 1), 
	CONSTRAINT chk_telemetria_calidad_temperatura CHECK (temperatura_ambiente IS NULL OR id_calidad_temperatura = 1), 
	CONSTRAINT chk_telemetria_calidad_humedad_aire CHECK (humedad_ambiente IS NULL OR id_calidad_humedad_aire = 1), 
	CONSTRAINT fk_telemetria_dispositivo_simulado FOREIGN KEY(id_dispositivo, es_simulado) REFERENCES tbl_dispositivo (id_dispositivo, es_simulado) ON DELETE CASCADE, 
	CONSTRAINT uq_telemetria_dedup UNIQUE (id_dispositivo, id_sesion_arranque, num_secuencia), 
	CONSTRAINT chk_telemetria_secuencia CHECK (num_secuencia >= 0), 
	CONSTRAINT chk_telemetria_origen_fecha CHECK ((id_origen_fecha_medicion = 1 AND fecha_medicion IS NOT NULL AND fecha_referencia = fecha_medicion) OR (id_origen_fecha_medicion <> 1 AND fecha_medicion IS NULL AND fecha_referencia = fecha_recepcion)), 
	CONSTRAINT fk_telemetria_sesion_arranque FOREIGN KEY(id_sesion_arranque) REFERENCES tbl_sesion_arranque (id_sesion_arranque), 
	CONSTRAINT fk_telemetria_mensaje_crudo FOREIGN KEY(id_mensaje_crudo) REFERENCES tbl_mensaje_crudo (id_mensaje_crudo) ON DELETE SET NULL, 
	CONSTRAINT fk_telemetria_tipo_adaptador FOREIGN KEY(id_tipo_adaptador) REFERENCES tbl_tipo_adaptador (id_tipo_adaptador), 
	CONSTRAINT fk_telemetria_origen_fecha_medicion FOREIGN KEY(id_origen_fecha_medicion) REFERENCES tbl_origen_fecha_medicion (id_origen_fecha_medicion), 
	CONSTRAINT fk_telemetria_indicador_tanque FOREIGN KEY(id_indicador_tanque) REFERENCES tbl_indicador_tanque (id_indicador_tanque), 
	CONSTRAINT fk_telemetria_modo_bomba FOREIGN KEY(id_modo_bomba) REFERENCES tbl_modo_operacion (id_modo_operacion), 
	CONSTRAINT fk_telemetria_modo_iluminacion FOREIGN KEY(id_modo_iluminacion) REFERENCES tbl_modo_operacion (id_modo_operacion), 
	CONSTRAINT fk_telemetria_calidad_suelo FOREIGN KEY(id_calidad_suelo) REFERENCES tbl_calidad_lectura (id_calidad_lectura), 
	CONSTRAINT fk_telemetria_calidad_distancia FOREIGN KEY(id_calidad_distancia) REFERENCES tbl_calidad_lectura (id_calidad_lectura), 
	CONSTRAINT fk_telemetria_calidad_luz FOREIGN KEY(id_calidad_luz) REFERENCES tbl_calidad_lectura (id_calidad_lectura), 
	CONSTRAINT fk_telemetria_calidad_temperatura FOREIGN KEY(id_calidad_temperatura) REFERENCES tbl_calidad_lectura (id_calidad_lectura), 
	CONSTRAINT fk_telemetria_calidad_humedad_aire FOREIGN KEY(id_calidad_humedad_aire) REFERENCES tbl_calidad_lectura (id_calidad_lectura)
)""",
    """CREATE INDEX idx_telemetria_dispositivo_fecha ON tbl_telemetria (id_dispositivo, fecha_referencia)""",
    """CREATE INDEX idx_telemetria_fecha ON tbl_telemetria (fecha_referencia)""",
]

SEED = [('tbl_calidad_lectura',
  ['id_calidad_lectura', 'cod_calidad_lectura', 'desc_calidad_lectura'],
  [[1, 'OK', 'Lectura válida'],
   [2, 'INVALIDA', 'Lectura fuera de rango o sensor con fallo'],
   [3, 'SIN_DATO', 'Sin lectura']]),
 ('tbl_categoria_evento',
  ['id_categoria_evento', 'cod_categoria_evento', 'desc_categoria_evento'],
  [[1, 'ACTUADOR', 'Eventos de actuadores'], [2, 'ALERTA', 'Alertas'], [3, 'SISTEMA', 'Eventos de sistema']]),
 ('tbl_estado_comando',
  ['id_estado_comando', 'cod_estado_comando', 'desc_estado_comando', 'es_terminal'],
  [[1, 'PENDIENTE', 'Creado, aún no entregado', False],
   [2, 'ENVIADO', 'Entregado al dispositivo, sin confirmar', False],
   [3, 'CONFIRMADO', 'Confirmado por el dispositivo', True],
   [4, 'RECHAZADO', 'Rechazado por validación o por el dispositivo', True],
   [5, 'EXPIRADO', 'Caducó sin confirmación', True],
   [6, 'FALLIDO', 'No pudo entregarse', True]]),
 ('tbl_estado_conexion',
  ['id_estado_conexion', 'cod_estado_conexion', 'desc_estado_conexion'],
  [[1, 'ONLINE', 'Recibiendo datos'],
   [2, 'OFFLINE', 'Sin mensajes'],
   [3, 'UNKNOWN', 'Sin datos suficientes para afirmarlo']]),
 ('tbl_estado_configuracion',
  ['id_estado_configuracion', 'cod_estado_configuracion', 'desc_estado_configuracion'],
  [[1, 'CONFIRMADA', 'Aplicada y confirmada por el dispositivo'],
   [2, 'PENDIENTE', 'Deseada, a la espera de confirmación'],
   [3, 'RECHAZADA', 'Rechazada por el dispositivo'],
   [4, 'SIN_CONFIRMAR', 'Sin confirmación inicial']]),
 ('tbl_estado_mensaje',
  ['id_estado_mensaje', 'cod_estado_mensaje', 'desc_estado_mensaje'],
  [[1, 'PROCESADO', 'Procesado'],
   [2, 'DUPLICADO', 'Duplicado descartado'],
   [3, 'RECHAZADO', 'Rechazado por validación']]),
 ('tbl_indicador_tanque',
  ['id_indicador_tanque', 'cod_indicador_tanque', 'desc_indicador_tanque'],
  [[1, 'VERDE', 'Nivel normal (< 4 cm)'],
   [2, 'AMARILLO', 'Advertencia (4–5 cm)'],
   [3, 'ROJO', 'Emergencia (> 5 cm o sensor inválido)']]),
 ('tbl_modo_gpio',
  ['id_modo_gpio', 'cod_modo_gpio', 'desc_modo_gpio'],
  [[1, 'ENTRADA_ANALOGICA', 'Entrada analógica (ADC)'],
   [2, 'ENTRADA_DIGITAL', 'Entrada digital'],
   [3, 'SALIDA_DIGITAL', 'Salida digital'],
   [4, 'SALIDA_PWM', 'Salida PWM']]),
 ('tbl_modo_operacion',
  ['id_modo_operacion', 'cod_modo_operacion', 'desc_modo_operacion'],
  [[1, 'AUTO', 'Automático'], [2, 'MANUAL', 'Manual']]),
 ('tbl_motivo_comando',
  ['id_motivo_comando', 'cod_motivo_comando', 'desc_motivo_comando'],
  [[1, 'NIVEL_TANQUE_INSUFICIENTE', 'Nivel del tanque insuficiente (distancia ≥ 4 cm).'],
   [2, 'EMERGENCIA_TANQUE', 'Emergencia del tanque (distancia > 5 cm).'],
   [3, 'SENSOR_DISTANCIA_INVALIDO', 'El sensor ultrasónico no entrega una lectura válida.'],
   [4, 'SENSOR_SUELO_INVALIDO', 'El sensor de humedad del suelo no entrega una lectura válida.'],
   [5, 'SUELO_HUMEDO', 'La humedad del suelo ya alcanzó el umbral configurado.'],
   [6, 'REPOSO_OBLIGATORIO', 'La bomba está en reposo obligatorio tras su última parada.'],
   [7, 'BOMBA_YA_ACTIVA', 'La bomba ya está en funcionamiento.'],
   [8, 'MODO_AUTOMATICO_ACTIVO', 'El actuador está en modo automático; cambie a manual primero.'],
   [9, 'DURACION_INVALIDA', 'La duración solicitada está fuera de los límites permitidos.'],
   [10, 'COMANDO_EXPIRADO', 'La orden caducó antes de ejecutarse.'],
   [11, 'COMANDO_DUPLICADO', 'La orden ya fue recibida (idempotencia).'],
   [12, 'DISPOSITIVO_DESCONECTADO', 'El dispositivo está desconectado.'],
   [13, 'ESTADO_DESCONOCIDO', 'No hay estado conocido del dispositivo para validar la orden.'],
   [14, 'COMANDO_NO_SOPORTADO', 'El dispositivo no soporta esta orden.'],
   [15, 'CONFIGURACION_INVALIDA', 'El dispositivo rechazó la configuración.'],
   [16, 'ERROR_DE_ENVIO', 'No fue posible entregar la orden al dispositivo.'],
   [17, 'SIN_CONFIRMACION', 'El dispositivo no confirmó la orden antes de caducar.']]),
 ('tbl_origen_comando',
  ['id_origen_comando', 'cod_origen_comando', 'desc_origen_comando'],
  [[1, 'local', 'Interfaz local'], [2, 'cloud', 'Nube (Supabase)']]),
 ('tbl_origen_fecha_medicion',
  ['id_origen_fecha_medicion', 'cod_origen_fecha_medicion', 'desc_origen_fecha_medicion'],
  [[1, 'DISPOSITIVO_UTC', 'El dispositivo informó una hora UTC verosímil'],
   [2, 'RECEPCION', 'El dispositivo no informó hora: sólo se conoce la de recepción'],
   [3,
    'RELOJ_NO_CONFIABLE',
    'El dispositivo informó una hora inverosímil o sin zona (reloj sin sincronizar)']]),
 ('tbl_rol',
  ['id_rol', 'cod_rol', 'desc_rol', 'num_nivel'],
  [[1, 'admin', 'Administrador', 3], [2, 'operator', 'Operador', 2], [3, 'viewer', 'Observador', 1]]),
 ('tbl_severidad',
  ['id_severidad', 'cod_severidad', 'desc_severidad'],
  [[1, 'info', 'Informativo'], [2, 'warning', 'Advertencia'], [3, 'critical', 'Crítico']]),
 ('tbl_tipo_accion_auditoria',
  ['id_tipo_accion_auditoria', 'cod_tipo_accion_auditoria', 'desc_tipo_accion_auditoria'],
  [[1, 'command.request', 'Solicitud de orden'],
   [2, 'command.blocked', 'Orden bloqueada por validación'],
   [3, 'config.update', 'Cambio de configuración'],
   [4, 'adapter.switch', 'Cambio de adaptador'],
   [5, 'simulator.scenario', 'Escenario del simulador'],
   [6, 'simulator.fault', 'Fallo inyectado en el simulador']]),
 ('tbl_tipo_actuador',
  ['id_tipo_actuador', 'cod_tipo_actuador', 'desc_tipo_actuador'],
  [[1, 'bomba', 'Bomba de agua'], [2, 'iluminacion', 'Iluminación'], [3, 'buzzer', 'Zumbador']]),
 ('tbl_tipo_adaptador',
  ['id_tipo_adaptador', 'cod_tipo_adaptador', 'desc_tipo_adaptador'],
  [[1, 'simulator', 'Simulador interno (datos simulados)'],
   [2, 'http', 'Consulta HTTP directa al dispositivo'],
   [3, 'mqtt', 'MQTT sobre TLS (puerto 8883)'],
   [4, 'rainmaker', 'ESP RainMaker (nube del fabricante)'],
   [5, 'none', 'Sin adaptador configurado']]),
 ('tbl_tipo_comando',
  ['id_tipo_comando', 'cod_tipo_comando', 'desc_tipo_comando'],
  [[1, 'RIEGO_MANUAL', 'Riego manual de la bomba'],
   [2, 'ILUMINACION_MANUAL', 'Iluminación manual'],
   [3, 'MODO_BOMBA', 'Cambio de modo de la bomba'],
   [4, 'MODO_ILUMINACION', 'Cambio de modo de la iluminación']]),
 ('tbl_tipo_error_calidad',
  ['id_tipo_error_calidad', 'cod_tipo_error_calidad', 'desc_tipo_error_calidad'],
  [[1, 'FUERA_DE_RANGO', 'Lectura fuera del rango físico (descartada)'],
   [2, 'SENSOR_FALLO', 'El dispositivo reporta sensor con fallo'],
   [3, 'ESQUEMA_INVALIDO', 'Mensaje que no cumple el contrato'],
   [4, 'DUPLICADO', 'Mensaje duplicado'],
   [5, 'FUERA_DE_ORDEN', 'Mensaje anterior al último estado conocido'],
   [6, 'DISPOSITIVO_NO_REGISTRADO', 'Dispositivo desconocido'],
   [7, 'RELOJ_NO_CONFIABLE', 'Hora de medición inverosímil o sin zona: se guardó sin fecha de medición']]),
 ('tbl_tipo_mensaje',
  ['id_tipo_mensaje', 'cod_tipo_mensaje', 'desc_tipo_mensaje'],
  [[1, 'telemetria', 'Telemetría'],
   [2, 'evento', 'Evento del dispositivo'],
   [3, 'confirmacion_comando', 'Confirmación de comando'],
   [4, 'estado_configuracion', 'Estado de configuración']]),
 ('tbl_unidad_medida',
  ['id_unidad_medida', 'cod_unidad_medida', 'desc_unidad_medida', 'desc_simbolo'],
  [[1, 'PORCENTAJE', 'Porcentaje', '%'],
   [2, 'CENTIMETRO', 'Centímetro', 'cm'],
   [3, 'GRADO_CELSIUS', 'Grado Celsius', '°C'],
   [4, 'CONTEO_ADC', 'Cuentas del convertidor analógico-digital', 'ADC'],
   [5, 'SEGUNDO', 'Segundo', 's'],
   [6, 'LITRO_POR_HORA', 'Litro por hora', 'L/h']]),
 ('tbl_tipo_evento',
  ['id_tipo_evento', 'cod_tipo_evento', 'desc_tipo_evento', 'id_categoria_evento', 'id_severidad_defecto'],
  [[1, 'PUMP_START', 'Bomba activada', 1, 1],
   [2, 'PUMP_STOP', 'Bomba detenida', 1, 1],
   [3, 'LIGHT_ON', 'Iluminación encendida', 1, 1],
   [4, 'LIGHT_OFF', 'Iluminación apagada', 1, 1],
   [5, 'MODE_CHANGE', 'Cambio de modo', 1, 1],
   [6, 'TANK_EMERGENCY', 'Emergencia del tanque', 2, 3],
   [7, 'TANK_WARNING', 'Advertencia de nivel del tanque', 2, 2],
   [8, 'SENSOR_FAILURE', 'Fallo de sensor', 2, 2],
   [9, 'DEVICE_OFFLINE', 'Dispositivo desconectado', 2, 2],
   [10, 'COMMAND_REJECTED', 'Orden rechazada', 2, 2],
   [11, 'SAFETY_BLOCK', 'Bloqueo de seguridad', 2, 2],
   [12, 'SAFETY_INCONSISTENCY', 'Inconsistencia de seguridad', 2, 3],
   [13, 'TANK_NORMAL', 'Nivel del tanque restablecido', 3, 1],
   [14, 'SENSOR_RECOVERED', 'Sensor recuperado', 3, 1],
   [15, 'DEVICE_ONLINE', 'Dispositivo en línea', 3, 1],
   [16, 'CONFIG_CHANGE', 'Cambio de configuración deseada', 3, 1],
   [17, 'CONFIG_APPLIED', 'Configuración confirmada por el dispositivo', 3, 1],
   [18, 'SYSTEM', 'Evento de sistema', 3, 1]]),
 ('tbl_tipo_sensor',
  ['id_tipo_sensor', 'cod_tipo_sensor', 'desc_tipo_sensor', 'id_unidad_medida'],
  [[1, 'suelo', 'Humedad del suelo (resistivo)', 1],
   [2, 'distancia', 'Ultrasónico HC-SR04', 2],
   [3, 'luz', 'Fotorresistencia LDR', 1],
   [4, 'temperatura', 'DHT11 · temperatura', 3],
   [5, 'humedad_aire', 'DHT11 · humedad del aire', 1]])]

DROP_ORDER = ['tbl_telemetria', 'tbl_evento_actuador', 'tbl_estado_actual', 'tbl_error_calidad', 'tbl_confirmacion_comando', 'tbl_configuracion_dispositivo', 'tbl_asignacion_gpio', 'tbl_alerta', 'tbl_sesion_arranque', 'tbl_sensor', 'tbl_mensaje_crudo', 'tbl_evento_sistema', 'tbl_configuracion_version', 'tbl_comando', 'tbl_auditoria', 'tbl_actuador', 'tbl_tipo_sensor', 'tbl_tipo_evento', 'tbl_dispositivo', 'tbl_unidad_medida', 'tbl_tipo_mensaje', 'tbl_tipo_error_calidad', 'tbl_tipo_comando', 'tbl_tipo_adaptador', 'tbl_tipo_actuador', 'tbl_tipo_accion_auditoria', 'tbl_severidad', 'tbl_rol', 'tbl_origen_fecha_medicion', 'tbl_origen_comando', 'tbl_motivo_comando', 'tbl_modo_operacion', 'tbl_modo_gpio', 'tbl_indicador_tanque', 'tbl_estado_mensaje', 'tbl_estado_configuracion', 'tbl_estado_conexion', 'tbl_estado_comando', 'tbl_cola_sincronizacion', 'tbl_categoria_evento', 'tbl_calidad_lectura']

_MEDICIONES = """
    {a}.humedad_suelo, {a}.adc_suelo, {a}.adc_suelo_crudo, {a}.distancia_tanque_cm,
    {a}.iluminacion_pct, {a}.adc_luz, {a}.adc_luz_crudo, {a}.temperatura_ambiente,
    {a}.humedad_ambiente, {a}.es_bomba_activa, {a}.es_iluminacion_activa, {a}.es_buzzer_activo,
    {a}.es_emergencia, {a}.es_bloqueo_tiempo, {a}.num_version_configuracion,
    ind.cod_indicador_tanque, mb.cod_modo_operacion AS cod_modo_bomba,
    mi.cod_modo_operacion AS cod_modo_iluminacion,
    cs.cod_calidad_lectura AS cod_calidad_suelo, cd.cod_calidad_lectura AS cod_calidad_distancia,
    cl.cod_calidad_lectura AS cod_calidad_luz, ct.cod_calidad_lectura AS cod_calidad_temperatura,
    ch.cod_calidad_lectura AS cod_calidad_humedad_aire"""

_JOIN_MEDICIONES = """
    LEFT JOIN tbl_indicador_tanque ind ON ind.id_indicador_tanque = {a}.id_indicador_tanque
    LEFT JOIN tbl_modo_operacion mb ON mb.id_modo_operacion = {a}.id_modo_bomba
    LEFT JOIN tbl_modo_operacion mi ON mi.id_modo_operacion = {a}.id_modo_iluminacion
    LEFT JOIN tbl_calidad_lectura cs ON cs.id_calidad_lectura = {a}.id_calidad_suelo
    LEFT JOIN tbl_calidad_lectura cd ON cd.id_calidad_lectura = {a}.id_calidad_distancia
    LEFT JOIN tbl_calidad_lectura cl ON cl.id_calidad_lectura = {a}.id_calidad_luz
    LEFT JOIN tbl_calidad_lectura ct ON ct.id_calidad_lectura = {a}.id_calidad_temperatura
    LEFT JOIN tbl_calidad_lectura ch ON ch.id_calidad_lectura = {a}.id_calidad_humedad_aire"""

VIEWS = {
    "view_estado_dispositivo": f"""
CREATE VIEW view_estado_dispositivo AS
SELECT d.id_dispositivo, d.cod_dispositivo, d.desc_nombre, ta.cod_tipo_adaptador, d.es_simulado,
       ec.cod_estado_conexion, e.desc_motivo_conexion, e.fecha_ultimo_mensaje,
       e.fecha_medicion, e.fecha_recepcion, e.fecha_procesamiento, e.fecha_referencia,
       ofm.cod_origen_fecha_medicion,
       s.cod_sesion_arranque, e.num_orden_sesion, e.num_secuencia,
       {_MEDICIONES.format(a="e")}
FROM tbl_dispositivo d
JOIN tbl_tipo_adaptador ta ON ta.id_tipo_adaptador = d.id_tipo_adaptador
LEFT JOIN tbl_estado_actual e ON e.id_dispositivo = d.id_dispositivo
LEFT JOIN tbl_estado_conexion ec ON ec.id_estado_conexion = e.id_estado_conexion
LEFT JOIN tbl_sesion_arranque s ON s.id_sesion_arranque = e.id_sesion_arranque
LEFT JOIN tbl_origen_fecha_medicion ofm ON ofm.id_origen_fecha_medicion = e.id_origen_fecha_medicion
{_JOIN_MEDICIONES.format(a="e")}""",
    "view_telemetria_detalle": f"""
CREATE VIEW view_telemetria_detalle AS
SELECT t.id_telemetria, t.id_dispositivo, d.cod_dispositivo, ta.cod_tipo_adaptador, t.es_simulado,
       s.cod_sesion_arranque, t.num_secuencia, t.id_mensaje_crudo,
       t.fecha_medicion, t.fecha_recepcion, t.fecha_procesamiento, t.fecha_referencia,
       ofm.cod_origen_fecha_medicion, t.num_version_esquema,
       {_MEDICIONES.format(a="t")}
FROM tbl_telemetria t
JOIN tbl_dispositivo d ON d.id_dispositivo = t.id_dispositivo
JOIN tbl_sesion_arranque s ON s.id_sesion_arranque = t.id_sesion_arranque
JOIN tbl_tipo_adaptador ta ON ta.id_tipo_adaptador = t.id_tipo_adaptador
JOIN tbl_origen_fecha_medicion ofm ON ofm.id_origen_fecha_medicion = t.id_origen_fecha_medicion
{_JOIN_MEDICIONES.format(a="t")}""",
    "view_evento_unificado": """
CREATE VIEW view_evento_unificado AS
SELECT 'actuador:' || a.id_evento_actuador AS id_evento, 'ACTUADOR' AS cod_categoria_evento,
       a.id_dispositivo, d.cod_dispositivo, te.cod_tipo_evento, sv.cod_severidad,
       a.desc_mensaje, a.detalle, a.fecha_evento, a.fecha_recepcion, a.fecha_procesamiento,
       a.es_simulado, ta.cod_tipo_adaptador, a.cod_dedup,
       NULL AS fecha_resolucion, a.duracion_s
FROM tbl_evento_actuador a
JOIN tbl_dispositivo d ON d.id_dispositivo = a.id_dispositivo
JOIN tbl_tipo_evento te ON te.id_tipo_evento = a.id_tipo_evento
JOIN tbl_severidad sv ON sv.id_severidad = te.id_severidad_defecto
JOIN tbl_tipo_adaptador ta ON ta.id_tipo_adaptador = a.id_tipo_adaptador
UNION ALL
SELECT 'alerta:' || l.id_alerta, 'ALERTA', l.id_dispositivo, d.cod_dispositivo, te.cod_tipo_evento,
       sv.cod_severidad, l.desc_mensaje, l.detalle, l.fecha_evento, l.fecha_recepcion,
       l.fecha_procesamiento, l.es_simulado, ta.cod_tipo_adaptador, l.cod_dedup,
       l.fecha_resolucion, NULL
FROM tbl_alerta l
JOIN tbl_dispositivo d ON d.id_dispositivo = l.id_dispositivo
JOIN tbl_tipo_evento te ON te.id_tipo_evento = l.id_tipo_evento
JOIN tbl_severidad sv ON sv.id_severidad = l.id_severidad
JOIN tbl_tipo_adaptador ta ON ta.id_tipo_adaptador = l.id_tipo_adaptador
UNION ALL
SELECT 'sistema:' || s.id_evento_sistema, 'SISTEMA', s.id_dispositivo, d.cod_dispositivo,
       te.cod_tipo_evento, sv.cod_severidad, s.desc_mensaje, s.detalle, s.fecha_evento,
       s.fecha_recepcion, s.fecha_procesamiento, s.es_simulado, ta.cod_tipo_adaptador, s.cod_dedup,
       NULL, NULL
FROM tbl_evento_sistema s
JOIN tbl_dispositivo d ON d.id_dispositivo = s.id_dispositivo
JOIN tbl_tipo_evento te ON te.id_tipo_evento = s.id_tipo_evento
JOIN tbl_severidad sv ON sv.id_severidad = s.id_severidad
JOIN tbl_tipo_adaptador ta ON ta.id_tipo_adaptador = s.id_tipo_adaptador""",
    "view_alerta_activa": """
CREATE VIEW view_alerta_activa AS
SELECT * FROM view_evento_unificado
WHERE cod_categoria_evento = 'ALERTA' AND fecha_resolucion IS NULL""",
    "view_comando_detalle": """
CREATE VIEW view_comando_detalle AS
SELECT c.id_comando, c.id_dispositivo, d.cod_dispositivo, tc.cod_tipo_comando,
       CASE WHEN c.es_activar IS NOT NULL THEN (CASE c.es_activar WHEN 1 THEN 'ON' ELSE 'OFF' END)
            ELSE mo.cod_modo_operacion END AS cod_valor_solicitado,
       c.duracion_s, ec.cod_estado_comando, mc.cod_motivo_comando, oc.cod_origen_comando,
       c.desc_solicitante, c.es_simulado, c.fecha_creacion, c.fecha_reclamo, c.fecha_envio,
       c.fecha_expiracion, c.fecha_resolucion,
       (SELECT k.es_bomba_activa FROM tbl_confirmacion_comando k
         WHERE k.id_comando = c.id_comando ORDER BY k.fecha_confirmacion DESC, k.id_confirmacion DESC
         LIMIT 1) AS es_bomba_activa,
       (SELECT k.es_iluminacion_activa FROM tbl_confirmacion_comando k
         WHERE k.id_comando = c.id_comando ORDER BY k.fecha_confirmacion DESC, k.id_confirmacion DESC
         LIMIT 1) AS es_iluminacion_activa
FROM tbl_comando c
JOIN tbl_dispositivo d ON d.id_dispositivo = c.id_dispositivo
JOIN tbl_tipo_comando tc ON tc.id_tipo_comando = c.id_tipo_comando
LEFT JOIN tbl_modo_operacion mo ON mo.id_modo_operacion = c.id_modo_operacion
JOIN tbl_estado_comando ec ON ec.id_estado_comando = c.id_estado_comando
LEFT JOIN tbl_motivo_comando mc ON mc.id_motivo_comando = c.id_motivo_comando
JOIN tbl_origen_comando oc ON oc.id_origen_comando = c.id_origen_comando""",
    "view_configuracion_detalle": """
CREATE VIEW view_configuracion_detalle AS
SELECT cd.id_dispositivo, d.cod_dispositivo, ec.cod_estado_configuracion,
       cd.num_version_deseada, cd.num_version_aplicada, cd.desc_motivo_rechazo,
       cd.fecha_aplicacion, cd.fecha_actualizacion,
       vd.umbral_humedad_suelo_pct AS deseada_umbral_humedad_suelo_pct,
       vd.umbral_iluminacion_pct AS deseada_umbral_iluminacion_pct,
       vd.duracion_manual_s AS deseada_duracion_manual_s,
       vd.intervalo_telemetria_s AS deseada_intervalo_telemetria_s,
       vd.desc_actor AS deseada_desc_actor, vd.fecha_creacion AS deseada_fecha_creacion,
       va.umbral_humedad_suelo_pct AS aplicada_umbral_humedad_suelo_pct,
       va.umbral_iluminacion_pct AS aplicada_umbral_iluminacion_pct,
       va.duracion_manual_s AS aplicada_duracion_manual_s,
       va.intervalo_telemetria_s AS aplicada_intervalo_telemetria_s
FROM tbl_configuracion_dispositivo cd
JOIN tbl_dispositivo d ON d.id_dispositivo = cd.id_dispositivo
JOIN tbl_estado_configuracion ec ON ec.id_estado_configuracion = cd.id_estado_configuracion
JOIN tbl_configuracion_version vd
  ON vd.id_dispositivo = cd.id_dispositivo AND vd.num_version = cd.num_version_deseada
LEFT JOIN tbl_configuracion_version va
  ON va.id_dispositivo = cd.id_dispositivo AND va.num_version = cd.num_version_aplicada""",
    "view_inventario_dispositivo": """
CREATE VIEW view_inventario_dispositivo AS
SELECT d.id_dispositivo, d.cod_dispositivo, 'sensor' AS cod_clase, s.cod_sensor AS cod_componente,
       ts.cod_tipo_sensor AS cod_tipo, um.cod_unidad_medida, um.desc_simbolo, s.desc_modelo,
       s.es_activo, g.num_gpio, mg.cod_modo_gpio, g.desc_funcion
FROM tbl_sensor s
JOIN tbl_dispositivo d ON d.id_dispositivo = s.id_dispositivo
JOIN tbl_tipo_sensor ts ON ts.id_tipo_sensor = s.id_tipo_sensor
JOIN tbl_unidad_medida um ON um.id_unidad_medida = ts.id_unidad_medida
LEFT JOIN tbl_asignacion_gpio g ON g.id_sensor = s.id_sensor
LEFT JOIN tbl_modo_gpio mg ON mg.id_modo_gpio = g.id_modo_gpio
UNION ALL
SELECT d.id_dispositivo, d.cod_dispositivo, 'actuador', a.cod_actuador, ta.cod_tipo_actuador,
       NULL, NULL, a.desc_modelo, a.es_activo, g.num_gpio, mg.cod_modo_gpio, g.desc_funcion
FROM tbl_actuador a
JOIN tbl_dispositivo d ON d.id_dispositivo = a.id_dispositivo
JOIN tbl_tipo_actuador ta ON ta.id_tipo_actuador = a.id_tipo_actuador
LEFT JOIN tbl_asignacion_gpio g ON g.id_actuador = a.id_actuador
LEFT JOIN tbl_modo_gpio mg ON mg.id_modo_gpio = g.id_modo_gpio""",
    "view_calidad_resumen": """
CREATE VIEW view_calidad_resumen AS
SELECT q.id_dispositivo, d.cod_dispositivo, te.cod_tipo_error_calidad,
       date(q.fecha_deteccion) AS fecha_dia, COUNT(*) AS num_incidencias
FROM tbl_error_calidad q
LEFT JOIN tbl_dispositivo d ON d.id_dispositivo = q.id_dispositivo
JOIN tbl_tipo_error_calidad te ON te.id_tipo_error_calidad = q.id_tipo_error_calidad
GROUP BY q.id_dispositivo, d.cod_dispositivo, te.cod_tipo_error_calidad, date(q.fecha_deteccion)""",
}

TRIGGERS = [
    """CREATE TRIGGER trg_mensaje_crudo_inmutable BEFORE UPDATE ON tbl_mensaje_crudo
BEGIN SELECT RAISE(ABORT, 'tbl_mensaje_crudo es inmutable'); END""",
    """CREATE TRIGGER trg_configuracion_version_inmutable BEFORE UPDATE ON tbl_configuracion_version
BEGIN SELECT RAISE(ABORT, 'tbl_configuracion_version es inmutable: cree una versión nueva'); END""",
    """CREATE TRIGGER trg_auditoria_inmutable_update BEFORE UPDATE ON tbl_auditoria
BEGIN SELECT RAISE(ABORT, 'tbl_auditoria es de sólo inserción'); END""",
    """CREATE TRIGGER trg_auditoria_inmutable_delete BEFORE DELETE ON tbl_auditoria
BEGIN SELECT RAISE(ABORT, 'tbl_auditoria es de sólo inserción'); END""",
    # los estados terminales no retroceden (EXPIRADO→CONFIRMADO es válido: el dispositivo manda)
    """CREATE TRIGGER trg_comando_transicion BEFORE UPDATE OF id_estado_comando ON tbl_comando
WHEN NEW.id_estado_comando <> OLD.id_estado_comando AND (
       (SELECT es_terminal FROM tbl_estado_comando WHERE id_estado_comando = OLD.id_estado_comando) = 1
       AND NOT (OLD.id_estado_comando = 5 AND NEW.id_estado_comando = 3)
     OR (OLD.id_estado_comando = 2 AND NEW.id_estado_comando = 1))
BEGIN SELECT RAISE(ABORT, 'transición de estado de comando no permitida'); END""",
    """CREATE TRIGGER trg_evento_actuador_categoria BEFORE INSERT ON tbl_evento_actuador
WHEN (SELECT id_categoria_evento FROM tbl_tipo_evento WHERE id_tipo_evento = NEW.id_tipo_evento) <> 1
BEGIN SELECT RAISE(ABORT, 'el tipo de evento no pertenece a la categoría ACTUADOR'); END""",
    """CREATE TRIGGER trg_alerta_categoria BEFORE INSERT ON tbl_alerta
WHEN (SELECT id_categoria_evento FROM tbl_tipo_evento WHERE id_tipo_evento = NEW.id_tipo_evento) <> 2
BEGIN SELECT RAISE(ABORT, 'el tipo de evento no pertenece a la categoría ALERTA'); END""",
    """CREATE TRIGGER trg_evento_sistema_categoria BEFORE INSERT ON tbl_evento_sistema
WHEN (SELECT id_categoria_evento FROM tbl_tipo_evento WHERE id_tipo_evento = NEW.id_tipo_evento) <> 3
BEGIN SELECT RAISE(ABORT, 'el tipo de evento no pertenece a la categoría SISTEMA'); END""",
]


def _sql_literal(v: object) -> str:
    if isinstance(v, bool):
        return "1" if v else "0"
    if isinstance(v, int):
        return str(v)
    return "'" + str(v).replace("'", "''") + "'"


def upgrade() -> None:
    for stmt in TABLES_DDL:
        op.execute(stmt)
    for table, cols, rows in SEED:
        for row in rows:
            op.execute(
                f"INSERT INTO {table} ({', '.join(cols)}) "
                f"VALUES ({', '.join(_sql_literal(v) for v in row)})"
            )
    for stmt in VIEWS.values():
        op.execute(stmt)
    for stmt in TRIGGERS:
        op.execute(stmt)


def downgrade() -> None:
    for name in reversed(list(VIEWS)):
        op.execute(f"DROP VIEW IF EXISTS {name}")
    for name in DROP_ORDER:
        op.execute(f"DROP TABLE IF EXISTS {name}")

