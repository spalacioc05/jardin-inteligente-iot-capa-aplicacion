-- =============================================================================
-- Jardín IoT · Modelo de datos v2 · 2/8 · Núcleo (raw_schema + core_schema)
-- Orden: dispositivo → sesión de arranque → mensaje crudo → telemetría → estado actual →
--        configuración versionada → comandos → eventos/alertas → auditoría → perfiles.
-- Todas las marcas de tiempo son timestamptz (UTC). Una lectura inválida se guarda como NULL,
-- jamás como 0. Los hechos llevan es_simulado con FK COMPUESTA hacia tbl_dispositivo:
-- un hecho real no puede apuntar a un dispositivo simulado ni viceversa.
-- =============================================================================

-- ------------------------------------------------------------------ funciones de apoyo
create function core_schema.fn_id_catalogo(p_catalogo text, p_cod text)
returns smallint
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id smallint;
begin
  if p_cod is null then
    return null;
  end if;
  -- p_catalogo siempre es una constante de este modelo (nunca entrada de usuario)
  execute format('select %I from catalog_schema.%I where %I = $1',
                 'id_' || p_catalogo, 'tbl_' || p_catalogo, 'cod_' || p_catalogo)
    into v_id using p_cod;
  return v_id;
end;
$$;

create function core_schema.fn_tocar_fecha_actualizacion()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.fecha_actualizacion := now();
  return new;
end;
$$;

create function core_schema.fn_bloquear_actualizacion()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'REGISTRO_INMUTABLE:%', tg_table_name using errcode = 'P0422';
end;
$$;

-- ------------------------------------------------------------------ dispositivo
create table core_schema.tbl_dispositivo (
  id_dispositivo     bigint generated always as identity constraint pk_dispositivo primary key,
  cod_dispositivo    text not null constraint uq_dispositivo_cod unique
                     constraint chk_dispositivo_cod check (char_length(cod_dispositivo) between 1 and 64),
  desc_nombre        text not null constraint chk_dispositivo_nombre check (char_length(desc_nombre) between 1 and 120),
  desc_dispositivo   text,
  id_tipo_adaptador  smallint not null default 5
                     constraint fk_dispositivo_tipo_adaptador references catalog_schema.tbl_tipo_adaptador (id_tipo_adaptador),
  es_simulado        boolean not null default false,
  fecha_creacion     timestamptz not null default now(),
  fecha_actualizacion timestamptz not null default now(),
  -- objetivo de las FK compuestas de los hechos (real vs. simulado nunca se mezclan)
  constraint uq_dispositivo_simulado unique (id_dispositivo, es_simulado),
  -- el adaptador "simulator" sólo existe para dispositivos simulados, y viceversa
  constraint chk_dispositivo_simulador check ((id_tipo_adaptador = 1) = es_simulado)
);
create trigger trg_dispositivo_fecha_actualizacion
  before update on core_schema.tbl_dispositivo
  for each row execute function core_schema.fn_tocar_fecha_actualizacion();

-- ------------------------------------------------------------------ sesión de arranque
create table core_schema.tbl_sesion_arranque (
  id_sesion_arranque   bigint generated always as identity constraint pk_sesion_arranque primary key,
  id_dispositivo       bigint not null
                       constraint fk_sesion_arranque_dispositivo references core_schema.tbl_dispositivo (id_dispositivo) on delete cascade,
  cod_sesion_arranque  text not null constraint chk_sesion_arranque_cod check (char_length(cod_sesion_arranque) between 1 and 128),
  num_orden            integer not null constraint chk_sesion_arranque_orden check (num_orden >= 1),
  es_sintetica         boolean not null default false,
  fecha_primer_mensaje timestamptz not null,
  fecha_ultimo_mensaje timestamptz not null,
  constraint uq_sesion_dispositivo_cod   unique (id_dispositivo, cod_sesion_arranque),
  constraint uq_sesion_dispositivo_orden unique (id_dispositivo, num_orden),
  -- permite FK compuesta (sesión, dispositivo) desde telemetría y estado actual
  constraint uq_sesion_id_dispositivo    unique (id_sesion_arranque, id_dispositivo)
);

-- Devuelve (creando si no existe) la sesión de arranque. num_orden crece en el orden en que el
-- backend ve las sesiones; se serializa bloqueando la fila del dispositivo.
create function core_schema.fn_obtener_sesion_arranque(
  p_id_dispositivo bigint, p_cod_sesion text, p_es_sintetica boolean, p_fecha timestamptz
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  select s.id_sesion_arranque into v_id
    from core_schema.tbl_sesion_arranque s
   where s.id_dispositivo = p_id_dispositivo and s.cod_sesion_arranque = p_cod_sesion;
  if v_id is null then
    perform 1 from core_schema.tbl_dispositivo d where d.id_dispositivo = p_id_dispositivo for update;
    insert into core_schema.tbl_sesion_arranque
      (id_dispositivo, cod_sesion_arranque, num_orden, es_sintetica, fecha_primer_mensaje, fecha_ultimo_mensaje)
    select p_id_dispositivo, p_cod_sesion, coalesce(max(s.num_orden), 0) + 1,
           coalesce(p_es_sintetica, false), p_fecha, p_fecha
      from core_schema.tbl_sesion_arranque s
     where s.id_dispositivo = p_id_dispositivo
    on conflict (id_dispositivo, cod_sesion_arranque) do nothing
    returning id_sesion_arranque into v_id;
    if v_id is null then
      select s.id_sesion_arranque into v_id
        from core_schema.tbl_sesion_arranque s
       where s.id_dispositivo = p_id_dispositivo and s.cod_sesion_arranque = p_cod_sesion;
    end if;
  else
    update core_schema.tbl_sesion_arranque
       set fecha_ultimo_mensaje = greatest(fecha_ultimo_mensaje, p_fecha)
     where id_sesion_arranque = v_id and fecha_ultimo_mensaje < p_fecha;
  end if;
  return v_id;
end;
$$;

-- ------------------------------------------------------------------ mensaje crudo (raw_schema)
create table raw_schema.tbl_mensaje_crudo (
  id_mensaje_crudo          bigint generated always as identity constraint pk_mensaje_crudo primary key,
  id_dispositivo            bigint,
  cod_dispositivo_declarado text not null,
  id_tipo_mensaje           smallint not null
                            constraint fk_mensaje_crudo_tipo_mensaje references catalog_schema.tbl_tipo_mensaje (id_tipo_mensaje),
  id_tipo_adaptador         smallint not null
                            constraint fk_mensaje_crudo_tipo_adaptador references catalog_schema.tbl_tipo_adaptador (id_tipo_adaptador),
  id_estado_mensaje         smallint not null
                            constraint fk_mensaje_crudo_estado_mensaje references catalog_schema.tbl_estado_mensaje (id_estado_mensaje),
  es_simulado               boolean not null default false,
  cod_sesion_arranque       text,
  num_secuencia             bigint constraint chk_mensaje_crudo_secuencia check (num_secuencia is null or num_secuencia >= 0),
  payload                   jsonb not null,
  fecha_recepcion           timestamptz not null default now(),
  fecha_procesamiento       timestamptz not null default now(),
  -- id_dispositivo NULL (dispositivo no registrado) no se valida (MATCH SIMPLE)
  constraint fk_mensaje_crudo_dispositivo foreign key (id_dispositivo, es_simulado)
    references core_schema.tbl_dispositivo (id_dispositivo, es_simulado) on delete cascade
);
create index idx_mensaje_crudo_dispositivo_fecha on raw_schema.tbl_mensaje_crudo (id_dispositivo, fecha_recepcion desc);
create index idx_mensaje_crudo_fecha_recepcion   on raw_schema.tbl_mensaje_crudo (fecha_recepcion);
create trigger trg_mensaje_crudo_inmutable
  before update on raw_schema.tbl_mensaje_crudo
  for each row execute function core_schema.fn_bloquear_actualizacion();

-- ------------------------------------------------------------------ telemetría normalizada
create table core_schema.tbl_telemetria (
  id_telemetria        bigint generated always as identity constraint pk_telemetria primary key,
  id_dispositivo       bigint not null,
  id_sesion_arranque   bigint not null,
  num_secuencia        bigint not null constraint chk_telemetria_secuencia check (num_secuencia >= 0),
  id_mensaje_crudo     bigint constraint fk_telemetria_mensaje_crudo
                       references raw_schema.tbl_mensaje_crudo (id_mensaje_crudo) on delete set null,
  id_tipo_adaptador    smallint not null
                       constraint fk_telemetria_tipo_adaptador references catalog_schema.tbl_tipo_adaptador (id_tipo_adaptador),
  es_simulado          boolean not null default false,
  -- fecha_medicion: SÓLO si el dispositivo informó una hora UTC verosímil (si no, NULL).
  -- fecha_referencia: la medición si existe; si no, la recepción (ordenar, graficar, retener).
  fecha_medicion       timestamptz,
  fecha_recepcion      timestamptz not null default now(),
  fecha_procesamiento  timestamptz not null default now(),
  fecha_referencia     timestamptz not null,
  id_origen_fecha_medicion smallint not null
                       constraint fk_telemetria_origen_fecha_medicion references catalog_schema.tbl_origen_fecha_medicion (id_origen_fecha_medicion),
  humedad_suelo        double precision constraint chk_telemetria_humedad_suelo check (humedad_suelo between 0 and 100),
  adc_suelo            integer constraint chk_telemetria_adc_suelo check (adc_suelo between 0 and 4095),
  adc_suelo_crudo      integer constraint chk_telemetria_adc_suelo_crudo check (adc_suelo_crudo between 0 and 4095),
  distancia_tanque_cm  double precision constraint chk_telemetria_distancia check (distancia_tanque_cm between 2 and 400),
  iluminacion_pct      double precision constraint chk_telemetria_iluminacion check (iluminacion_pct between 0 and 100),
  adc_luz              integer constraint chk_telemetria_adc_luz check (adc_luz between 0 and 4095),
  adc_luz_crudo        integer constraint chk_telemetria_adc_luz_crudo check (adc_luz_crudo between 0 and 4095),
  temperatura_ambiente double precision constraint chk_telemetria_temperatura check (temperatura_ambiente between -40 and 125),
  humedad_ambiente     double precision constraint chk_telemetria_humedad_ambiente check (humedad_ambiente between 0 and 100),
  es_bomba_activa      boolean not null default false,
  es_iluminacion_activa boolean not null default false,
  es_buzzer_activo     boolean not null default false,
  es_bloqueo_tiempo    boolean not null default false,
  es_emergencia        boolean,
  id_indicador_tanque  smallint constraint fk_telemetria_indicador_tanque references catalog_schema.tbl_indicador_tanque (id_indicador_tanque),
  id_modo_bomba        smallint constraint fk_telemetria_modo_bomba references catalog_schema.tbl_modo_operacion (id_modo_operacion),
  id_modo_iluminacion  smallint constraint fk_telemetria_modo_iluminacion references catalog_schema.tbl_modo_operacion (id_modo_operacion),
  num_version_configuracion integer constraint chk_telemetria_version_config check (num_version_configuracion >= 0),
  id_calidad_suelo        smallint not null default 3 constraint fk_telemetria_calidad_suelo references catalog_schema.tbl_calidad_lectura (id_calidad_lectura),
  id_calidad_distancia    smallint not null default 3 constraint fk_telemetria_calidad_distancia references catalog_schema.tbl_calidad_lectura (id_calidad_lectura),
  id_calidad_luz          smallint not null default 3 constraint fk_telemetria_calidad_luz references catalog_schema.tbl_calidad_lectura (id_calidad_lectura),
  id_calidad_temperatura  smallint not null default 3 constraint fk_telemetria_calidad_temperatura references catalog_schema.tbl_calidad_lectura (id_calidad_lectura),
  id_calidad_humedad_aire smallint not null default 3 constraint fk_telemetria_calidad_humedad_aire references catalog_schema.tbl_calidad_lectura (id_calidad_lectura),
  num_version_esquema  integer not null default 1,
  -- deduplicación: un mismo mensaje (dispositivo, sesión, secuencia) nunca produce dos filas;
  -- un reinicio (sesión nueva, secuencia 0) NO es duplicado.
  constraint uq_telemetria_dedup unique (id_dispositivo, id_sesion_arranque, num_secuencia),
  constraint fk_telemetria_dispositivo foreign key (id_dispositivo, es_simulado)
    references core_schema.tbl_dispositivo (id_dispositivo, es_simulado) on delete cascade,
  constraint fk_telemetria_sesion foreign key (id_sesion_arranque, id_dispositivo)
    references core_schema.tbl_sesion_arranque (id_sesion_arranque, id_dispositivo) on delete cascade,
  -- la hora de recepción jamás se hace pasar por hora de medición (id 1 = DISPOSITIVO_UTC)
  constraint chk_telemetria_origen_fecha check (
    (id_origen_fecha_medicion = 1 and fecha_medicion is not null and fecha_referencia = fecha_medicion)
    or (id_origen_fecha_medicion <> 1 and fecha_medicion is null and fecha_referencia = fecha_recepcion)),
  -- calidad coherente: si hay medición, la lectura es válida (id 1 = OK)
  constraint chk_telemetria_calidad_suelo        check (humedad_suelo        is null or id_calidad_suelo = 1),
  constraint chk_telemetria_calidad_distancia    check (distancia_tanque_cm  is null or id_calidad_distancia = 1),
  constraint chk_telemetria_calidad_luz          check (iluminacion_pct      is null or id_calidad_luz = 1),
  constraint chk_telemetria_calidad_temperatura  check (temperatura_ambiente is null or id_calidad_temperatura = 1),
  constraint chk_telemetria_calidad_humedad_aire check (humedad_ambiente     is null or id_calidad_humedad_aire = 1)
);
create index idx_telemetria_dispositivo_fecha on core_schema.tbl_telemetria (id_dispositivo, fecha_referencia desc);
create index idx_telemetria_fecha_referencia  on core_schema.tbl_telemetria (fecha_referencia);
create index idx_telemetria_mensaje_crudo     on core_schema.tbl_telemetria (id_mensaje_crudo) where id_mensaje_crudo is not null;

-- ------------------------------------------------------------------ estado actual (instantánea tipada)
-- Refleja SIEMPRE el último mensaje aceptado (la telemetría se consolida a 1 fila/10 s).
-- Todas las columnas de medición son NULL hasta el primer mensaje.
create table core_schema.tbl_estado_actual (
  id_dispositivo       bigint not null constraint pk_estado_actual primary key
                       constraint fk_estado_actual_dispositivo references core_schema.tbl_dispositivo (id_dispositivo) on delete cascade,
  id_sesion_arranque   bigint,
  num_orden_sesion     integer,
  num_secuencia        bigint constraint chk_estado_actual_secuencia check (num_secuencia >= 0),
  fecha_medicion       timestamptz,
  fecha_recepcion      timestamptz,
  fecha_procesamiento  timestamptz,
  fecha_referencia     timestamptz,
  id_origen_fecha_medicion smallint
                       constraint fk_estado_actual_origen_fecha_medicion references catalog_schema.tbl_origen_fecha_medicion (id_origen_fecha_medicion),
  humedad_suelo        double precision constraint chk_estado_actual_humedad_suelo check (humedad_suelo between 0 and 100),
  adc_suelo            integer constraint chk_estado_actual_adc_suelo check (adc_suelo between 0 and 4095),
  adc_suelo_crudo      integer constraint chk_estado_actual_adc_suelo_crudo check (adc_suelo_crudo between 0 and 4095),
  distancia_tanque_cm  double precision constraint chk_estado_actual_distancia check (distancia_tanque_cm between 2 and 400),
  iluminacion_pct      double precision constraint chk_estado_actual_iluminacion check (iluminacion_pct between 0 and 100),
  adc_luz              integer constraint chk_estado_actual_adc_luz check (adc_luz between 0 and 4095),
  adc_luz_crudo        integer constraint chk_estado_actual_adc_luz_crudo check (adc_luz_crudo between 0 and 4095),
  temperatura_ambiente double precision constraint chk_estado_actual_temperatura check (temperatura_ambiente between -40 and 125),
  humedad_ambiente     double precision constraint chk_estado_actual_humedad_ambiente check (humedad_ambiente between 0 and 100),
  es_bomba_activa      boolean,
  es_iluminacion_activa boolean,
  es_buzzer_activo     boolean,
  es_bloqueo_tiempo    boolean,
  es_emergencia        boolean,
  id_indicador_tanque  smallint constraint fk_estado_actual_indicador_tanque references catalog_schema.tbl_indicador_tanque (id_indicador_tanque),
  id_modo_bomba        smallint constraint fk_estado_actual_modo_bomba references catalog_schema.tbl_modo_operacion (id_modo_operacion),
  id_modo_iluminacion  smallint constraint fk_estado_actual_modo_iluminacion references catalog_schema.tbl_modo_operacion (id_modo_operacion),
  num_version_configuracion integer constraint chk_estado_actual_version_config check (num_version_configuracion >= 0),
  id_calidad_suelo        smallint constraint fk_estado_actual_calidad_suelo references catalog_schema.tbl_calidad_lectura (id_calidad_lectura),
  id_calidad_distancia    smallint constraint fk_estado_actual_calidad_distancia references catalog_schema.tbl_calidad_lectura (id_calidad_lectura),
  id_calidad_luz          smallint constraint fk_estado_actual_calidad_luz references catalog_schema.tbl_calidad_lectura (id_calidad_lectura),
  id_calidad_temperatura  smallint constraint fk_estado_actual_calidad_temperatura references catalog_schema.tbl_calidad_lectura (id_calidad_lectura),
  id_calidad_humedad_aire smallint constraint fk_estado_actual_calidad_humedad_aire references catalog_schema.tbl_calidad_lectura (id_calidad_lectura),
  fecha_ultimo_mensaje timestamptz,
  id_estado_conexion   smallint not null default 3
                       constraint fk_estado_actual_estado_conexion references catalog_schema.tbl_estado_conexion (id_estado_conexion),
  desc_motivo_conexion text,
  fecha_actualizacion  timestamptz not null default now(),
  constraint fk_estado_actual_sesion foreign key (id_sesion_arranque, id_dispositivo)
    references core_schema.tbl_sesion_arranque (id_sesion_arranque, id_dispositivo) on delete set null (id_sesion_arranque),
  constraint chk_estado_actual_orden check ((num_orden_sesion is null) = (num_secuencia is null)),
  constraint chk_estado_actual_origen_fecha check (
    id_origen_fecha_medicion is null or ((id_origen_fecha_medicion = 1) = (fecha_medicion is not null))),
  constraint chk_estado_actual_calidad_suelo        check (humedad_suelo        is null or id_calidad_suelo = 1),
  constraint chk_estado_actual_calidad_distancia    check (distancia_tanque_cm  is null or id_calidad_distancia = 1),
  constraint chk_estado_actual_calidad_luz          check (iluminacion_pct      is null or id_calidad_luz = 1),
  constraint chk_estado_actual_calidad_temperatura  check (temperatura_ambiente is null or id_calidad_temperatura = 1),
  constraint chk_estado_actual_calidad_humedad_aire check (humedad_ambiente     is null or id_calidad_humedad_aire = 1)
);
create index idx_estado_actual_sesion on core_schema.tbl_estado_actual (id_sesion_arranque) where id_sesion_arranque is not null;

-- ------------------------------------------------------------------ configuración versionada
create table core_schema.tbl_configuracion_version (
  id_configuracion_version bigint generated always as identity constraint pk_configuracion_version primary key,
  id_dispositivo           bigint not null
                           constraint fk_configuracion_version_dispositivo references core_schema.tbl_dispositivo (id_dispositivo) on delete cascade,
  -- 0 = valores de fábrica que reporta el dispositivo antes de recibir configuración; las deseadas empiezan en 1
  num_version              integer not null constraint chk_configuracion_version_num check (num_version >= 0),
  umbral_humedad_suelo_pct double precision not null constraint chk_configuracion_version_umbral_suelo check (umbral_humedad_suelo_pct between 0 and 100),
  umbral_iluminacion_pct   double precision not null constraint chk_configuracion_version_umbral_luz check (umbral_iluminacion_pct between 0 and 100),
  duracion_manual_s        integer not null constraint chk_configuracion_version_duracion check (duracion_manual_s between 1 and 30),
  intervalo_telemetria_s   integer not null constraint chk_configuracion_version_intervalo check (intervalo_telemetria_s between 2 and 300),
  desc_actor               text not null,
  id_origen_comando        smallint not null
                           constraint fk_configuracion_version_origen references catalog_schema.tbl_origen_comando (id_origen_comando),
  fecha_creacion           timestamptz not null default now(),
  constraint uq_configuracion_version unique (id_dispositivo, num_version)
);
create trigger trg_configuracion_version_inmutable
  before update on core_schema.tbl_configuracion_version
  for each row execute function core_schema.fn_bloquear_actualizacion();

-- Deseada vs. aplicada: los valores aplicados son los de la versión aplicada (sin copia).
-- Los límites críticos de seguridad (30 s, 5 s de reposo, 2/4/5 cm, 400 cm) NO son configurables.
create table core_schema.tbl_configuracion_dispositivo (
  id_dispositivo          bigint not null constraint pk_configuracion_dispositivo primary key
                          constraint fk_configuracion_dispositivo_dispositivo references core_schema.tbl_dispositivo (id_dispositivo) on delete cascade,
  num_version_deseada     integer not null constraint chk_configuracion_dispositivo_deseada check (num_version_deseada >= 1),
  num_version_aplicada    integer,
  id_estado_configuracion smallint not null default 4
                          constraint fk_configuracion_dispositivo_estado references catalog_schema.tbl_estado_configuracion (id_estado_configuracion),
  desc_motivo_rechazo     text,
  fecha_aplicacion        timestamptz,
  fecha_actualizacion     timestamptz not null default now(),
  constraint fk_configuracion_dispositivo_deseada foreign key (id_dispositivo, num_version_deseada)
    references core_schema.tbl_configuracion_version (id_dispositivo, num_version),
  -- MATCH SIMPLE: sin versión aplicada no se valida
  constraint fk_configuracion_dispositivo_aplicada foreign key (id_dispositivo, num_version_aplicada)
    references core_schema.tbl_configuracion_version (id_dispositivo, num_version),
  constraint chk_configuracion_dispositivo_aplicada check (num_version_aplicada is null or num_version_aplicada <= num_version_deseada),
  -- CONFIRMADA (id 1) exige versión aplicada igual a la deseada
  constraint chk_configuracion_dispositivo_confirmada
    check (id_estado_configuracion <> 1 or num_version_aplicada = num_version_deseada)
);
create trigger trg_configuracion_dispositivo_fecha
  before update on core_schema.tbl_configuracion_dispositivo
  for each row execute function core_schema.fn_tocar_fecha_actualizacion();

-- ------------------------------------------------------------------ perfiles (sólo Supabase)
create table core_schema.tbl_perfil (
  id_perfil      uuid not null constraint pk_perfil primary key
                 constraint fk_perfil_usuario references auth.users (id) on delete cascade,
  desc_nombre    text,
  id_rol         smallint not null default 3 constraint fk_perfil_rol references catalog_schema.tbl_rol (id_rol),
  fecha_creacion timestamptz not null default now()
);

-- Cada usuario nuevo nace como OBSERVADOR (id_rol 3). Nunca se asigna admin automáticamente.
create function core_schema.fn_crear_perfil_nuevo_usuario()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into core_schema.tbl_perfil (id_perfil, desc_nombre, id_rol)
  values (new.id, split_part(coalesce(new.email, ''), '@', 1), 3)
  on conflict (id_perfil) do nothing;
  return new;
end;
$$;

create trigger trg_perfil_nuevo_usuario
  after insert on auth.users
  for each row execute function core_schema.fn_crear_perfil_nuevo_usuario();

create table core_schema.tbl_membresia_dispositivo (
  id_perfil      uuid   not null constraint fk_membresia_perfil references core_schema.tbl_perfil (id_perfil) on delete cascade,
  id_dispositivo bigint not null constraint fk_membresia_dispositivo references core_schema.tbl_dispositivo (id_dispositivo) on delete cascade,
  id_rol         smallint not null constraint fk_membresia_rol references catalog_schema.tbl_rol (id_rol),
  fecha_creacion timestamptz not null default now(),
  constraint pk_membresia_dispositivo primary key (id_perfil, id_dispositivo)
);
create index idx_membresia_dispositivo on core_schema.tbl_membresia_dispositivo (id_dispositivo);

-- ------------------------------------------------------------------ comandos
create table core_schema.tbl_comando (
  id_comando         uuid not null default gen_random_uuid() constraint pk_comando primary key,
  id_dispositivo     bigint not null,
  id_tipo_comando    smallint not null constraint fk_comando_tipo_comando references catalog_schema.tbl_tipo_comando (id_tipo_comando),
  es_activar         boolean,
  id_modo_operacion  smallint constraint fk_comando_modo_operacion references catalog_schema.tbl_modo_operacion (id_modo_operacion),
  duracion_s         integer,
  id_estado_comando  smallint not null default 1 constraint fk_comando_estado_comando references catalog_schema.tbl_estado_comando (id_estado_comando),
  id_motivo_comando  smallint constraint fk_comando_motivo_comando references catalog_schema.tbl_motivo_comando (id_motivo_comando),
  id_origen_comando  smallint not null default 2 constraint fk_comando_origen_comando references catalog_schema.tbl_origen_comando (id_origen_comando),
  desc_solicitante   text not null,
  id_usuario         uuid constraint fk_comando_usuario references core_schema.tbl_perfil (id_perfil) on delete set null,
  es_simulado        boolean not null default false,
  fecha_creacion     timestamptz not null default now(),
  fecha_reclamo      timestamptz,
  fecha_envio        timestamptz,
  fecha_expiracion   timestamptz not null,
  fecha_resolucion   timestamptz,
  constraint fk_comando_dispositivo foreign key (id_dispositivo, es_simulado)
    references core_schema.tbl_dispositivo (id_dispositivo, es_simulado) on delete cascade,
  -- tipos 1-2 (RIEGO/ILUMINACION): ON/OFF; tipos 3-4 (MODO_*): AUTO/MANUAL
  constraint chk_comando_valor check (
    (id_tipo_comando in (1, 2) and es_activar is not null and id_modo_operacion is null) or
    (id_tipo_comando in (3, 4) and es_activar is null and id_modo_operacion is not null)),
  -- límite crítico: 1 a 30 s, sólo al ACTIVAR el riego
  constraint chk_comando_duracion check (
    duracion_s is null or (id_tipo_comando = 1 and es_activar and duracion_s between 1 and 30)),
  constraint chk_comando_expiracion check (fecha_expiracion > fecha_creacion),
  -- estados terminales (3 a 6) exigen fecha_resolucion; los no terminales no la tienen
  constraint chk_comando_resolucion check ((id_estado_comando < 3) = (fecha_resolucion is null))
);
create index idx_comando_dispositivo_fecha on core_schema.tbl_comando (id_dispositivo, fecha_creacion desc);
create index idx_comando_abiertos          on core_schema.tbl_comando (id_estado_comando, fecha_expiracion) where id_estado_comando in (1, 2);
create index idx_comando_usuario_fecha     on core_schema.tbl_comando (id_usuario, fecha_creacion desc) where id_usuario is not null;

create table core_schema.tbl_confirmacion_comando (
  id_confirmacion       bigint generated always as identity constraint pk_confirmacion_comando primary key,
  id_comando            uuid not null constraint fk_confirmacion_comando_comando references core_schema.tbl_comando (id_comando) on delete cascade,
  id_estado_comando     smallint not null constraint fk_confirmacion_comando_estado references catalog_schema.tbl_estado_comando (id_estado_comando),
  id_motivo_comando     smallint constraint fk_confirmacion_comando_motivo references catalog_schema.tbl_motivo_comando (id_motivo_comando),
  desc_motivo_dispositivo text,   -- motivo textual tal como lo envió el dispositivo (puede no estar en el catálogo)
  es_bomba_activa       boolean,
  es_iluminacion_activa boolean,
  fecha_confirmacion    timestamptz not null,
  fecha_recepcion       timestamptz not null default now(),
  fecha_procesamiento   timestamptz not null default now(),
  constraint chk_confirmacion_comando_estado check (id_estado_comando in (3, 4, 5, 6)),
  -- ack idempotente: el mismo resultado del mismo instante no se duplica
  constraint uq_confirmacion_dedup unique (id_comando, id_estado_comando, fecha_confirmacion)
);
create index idx_confirmacion_comando on core_schema.tbl_confirmacion_comando (id_comando, fecha_confirmacion desc);

-- Máquina de estados: los terminales no retroceden (excepción: EXPIRADO→CONFIRMADO, el dispositivo
-- es la fuente de verdad) y CONFIRMADO exige una confirmación registrada del dispositivo.
create function core_schema.fn_validar_transicion_comando()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id_dispositivo is distinct from old.id_dispositivo
     or new.id_tipo_comando is distinct from old.id_tipo_comando
     or new.es_activar is distinct from old.es_activar
     or new.id_modo_operacion is distinct from old.id_modo_operacion
     or new.duracion_s is distinct from old.duracion_s
     or new.fecha_creacion is distinct from old.fecha_creacion then
    raise exception 'COMANDO_INMUTABLE' using errcode = 'P0422';
  end if;
  if new.id_estado_comando is distinct from old.id_estado_comando then
    if old.id_estado_comando >= 3 then
      if not (old.id_estado_comando = 5 and new.id_estado_comando = 3) then
        raise exception 'TRANSICION_COMANDO_INVALIDA:%->%', old.id_estado_comando, new.id_estado_comando
          using errcode = 'P0422';
      end if;
    elsif new.id_estado_comando < old.id_estado_comando then
      raise exception 'TRANSICION_COMANDO_INVALIDA:%->%', old.id_estado_comando, new.id_estado_comando
        using errcode = 'P0422';
    end if;
    if new.id_estado_comando = 3 and not exists (
         select 1 from core_schema.tbl_confirmacion_comando c
          where c.id_comando = new.id_comando and c.id_estado_comando = 3) then
      raise exception 'CONFIRMACION_REQUERIDA' using errcode = 'P0422';
    end if;
  end if;
  return new;
end;
$$;
create trigger trg_comando_transicion
  before update on core_schema.tbl_comando
  for each row execute function core_schema.fn_validar_transicion_comando();

-- ------------------------------------------------------------------ eventos de actuadores / alertas / sistema
create function core_schema.fn_validar_categoria_evento()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (
       select 1 from catalog_schema.tbl_tipo_evento t
        where t.id_tipo_evento = new.id_tipo_evento
          and t.id_categoria_evento = tg_argv[0]::smallint) then
    raise exception 'CATEGORIA_EVENTO_INVALIDA:%', tg_table_name using errcode = 'P0422';
  end if;
  return new;
end;
$$;

create table core_schema.tbl_evento_actuador (
  id_evento_actuador   bigint generated always as identity constraint pk_evento_actuador primary key,
  id_dispositivo       bigint not null,
  id_tipo_evento       smallint not null constraint fk_evento_actuador_tipo_evento references catalog_schema.tbl_tipo_evento (id_tipo_evento),
  id_tipo_adaptador    smallint not null constraint fk_evento_actuador_tipo_adaptador references catalog_schema.tbl_tipo_adaptador (id_tipo_adaptador),
  es_simulado          boolean not null default false,
  cod_dedup            text not null,
  desc_mensaje         text not null,
  detalle              jsonb not null default '{}'::jsonb,
  id_tipo_actuador     smallint not null constraint fk_evento_actuador_tipo_actuador references catalog_schema.tbl_tipo_actuador (id_tipo_actuador),
  es_activo            boolean,
  id_modo_operacion    smallint constraint fk_evento_actuador_modo_operacion references catalog_schema.tbl_modo_operacion (id_modo_operacion),
  duracion_s           integer constraint chk_evento_actuador_duracion check (duracion_s >= 0),
  es_duracion_estimada boolean not null default false,
  id_comando           uuid constraint fk_evento_actuador_comando references core_schema.tbl_comando (id_comando) on delete set null,
  fecha_evento         timestamptz not null,
  fecha_recepcion      timestamptz not null default now(),
  fecha_procesamiento  timestamptz not null default now(),
  constraint fk_evento_actuador_dispositivo foreign key (id_dispositivo, es_simulado)
    references core_schema.tbl_dispositivo (id_dispositivo, es_simulado) on delete cascade,
  constraint uq_evento_actuador_dedup unique (id_dispositivo, cod_dedup)
);
create index idx_evento_actuador_dispositivo_fecha on core_schema.tbl_evento_actuador (id_dispositivo, fecha_evento desc);
create index idx_evento_actuador_comando on core_schema.tbl_evento_actuador (id_comando) where id_comando is not null;
create trigger trg_evento_actuador_categoria
  before insert or update of id_tipo_evento on core_schema.tbl_evento_actuador
  for each row execute function core_schema.fn_validar_categoria_evento('1');

create table core_schema.tbl_alerta (
  id_alerta            bigint generated always as identity constraint pk_alerta primary key,
  id_dispositivo       bigint not null,
  id_tipo_evento       smallint not null constraint fk_alerta_tipo_evento references catalog_schema.tbl_tipo_evento (id_tipo_evento),
  id_severidad         smallint not null constraint fk_alerta_severidad references catalog_schema.tbl_severidad (id_severidad),
  id_tipo_adaptador    smallint not null constraint fk_alerta_tipo_adaptador references catalog_schema.tbl_tipo_adaptador (id_tipo_adaptador),
  es_simulado          boolean not null default false,
  cod_dedup            text not null,
  desc_mensaje         text not null,
  detalle              jsonb not null default '{}'::jsonb,
  id_comando           uuid constraint fk_alerta_comando references core_schema.tbl_comando (id_comando) on delete set null,
  fecha_evento         timestamptz not null,
  fecha_resolucion     timestamptz,
  fecha_recepcion      timestamptz not null default now(),
  fecha_procesamiento  timestamptz not null default now(),
  constraint fk_alerta_dispositivo foreign key (id_dispositivo, es_simulado)
    references core_schema.tbl_dispositivo (id_dispositivo, es_simulado) on delete cascade,
  constraint uq_alerta_dedup unique (id_dispositivo, cod_dedup),
  constraint chk_alerta_resolucion check (fecha_resolucion is null or fecha_resolucion >= fecha_evento)
);
create index idx_alerta_dispositivo_fecha on core_schema.tbl_alerta (id_dispositivo, fecha_evento desc);
create index idx_alerta_abiertas on core_schema.tbl_alerta (id_dispositivo, id_tipo_evento) where fecha_resolucion is null;
create index idx_alerta_comando on core_schema.tbl_alerta (id_comando) where id_comando is not null;
create trigger trg_alerta_categoria
  before insert or update of id_tipo_evento on core_schema.tbl_alerta
  for each row execute function core_schema.fn_validar_categoria_evento('2');

create table core_schema.tbl_evento_sistema (
  id_evento_sistema    bigint generated always as identity constraint pk_evento_sistema primary key,
  id_dispositivo       bigint not null,
  id_tipo_evento       smallint not null constraint fk_evento_sistema_tipo_evento references catalog_schema.tbl_tipo_evento (id_tipo_evento),
  id_severidad         smallint not null constraint fk_evento_sistema_severidad references catalog_schema.tbl_severidad (id_severidad),
  id_tipo_adaptador    smallint not null constraint fk_evento_sistema_tipo_adaptador references catalog_schema.tbl_tipo_adaptador (id_tipo_adaptador),
  es_simulado          boolean not null default false,
  cod_dedup            text not null,
  desc_mensaje         text not null,
  detalle              jsonb not null default '{}'::jsonb,
  fecha_evento         timestamptz not null,
  fecha_recepcion      timestamptz not null default now(),
  fecha_procesamiento  timestamptz not null default now(),
  constraint fk_evento_sistema_dispositivo foreign key (id_dispositivo, es_simulado)
    references core_schema.tbl_dispositivo (id_dispositivo, es_simulado) on delete cascade,
  constraint uq_evento_sistema_dedup unique (id_dispositivo, cod_dedup)
);
create index idx_evento_sistema_dispositivo_fecha on core_schema.tbl_evento_sistema (id_dispositivo, fecha_evento desc);
create trigger trg_evento_sistema_categoria
  before insert or update of id_tipo_evento on core_schema.tbl_evento_sistema
  for each row execute function core_schema.fn_validar_categoria_evento('3');

-- Un evento de recuperación cierra las alertas abiertas equivalentes.
create function core_schema.fn_resolver_alertas(
  p_id_dispositivo bigint, p_id_tipo_recuperacion smallint, p_fecha timestamptz, p_sensor text default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
  v_tipos smallint[] := case p_id_tipo_recuperacion
    when 13 then array[6, 7]::smallint[]    -- TANK_NORMAL  → TANK_EMERGENCY, TANK_WARNING
    when 14 then array[8]::smallint[]       -- SENSOR_RECOVERED → SENSOR_FAILURE (mismo sensor)
    when 15 then array[9]::smallint[]       -- DEVICE_ONLINE → DEVICE_OFFLINE
    else array[]::smallint[] end;
begin
  update core_schema.tbl_alerta a
     set fecha_resolucion = greatest(p_fecha, a.fecha_evento)
   where a.id_dispositivo = p_id_dispositivo
     and a.fecha_resolucion is null
     and a.id_tipo_evento = any (v_tipos)
     and (p_id_tipo_recuperacion <> 14 or p_sensor is null or a.detalle ->> 'sensor' is not distinct from p_sensor);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- ------------------------------------------------------------------ auditoría (sólo inserción)
create table core_schema.tbl_auditoria (
  id_auditoria             bigint generated always as identity constraint pk_auditoria primary key,
  fecha_evento             timestamptz not null default now(),
  desc_actor               text not null,
  id_usuario               uuid constraint fk_auditoria_usuario references core_schema.tbl_perfil (id_perfil) on delete set null,
  id_rol                   smallint constraint fk_auditoria_rol references catalog_schema.tbl_rol (id_rol),
  id_tipo_accion_auditoria smallint not null constraint fk_auditoria_tipo_accion references catalog_schema.tbl_tipo_accion_auditoria (id_tipo_accion_auditoria),
  id_dispositivo           bigint constraint fk_auditoria_dispositivo references core_schema.tbl_dispositivo (id_dispositivo) on delete set null,
  cod_objetivo             text,
  detalle                  jsonb not null default '{}'::jsonb
);
create index idx_auditoria_fecha on core_schema.tbl_auditoria (fecha_evento desc);
create index idx_auditoria_dispositivo_fecha on core_schema.tbl_auditoria (id_dispositivo, fecha_evento desc) where id_dispositivo is not null;

-- Impide UPDATE/DELETE salvo la anulación de referencias (ON DELETE SET NULL de usuario/dispositivo).
create function core_schema.fn_proteger_auditoria()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
     and (to_jsonb(new) - array['id_usuario', 'id_dispositivo']) = (to_jsonb(old) - array['id_usuario', 'id_dispositivo'])
     and (new.id_usuario is null or new.id_usuario is not distinct from old.id_usuario)
     and (new.id_dispositivo is null or new.id_dispositivo is not distinct from old.id_dispositivo) then
    return new;
  end if;
  raise exception 'AUDITORIA_SOLO_INSERCION' using errcode = 'P0422';
end;
$$;
create trigger trg_auditoria_inmutable
  before update or delete on core_schema.tbl_auditoria
  for each row execute function core_schema.fn_proteger_auditoria();
