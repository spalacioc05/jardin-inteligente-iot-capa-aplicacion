-- =============================================================================
-- Jardín IoT · Modelo de datos v2 · 1/8 · Esquemas lógicos y catálogos
-- Especificación: docs/datos/diccionario-datos.md
--   raw_schema      mensajes originales (inmutables)
--   catalog_schema  listas finitas de dominio (catálogos relacionales)
--   core_schema     modelo operativo normalizado
--   quality_schema  errores de calidad y resúmenes
--   semantic_schema vistas de consumo (sólo lectura)
--   api_schema      ÚNICA superficie expuesta por PostgREST (vistas + RPC)
-- Los identificadores de catálogo son ESTABLES: nunca se renumeran ni reutilizan;
-- los catálogos evolucionan sólo añadiendo filas (nueva migración).
-- =============================================================================

create schema if not exists raw_schema;
create schema if not exists catalog_schema;
create schema if not exists core_schema;
create schema if not exists quality_schema;
create schema if not exists semantic_schema;
create schema if not exists api_schema;

comment on schema raw_schema      is 'Mensajes originales sin transformar. Inmutables; retención corta.';
comment on schema catalog_schema  is 'Catálogos relacionales de dominio (ids estables).';
comment on schema core_schema     is 'Modelo operativo normalizado (3FN).';
comment on schema quality_schema  is 'Errores de calidad de datos y resúmenes.';
comment on schema semantic_schema is 'Vistas de consumo denormalizadas (security_invoker).';
comment on schema api_schema      is 'Superficie expuesta por Supabase/PostgREST: vistas y funciones fn_*.';

-- ------------------------------------------------------------------ catálogos simples
-- Estructura común: id_<x> smallint PK, cod_<x> único, desc_<x>, es_activo.
do $$
declare
  v_nombre text;
begin
  foreach v_nombre in array array[
    'tipo_adaptador', 'estado_conexion', 'calidad_lectura', 'indicador_tanque',
    'modo_operacion', 'tipo_comando', 'motivo_comando', 'severidad',
    'categoria_evento', 'estado_configuracion', 'origen_comando', 'tipo_actuador',
    'tipo_mensaje', 'estado_mensaje', 'tipo_error_calidad', 'tipo_accion_auditoria',
    'origen_fecha_medicion', 'modo_gpio'
  ] loop
    execute format($f$
      create table catalog_schema.tbl_%1$s (
        id_%1$s   smallint not null constraint pk_%1$s primary key,
        cod_%1$s  text     not null constraint uq_%1$s_cod unique,
        desc_%1$s text     not null,
        es_activo boolean  not null default true,
        constraint chk_%1$s_cod check (cod_%1$s <> '' and cod_%1$s = btrim(cod_%1$s))
      )$f$, v_nombre);
  end loop;
end $$;

-- ------------------------------------------------------------------ catálogos con atributos propios
create table catalog_schema.tbl_estado_comando (
  id_estado_comando   smallint not null constraint pk_estado_comando primary key,
  cod_estado_comando  text     not null constraint uq_estado_comando_cod unique,
  desc_estado_comando text     not null,
  es_terminal         boolean  not null,
  es_activo           boolean  not null default true,
  constraint chk_estado_comando_cod check (cod_estado_comando <> '' and cod_estado_comando = btrim(cod_estado_comando))
);

create table catalog_schema.tbl_rol (
  id_rol   smallint not null constraint pk_rol primary key,
  cod_rol  text     not null constraint uq_rol_cod unique,
  desc_rol text     not null,
  num_nivel smallint not null constraint uq_rol_nivel unique constraint chk_rol_nivel check (num_nivel between 1 and 3),
  es_activo boolean not null default true,
  constraint chk_rol_cod check (cod_rol <> '' and cod_rol = btrim(cod_rol))
);

create table catalog_schema.tbl_unidad_medida (
  id_unidad_medida   smallint not null constraint pk_unidad_medida primary key,
  cod_unidad_medida  text     not null constraint uq_unidad_medida_cod unique,
  desc_unidad_medida text     not null,
  desc_simbolo       text     not null,
  es_activo          boolean  not null default true,
  constraint chk_unidad_medida_cod check (cod_unidad_medida <> '' and cod_unidad_medida = btrim(cod_unidad_medida))
);

-- la unidad de cada tipo de sensor es una FK al catálogo de unidades (no texto libre)
create table catalog_schema.tbl_tipo_sensor (
  id_tipo_sensor   smallint not null constraint pk_tipo_sensor primary key,
  cod_tipo_sensor  text     not null constraint uq_tipo_sensor_cod unique,
  desc_tipo_sensor text     not null,
  id_unidad_medida smallint not null
                   constraint fk_tipo_sensor_unidad_medida references catalog_schema.tbl_unidad_medida (id_unidad_medida),
  es_activo        boolean  not null default true,
  constraint chk_tipo_sensor_cod check (cod_tipo_sensor <> '' and cod_tipo_sensor = btrim(cod_tipo_sensor))
);

create table catalog_schema.tbl_tipo_evento (
  id_tipo_evento        smallint not null constraint pk_tipo_evento primary key,
  cod_tipo_evento       text     not null constraint uq_tipo_evento_cod unique,
  desc_tipo_evento      text     not null,
  id_categoria_evento   smallint not null
    constraint fk_tipo_evento_categoria references catalog_schema.tbl_categoria_evento (id_categoria_evento),
  id_severidad_defecto  smallint not null
    constraint fk_tipo_evento_severidad references catalog_schema.tbl_severidad (id_severidad),
  es_activo             boolean  not null default true,
  constraint chk_tipo_evento_cod check (cod_tipo_evento <> '' and cod_tipo_evento = btrim(cod_tipo_evento))
);
create index idx_tipo_evento_categoria on catalog_schema.tbl_tipo_evento (id_categoria_evento);

-- ------------------------------------------------------------------ datos iniciales
insert into catalog_schema.tbl_tipo_adaptador (id_tipo_adaptador, cod_tipo_adaptador, desc_tipo_adaptador) values
  (1, 'simulator', 'Simulador (datos siempre simulados)'),
  (2, 'http',      'HTTP directo al dispositivo en la red local'),
  (3, 'mqtt',      'MQTT sobre TLS (puerto 8883)'),
  (4, 'rainmaker', 'ESP RainMaker (pendiente de validación)'),
  (5, 'none',      'Sin adaptador configurado');

insert into catalog_schema.tbl_estado_conexion (id_estado_conexion, cod_estado_conexion, desc_estado_conexion) values
  (1, 'ONLINE',  'Dispositivo en línea (datos recientes)'),
  (2, 'OFFLINE', 'Dispositivo desconectado'),
  (3, 'UNKNOWN', 'Estado de conexión desconocido');

insert into catalog_schema.tbl_calidad_lectura (id_calidad_lectura, cod_calidad_lectura, desc_calidad_lectura) values
  (1, 'OK',       'Lectura válida'),
  (2, 'INVALIDA', 'Lectura inválida o fuera de rango físico (se guarda como NULL)'),
  (3, 'SIN_DATO', 'Sin lectura disponible');

insert into catalog_schema.tbl_indicador_tanque (id_indicador_tanque, cod_indicador_tanque, desc_indicador_tanque) values
  (1, 'VERDE',    'Nivel suficiente (distancia 2 a menos de 4 cm)'),
  (2, 'AMARILLO', 'Advertencia de nivel (distancia de 4 a 5 cm)'),
  (3, 'ROJO',     'Emergencia (distancia mayor a 5 cm o sensor fallido)');

insert into catalog_schema.tbl_modo_operacion (id_modo_operacion, cod_modo_operacion, desc_modo_operacion) values
  (1, 'AUTO',   'Modo automático (decide el firmware)'),
  (2, 'MANUAL', 'Modo manual (órdenes del operador, sujetas a protecciones)');

insert into catalog_schema.tbl_tipo_comando (id_tipo_comando, cod_tipo_comando, desc_tipo_comando) values
  (1, 'RIEGO_MANUAL',       'Riego manual (activar o detener la bomba)'),
  (2, 'ILUMINACION_MANUAL', 'Iluminación manual (encender o apagar)'),
  (3, 'MODO_BOMBA',         'Cambiar el modo de la bomba (AUTO/MANUAL)'),
  (4, 'MODO_ILUMINACION',   'Cambiar el modo de la iluminación (AUTO/MANUAL)');

insert into catalog_schema.tbl_estado_comando (id_estado_comando, cod_estado_comando, desc_estado_comando, es_terminal) values
  (1, 'PENDIENTE',  'Registrada, aún no entregada al dispositivo', false),
  (2, 'ENVIADO',    'Entregada al dispositivo; falta su confirmación', false),
  (3, 'CONFIRMADO', 'El dispositivo confirmó la ejecución', true),
  (4, 'RECHAZADO',  'Rechazada por la aplicación o por el dispositivo', true),
  (5, 'EXPIRADO',   'Caducó antes de ejecutarse o sin confirmación', true),
  (6, 'FALLIDO',    'No pudo entregarse al dispositivo', true);

insert into catalog_schema.tbl_motivo_comando (id_motivo_comando, cod_motivo_comando, desc_motivo_comando) values
  (1,  'NIVEL_TANQUE_INSUFICIENTE',   'Nivel del tanque insuficiente (distancia ≥ 4 cm).'),
  (2,  'EMERGENCIA_TANQUE',           'Emergencia del tanque (distancia > 5 cm).'),
  (3,  'SENSOR_DISTANCIA_INVALIDO',   'El sensor ultrasónico no entrega una lectura válida.'),
  (4,  'SENSOR_SUELO_INVALIDO',       'El sensor de humedad del suelo no entrega una lectura válida.'),
  (5,  'SUELO_HUMEDO',                'La humedad del suelo ya alcanzó el umbral configurado.'),
  (6,  'REPOSO_OBLIGATORIO',          'La bomba está en reposo obligatorio tras su última parada.'),
  (7,  'BOMBA_YA_ACTIVA',             'La bomba ya está en funcionamiento.'),
  (8,  'MODO_AUTOMATICO_ACTIVO',      'El actuador está en modo automático; cambie a manual primero.'),
  (9,  'DURACION_INVALIDA',           'La duración solicitada está fuera de los límites permitidos.'),
  (10, 'COMANDO_EXPIRADO',            'La orden caducó antes de ejecutarse.'),
  (11, 'COMANDO_DUPLICADO',           'La orden ya fue recibida (idempotencia).'),
  (12, 'DISPOSITIVO_DESCONECTADO',    'El dispositivo está desconectado.'),
  (13, 'ESTADO_DESCONOCIDO',          'No hay estado conocido del dispositivo para validar la orden.'),
  (14, 'COMANDO_NO_SOPORTADO',        'El dispositivo no soporta esta orden.'),
  (15, 'CONFIGURACION_INVALIDA',      'El dispositivo rechazó la configuración.'),
  (16, 'ERROR_DE_ENVIO',              'No fue posible entregar la orden al dispositivo.'),
  (17, 'SIN_CONFIRMACION',            'El dispositivo no confirmó la orden antes de caducar.');

insert into catalog_schema.tbl_severidad (id_severidad, cod_severidad, desc_severidad) values
  (1, 'info',     'Informativo'),
  (2, 'warning',  'Advertencia'),
  (3, 'critical', 'Crítico');

insert into catalog_schema.tbl_categoria_evento (id_categoria_evento, cod_categoria_evento, desc_categoria_evento) values
  (1, 'ACTUADOR', 'Cambios de estado de actuadores (bomba, iluminación, modos)'),
  (2, 'ALERTA',   'Condiciones que requieren atención (tanque, sensores, conexión, órdenes rechazadas)'),
  (3, 'SISTEMA',  'Eventos informativos de sistema (recuperaciones, configuración, conexión)');

insert into catalog_schema.tbl_tipo_evento
  (id_tipo_evento, cod_tipo_evento, desc_tipo_evento, id_categoria_evento, id_severidad_defecto) values
  (1,  'PUMP_START',           'Bomba activada',                                  1, 1),
  (2,  'PUMP_STOP',            'Bomba detenida',                                  1, 1),
  (3,  'LIGHT_ON',             'Iluminación encendida',                           1, 1),
  (4,  'LIGHT_OFF',            'Iluminación apagada',                             1, 1),
  (5,  'MODE_CHANGE',          'Cambio de modo de un actuador',                   1, 1),
  (6,  'TANK_EMERGENCY',       'Emergencia del tanque',                           2, 3),
  (7,  'TANK_WARNING',         'Advertencia de nivel del tanque',                 2, 2),
  (8,  'SENSOR_FAILURE',       'Fallo de sensor',                                 2, 2),
  (9,  'DEVICE_OFFLINE',       'Dispositivo desconectado',                        2, 2),
  (10, 'COMMAND_REJECTED',     'Orden rechazada',                                 2, 2),
  (11, 'SAFETY_BLOCK',         'Orden bloqueada por una protección de seguridad', 2, 2),
  (12, 'SAFETY_INCONSISTENCY', 'Inconsistencia de seguridad detectada',           2, 3),
  (13, 'TANK_NORMAL',          'Nivel del tanque restablecido',                   3, 1),
  (14, 'SENSOR_RECOVERED',     'Sensor recuperado',                               3, 1),
  (15, 'DEVICE_ONLINE',        'Dispositivo en línea',                            3, 1),
  (16, 'CONFIG_CHANGE',        'Configuración deseada modificada',                3, 1),
  (17, 'CONFIG_APPLIED',       'Configuración confirmada por el dispositivo',     3, 1),
  (18, 'SYSTEM',               'Evento de sistema',                               3, 1);

insert into catalog_schema.tbl_rol (id_rol, cod_rol, desc_rol, num_nivel) values
  (1, 'admin',    'Administrador', 3),
  (2, 'operator', 'Operador',      2),
  (3, 'viewer',   'Observador',    1);

insert into catalog_schema.tbl_estado_configuracion (id_estado_configuracion, cod_estado_configuracion, desc_estado_configuracion) values
  (1, 'CONFIRMADA',    'El dispositivo confirmó la versión deseada'),
  (2, 'PENDIENTE',     'Versión deseada aún no confirmada por el dispositivo'),
  (3, 'RECHAZADA',     'El dispositivo rechazó la configuración'),
  (4, 'SIN_CONFIRMAR', 'Configuración inicial sin confirmar');

insert into catalog_schema.tbl_origen_comando (id_origen_comando, cod_origen_comando, desc_origen_comando) values
  (1, 'local', 'Solicitada desde la API local'),
  (2, 'cloud', 'Solicitada desde la aplicación en la nube (Supabase)');

insert into catalog_schema.tbl_unidad_medida (id_unidad_medida, cod_unidad_medida, desc_unidad_medida, desc_simbolo) values
  (1, 'PORCENTAJE',     'Porcentaje', '%'),
  (2, 'CENTIMETRO',     'Centímetro', 'cm'),
  (3, 'GRADO_CELSIUS',  'Grado Celsius', '°C'),
  (4, 'CONTEO_ADC',     'Cuentas del convertidor analógico-digital', 'ADC'),
  (5, 'SEGUNDO',        'Segundo', 's'),
  (6, 'LITRO_POR_HORA', 'Litro por hora', 'L/h');

insert into catalog_schema.tbl_tipo_sensor (id_tipo_sensor, cod_tipo_sensor, desc_tipo_sensor, id_unidad_medida) values
  (1, 'suelo',        'Humedad del suelo (sensor resistivo)', 1),
  (2, 'distancia',    'Ultrasónico HC-SR04 (distancia al agua)', 2),
  (3, 'luz',          'Fotorresistencia LDR', 1),
  (4, 'temperatura',  'DHT11 · temperatura', 3),
  (5, 'humedad_aire', 'DHT11 · humedad del aire', 1);

insert into catalog_schema.tbl_origen_fecha_medicion (id_origen_fecha_medicion, cod_origen_fecha_medicion, desc_origen_fecha_medicion) values
  (1, 'DISPOSITIVO_UTC',    'El dispositivo informó una hora UTC verosímil'),
  (2, 'RECEPCION',          'El dispositivo no informó hora: sólo se conoce la de recepción'),
  (3, 'RELOJ_NO_CONFIABLE', 'El dispositivo informó una hora inverosímil o sin zona (reloj sin sincronizar)');

insert into catalog_schema.tbl_modo_gpio (id_modo_gpio, cod_modo_gpio, desc_modo_gpio) values
  (1, 'ENTRADA_ANALOGICA', 'Entrada analógica (ADC)'),
  (2, 'ENTRADA_DIGITAL',   'Entrada digital'),
  (3, 'SALIDA_DIGITAL',    'Salida digital'),
  (4, 'SALIDA_PWM',        'Salida PWM');

insert into catalog_schema.tbl_tipo_actuador (id_tipo_actuador, cod_tipo_actuador, desc_tipo_actuador) values
  (1, 'bomba',        'Bomba de riego'),
  (2, 'iluminacion',  'Iluminación'),
  (3, 'buzzer',       'Buzzer de alarma');

insert into catalog_schema.tbl_tipo_mensaje (id_tipo_mensaje, cod_tipo_mensaje, desc_tipo_mensaje) values
  (1, 'telemetria',            'Telemetría del dispositivo'),
  (2, 'evento',                'Evento emitido por el dispositivo'),
  (3, 'confirmacion_comando',  'Confirmación de una orden'),
  (4, 'estado_configuracion',  'Estado de configuración aplicada');

insert into catalog_schema.tbl_estado_mensaje (id_estado_mensaje, cod_estado_mensaje, desc_estado_mensaje) values
  (1, 'PROCESADO', 'Mensaje válido y persistido'),
  (2, 'DUPLICADO', 'Mensaje ya recibido (misma sesión y secuencia)'),
  (3, 'RECHAZADO', 'Mensaje inválido; no generó registro normalizado');

insert into catalog_schema.tbl_tipo_error_calidad (id_tipo_error_calidad, cod_tipo_error_calidad, desc_tipo_error_calidad) values
  (1, 'FUERA_DE_RANGO',            'Lectura fuera del rango físico válido (descartada como NULL)'),
  (2, 'SENSOR_FALLO',              'El dispositivo reporta el sensor como inválido'),
  (3, 'ESQUEMA_INVALIDO',          'El mensaje no cumple el contrato de datos'),
  (4, 'DUPLICADO',                 'Mensaje duplicado (dispositivo, sesión, secuencia)'),
  (5, 'FUERA_DE_ORDEN',            'Mensaje anterior al estado más reciente conocido'),
  (6, 'DISPOSITIVO_NO_REGISTRADO', 'Mensaje de un dispositivo no registrado'),
  (7, 'RELOJ_NO_CONFIABLE',        'Hora de medición inverosímil o sin zona: se guardó sin fecha de medición');

insert into catalog_schema.tbl_tipo_accion_auditoria (id_tipo_accion_auditoria, cod_tipo_accion_auditoria, desc_tipo_accion_auditoria) values
  (1, 'command.request',    'Solicitud de orden'),
  (2, 'command.blocked',    'Orden bloqueada por protecciones'),
  (3, 'config.update',      'Cambio de configuración deseada'),
  (4, 'adapter.switch',     'Cambio de fuente de comunicación'),
  (5, 'simulator.scenario', 'Cambio de escenario del simulador'),
  (6, 'simulator.fault',    'Inyección de fallo en el simulador');
