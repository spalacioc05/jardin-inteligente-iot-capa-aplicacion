-- =============================================================================
-- Jardín IoT · Modelo de datos v2 · 5/8 · api_schema (vistas y RPC para usuarios)
-- api_schema es el ÚNICO esquema expuesto por PostgREST (supabase/config.toml).
-- Vistas: security_invoker (respetan RLS). Funciones: SECURITY DEFINER con search_path vacío,
-- validan identidad y rol explícitamente.
-- Errores (SQLSTATE → mensaje): 28000 UNAUTHENTICATED · 42501 FORBIDDEN · P0404 DEVICE_NOT_FOUND ·
-- P0422 VALIDATION_ERROR:<detalle> · P0409 CONFIG_VERSION_CONFLICT · P0429 RATE_LIMITED.
-- =============================================================================

-- ------------------------------------------------------------------ vistas de la API
create view api_schema.view_api_dispositivo with (security_invoker = true) as
select d.cod_dispositivo,
       d.desc_nombre,
       d.desc_dispositivo,
       ta.cod_tipo_adaptador,
       d.es_simulado,
       d.fecha_creacion,
       core_schema.fn_cod_rol_efectivo(d.id_dispositivo) as cod_rol
  from core_schema.tbl_dispositivo d
  join catalog_schema.tbl_tipo_adaptador ta on ta.id_tipo_adaptador = d.id_tipo_adaptador;

create view api_schema.view_api_telemetria with (security_invoker = true) as
select * from semantic_schema.view_telemetria_detalle;

create view api_schema.view_api_estado_actual with (security_invoker = true) as
select * from semantic_schema.view_estado_dispositivo;

create view api_schema.view_api_evento with (security_invoker = true) as
select * from semantic_schema.view_evento_unificado;

create view api_schema.view_api_alerta_activa with (security_invoker = true) as
select * from semantic_schema.view_alerta_activa;

create view api_schema.view_api_comando with (security_invoker = true) as
select * from semantic_schema.view_comando_detalle;

create view api_schema.view_api_configuracion with (security_invoker = true) as
select * from semantic_schema.view_configuracion_detalle;

-- Errores de calidad: visibles sólo para operadores y administradores (RLS de tbl_error_calidad).
create view api_schema.view_api_error_calidad with (security_invoker = true) as
select * from semantic_schema.view_error_calidad_detalle;

-- ------------------------------------------------------------------ utilidades internas (core_schema)
create function core_schema.fn_actor_label(p_id_usuario uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select nullif(p.desc_nombre, '') from core_schema.tbl_perfil p where p.id_perfil = p_id_usuario),
    p_id_usuario::text);
$$;

create function core_schema.fn_configuracion_por_defecto()
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select '{"umbral_humedad_suelo_pct": 50, "umbral_iluminacion_pct": 3,
           "duracion_manual_s": 10, "intervalo_telemetria_s": 5}'::jsonb;
$$;

create function core_schema.fn_valores_version(p_id_dispositivo bigint, p_num_version integer)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
           'umbral_humedad_suelo_pct', v.umbral_humedad_suelo_pct,
           'umbral_iluminacion_pct',   v.umbral_iluminacion_pct,
           'duracion_manual_s',        v.duracion_manual_s,
           'intervalo_telemetria_s',   v.intervalo_telemetria_s)
    from core_schema.tbl_configuracion_version v
   where v.id_dispositivo = p_id_dispositivo and v.num_version = p_num_version;
$$;

-- Crea la versión 1 y la fila de estado de configuración si el dispositivo aún no tiene.
create function core_schema.fn_asegurar_configuracion(
  p_id_dispositivo bigint, p_valores jsonb, p_actor text, p_id_origen smallint, p_fecha timestamptz default now()
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from core_schema.tbl_configuracion_dispositivo c where c.id_dispositivo = p_id_dispositivo) then
    return;
  end if;
  insert into core_schema.tbl_configuracion_version (
    id_dispositivo, num_version, umbral_humedad_suelo_pct, umbral_iluminacion_pct,
    duracion_manual_s, intervalo_telemetria_s, desc_actor, id_origen_comando, fecha_creacion)
  values (
    p_id_dispositivo, 1,
    (p_valores ->> 'umbral_humedad_suelo_pct')::double precision,
    (p_valores ->> 'umbral_iluminacion_pct')::double precision,
    (p_valores ->> 'duracion_manual_s')::numeric::integer,
    (p_valores ->> 'intervalo_telemetria_s')::numeric::integer,
    p_actor, p_id_origen, p_fecha)
  on conflict (id_dispositivo, num_version) do nothing;
  insert into core_schema.tbl_configuracion_dispositivo (id_dispositivo, num_version_deseada, id_estado_configuracion)
  values (p_id_dispositivo, 1, 4)
  on conflict (id_dispositivo) do nothing;
end;
$$;

-- Inserta una versión nueva (inmutable) y la marca como deseada/PENDIENTE. Devuelve su número.
-- Debe llamarse con la fila de tbl_configuracion_dispositivo bloqueada (FOR UPDATE).
create function core_schema.fn_crear_version_configuracion(
  p_id_dispositivo bigint, p_valores jsonb, p_actor text, p_id_origen smallint, p_fecha timestamptz default now()
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nueva integer;
begin
  select c.num_version_deseada + 1 into v_nueva
    from core_schema.tbl_configuracion_dispositivo c
   where c.id_dispositivo = p_id_dispositivo
   for update;
  insert into core_schema.tbl_configuracion_version (
    id_dispositivo, num_version, umbral_humedad_suelo_pct, umbral_iluminacion_pct,
    duracion_manual_s, intervalo_telemetria_s, desc_actor, id_origen_comando, fecha_creacion)
  values (
    p_id_dispositivo, v_nueva,
    (p_valores ->> 'umbral_humedad_suelo_pct')::double precision,
    (p_valores ->> 'umbral_iluminacion_pct')::double precision,
    (p_valores ->> 'duracion_manual_s')::numeric::integer,
    (p_valores ->> 'intervalo_telemetria_s')::numeric::integer,
    p_actor, p_id_origen, p_fecha);
  update core_schema.tbl_configuracion_dispositivo
     set num_version_deseada = v_nueva,
         id_estado_configuracion = 2,   -- PENDIENTE
         desc_motivo_rechazo = null
   where id_dispositivo = p_id_dispositivo;
  return v_nueva;
end;
$$;

-- ------------------------------------------------------------------ dispositivos del usuario
create function api_schema.fn_mis_dispositivos()
returns table (
  cod_dispositivo text, desc_nombre text, desc_dispositivo text, cod_tipo_adaptador text,
  es_simulado boolean, fecha_creacion timestamptz, cod_rol text
)
language sql
stable
security definer
set search_path = ''
as $$
  select d.cod_dispositivo, d.desc_nombre, d.desc_dispositivo, ta.cod_tipo_adaptador,
         d.es_simulado, d.fecha_creacion, core_schema.fn_cod_rol_efectivo(d.id_dispositivo)
    from core_schema.tbl_dispositivo d
    join catalog_schema.tbl_tipo_adaptador ta on ta.id_tipo_adaptador = d.id_tipo_adaptador
   where d.id_dispositivo in (select core_schema.fn_dispositivos_accesibles(1))
   order by d.es_simulado, d.desc_nombre;
$$;

-- ------------------------------------------------------------------ solicitar comando
-- Espejo de backend/app/domain/rules.py. La validación de la nube es una defensa adicional:
-- el firmware conserva la autoridad final sobre los GPIO. Una orden NO es CONFIRMADA hasta que
-- el dispositivo la confirma (tbl_confirmacion_comando).
create function api_schema.fn_solicitar_comando(
  p_cod_dispositivo   text,
  p_cod_tipo_comando  text,
  p_cod_valor         text,
  p_duracion_s        integer default null,
  p_id_comando        uuid    default null,
  p_ttl_s             integer default 20
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid      uuid := (select auth.uid());
  v_dev      core_schema.tbl_dispositivo;
  v_existe   core_schema.tbl_comando;
  v_tipo     smallint;
  v_nivel    integer;
  v_est      record;
  v_thr      double precision;
  v_dur_cfg  integer;
  v_dist     double precision;
  v_suelo    double precision;
  v_dur      integer := p_duracion_s;
  v_motivos  text[] := '{}';
  v_id       uuid;
  v_actor    text;
  v_rechazo  boolean;
  v_salida   jsonb;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED' using errcode = '28000';
  end if;
  select * into v_dev from core_schema.tbl_dispositivo where cod_dispositivo = p_cod_dispositivo;
  if not found then
    raise exception 'DEVICE_NOT_FOUND' using errcode = 'P0404';
  end if;
  v_nivel := core_schema.fn_nivel_rol_efectivo(v_dev.id_dispositivo);
  if v_nivel < 2 then   -- operador o administrador; los observadores no controlan actuadores
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  v_tipo := core_schema.fn_id_catalogo('tipo_comando', p_cod_tipo_comando);
  if v_tipo is null then
    raise exception 'VALIDATION_ERROR:comando' using errcode = 'P0422';
  end if;
  if p_cod_valor is null
     or (p_cod_tipo_comando in ('RIEGO_MANUAL', 'ILUMINACION_MANUAL') and p_cod_valor not in ('ON', 'OFF'))
     or (p_cod_tipo_comando in ('MODO_BOMBA', 'MODO_ILUMINACION') and p_cod_valor not in ('AUTO', 'MANUAL')) then
    raise exception 'VALIDATION_ERROR:estado' using errcode = 'P0422';
  end if;
  if p_duracion_s is not null and not (p_cod_tipo_comando = 'RIEGO_MANUAL' and p_cod_valor = 'ON') then
    raise exception 'VALIDATION_ERROR:duracion_s solo aplica a RIEGO_MANUAL ON' using errcode = 'P0422';
  end if;
  if p_duracion_s is not null and p_duracion_s not between 1 and 30 then
    raise exception 'VALIDATION_ERROR:duracion_s fuera de 1..30' using errcode = 'P0422';
  end if;
  if p_ttl_s is null or p_ttl_s not between 2 and 120 then
    raise exception 'VALIDATION_ERROR:ttl_s fuera de 2..120' using errcode = 'P0422';
  end if;

  -- idempotencia: el mismo id_comando devuelve la orden existente sin crear otra
  if p_id_comando is not null then
    select * into v_existe from core_schema.tbl_comando where id_comando = p_id_comando;
    if found then
      if v_existe.id_dispositivo <> v_dev.id_dispositivo
         or (v_existe.id_usuario is distinct from v_uid and v_nivel < 3) then
        raise exception 'FORBIDDEN' using errcode = '42501';
      end if;
      select to_jsonb(v) into v_salida from semantic_schema.view_comando_detalle v where v.id_comando = p_id_comando;
      return v_salida;
    end if;
  end if;

  -- límite de frecuencia por usuario: 30 órdenes por minuto
  if (select count(*) from core_schema.tbl_comando c
       where c.id_usuario = v_uid and c.fecha_creacion > now() - interval '1 minute') >= 30 then
    raise exception 'RATE_LIMITED' using errcode = 'P0429';
  end if;

  -- configuración efectiva (aplicada si existe, si no deseada) para umbral y duración por defecto
  select coalesce(va.umbral_humedad_suelo_pct, vd.umbral_humedad_suelo_pct),
         coalesce(va.duracion_manual_s, vd.duracion_manual_s)
    into v_thr, v_dur_cfg
    from core_schema.tbl_configuracion_dispositivo cd
    join core_schema.tbl_configuracion_version vd
         on vd.id_dispositivo = cd.id_dispositivo and vd.num_version = cd.num_version_deseada
    left join core_schema.tbl_configuracion_version va
         on va.id_dispositivo = cd.id_dispositivo and va.num_version = cd.num_version_aplicada
   where cd.id_dispositivo = v_dev.id_dispositivo;
  v_thr := coalesce(v_thr, 50);
  if p_cod_tipo_comando = 'RIEGO_MANUAL' and p_cod_valor = 'ON' then
    v_dur := coalesce(v_dur, v_dur_cfg, 10);
  end if;

  -- ---- bloqueos según el último estado conocido (detener la bomba nunca se bloquea)
  if not (p_cod_tipo_comando = 'RIEGO_MANUAL' and p_cod_valor = 'OFF') then
    select e.id_estado_conexion, e.fecha_ultimo_mensaje, e.fecha_referencia, e.distancia_tanque_cm,
           e.humedad_suelo, e.es_bloqueo_tiempo, e.id_modo_bomba, e.id_modo_iluminacion, e.es_bomba_activa
      into v_est
      from core_schema.tbl_estado_actual e
     where e.id_dispositivo = v_dev.id_dispositivo;
    if not found or v_est.fecha_referencia is null then
      v_motivos := array_append(v_motivos, 'ESTADO_DESCONOCIDO');
    elsif v_est.id_estado_conexion <> 1
          or v_est.fecha_ultimo_mensaje is null
          or v_est.fecha_ultimo_mensaje < now() - interval '45 seconds' then
      v_motivos := array_append(v_motivos, 'DISPOSITIVO_DESCONECTADO');
    elsif p_cod_tipo_comando = 'RIEGO_MANUAL' then
      v_dist  := v_est.distancia_tanque_cm;
      v_suelo := v_est.humedad_suelo;
      if v_dist is null or v_dist < 2 or v_dist > 400 then
        v_motivos := array_append(v_motivos, 'SENSOR_DISTANCIA_INVALIDO');
      elsif v_dist >= 4 and v_dist <= 5 then
        v_motivos := array_append(v_motivos, 'NIVEL_TANQUE_INSUFICIENTE');
      elsif v_dist > 5 then
        v_motivos := array_append(v_motivos, 'EMERGENCIA_TANQUE');
      end if;
      if v_suelo is null then
        v_motivos := array_append(v_motivos, 'SENSOR_SUELO_INVALIDO');
      elsif v_suelo >= v_thr then
        v_motivos := array_append(v_motivos, 'SUELO_HUMEDO');
      end if;
      if coalesce(v_est.es_bloqueo_tiempo, false) then
        v_motivos := array_append(v_motivos, 'REPOSO_OBLIGATORIO');
      end if;
      if v_est.id_modo_bomba = 1 then   -- AUTO
        v_motivos := array_append(v_motivos, 'MODO_AUTOMATICO_ACTIVO');
      end if;
      if coalesce(v_est.es_bomba_activa, false) then
        v_motivos := array_append(v_motivos, 'BOMBA_YA_ACTIVA');
      end if;
    elsif p_cod_tipo_comando = 'ILUMINACION_MANUAL' and v_est.id_modo_iluminacion = 1 then
      v_motivos := array_append(v_motivos, 'MODO_AUTOMATICO_ACTIVO');
    end if;
  end if;

  v_rechazo := cardinality(v_motivos) > 0;
  v_actor := core_schema.fn_actor_label(v_uid);

  insert into core_schema.tbl_comando (
    id_comando, id_dispositivo, id_tipo_comando, es_activar, id_modo_operacion, duracion_s,
    id_estado_comando, id_motivo_comando, id_origen_comando, desc_solicitante, id_usuario,
    es_simulado, fecha_creacion, fecha_expiracion, fecha_resolucion)
  values (
    coalesce(p_id_comando, gen_random_uuid()), v_dev.id_dispositivo, v_tipo,
    case when p_cod_tipo_comando in ('RIEGO_MANUAL', 'ILUMINACION_MANUAL') then p_cod_valor = 'ON' end,
    case when p_cod_tipo_comando in ('MODO_BOMBA', 'MODO_ILUMINACION')
         then core_schema.fn_id_catalogo('modo_operacion', p_cod_valor) end,
    case when p_cod_tipo_comando = 'RIEGO_MANUAL' and p_cod_valor = 'ON' then v_dur end,
    case when v_rechazo then 4 else 1 end,
    case when v_rechazo then core_schema.fn_id_catalogo('motivo_comando', v_motivos[1]) end,
    2, v_actor, v_uid, v_dev.es_simulado, now(), now() + make_interval(secs => p_ttl_s),
    case when v_rechazo then now() end)
  returning id_comando into v_id;

  insert into core_schema.tbl_auditoria (
    desc_actor, id_usuario, id_rol, id_tipo_accion_auditoria, id_dispositivo, cod_objetivo, detalle)
  values (
    v_actor, v_uid,
    (select r.id_rol from catalog_schema.tbl_rol r where r.num_nivel = v_nivel),
    case when v_rechazo then 2 else 1 end,
    v_dev.id_dispositivo, 'command:' || v_id::text,
    jsonb_build_object('comando', p_cod_tipo_comando, 'estado', p_cod_valor,
                       'duracion_s', v_dur, 'motivos', to_jsonb(v_motivos)));

  if v_rechazo then
    insert into core_schema.tbl_alerta (
      id_dispositivo, id_tipo_evento, id_severidad, id_tipo_adaptador, es_simulado, cod_dedup,
      desc_mensaje, detalle, id_comando, fecha_evento)
    values (
      v_dev.id_dispositivo,
      case when v_motivos[1] in ('NIVEL_TANQUE_INSUFICIENTE', 'EMERGENCIA_TANQUE',
                                 'SENSOR_DISTANCIA_INVALIDO', 'REPOSO_OBLIGATORIO') then 11 else 10 end,
      2, v_dev.id_tipo_adaptador, v_dev.es_simulado, 'cmd:' || v_id::text,
      format('Orden %s %s rechazada (nube): %s', p_cod_tipo_comando, p_cod_valor, v_motivos[1]),
      jsonb_build_object('command_id', v_id, 'motivos', to_jsonb(v_motivos)), v_id, now());
  end if;

  select to_jsonb(v) into v_salida from semantic_schema.view_comando_detalle v where v.id_comando = v_id;
  return v_salida;
end;
$$;

-- ------------------------------------------------------------------ configuración deseada
create function api_schema.fn_actualizar_configuracion_deseada(
  p_cod_dispositivo  text,
  p_valores          jsonb,
  p_version_esperada integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_dev    core_schema.tbl_dispositivo;
  v_cd     core_schema.tbl_configuracion_dispositivo;
  v_nivel  integer;
  v_clave  text;
  v_val    numeric;
  v_actual jsonb;
  v_nuevo  jsonb;
  v_dif    jsonb := '{}'::jsonb;
  v_ver    integer;
  v_actor  text;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED' using errcode = '28000';
  end if;
  select * into v_dev from core_schema.tbl_dispositivo where cod_dispositivo = p_cod_dispositivo;
  if not found then
    raise exception 'DEVICE_NOT_FOUND' using errcode = 'P0404';
  end if;
  v_nivel := core_schema.fn_nivel_rol_efectivo(v_dev.id_dispositivo);
  if v_nivel < 2 then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_valores is null or jsonb_typeof(p_valores) <> 'object' then
    raise exception 'VALIDATION_ERROR:valores debe ser un objeto' using errcode = 'P0422';
  end if;

  -- sólo parámetros configurables: los límites críticos (4 cm, 5 cm, 30 s, 5 s) se rechazan
  for v_clave in select jsonb_object_keys(p_valores) loop
    if v_clave not in ('umbral_humedad_suelo_pct', 'umbral_iluminacion_pct',
                       'duracion_manual_s', 'intervalo_telemetria_s') then
      raise exception 'VALIDATION_ERROR:parametro no configurable: %', v_clave using errcode = 'P0422';
    end if;
    if jsonb_typeof(p_valores -> v_clave) <> 'number' then
      raise exception 'VALIDATION_ERROR:% debe ser numerico', v_clave using errcode = 'P0422';
    end if;
    v_val := (p_valores ->> v_clave)::numeric;
    if (v_clave in ('umbral_humedad_suelo_pct', 'umbral_iluminacion_pct') and v_val not between 0 and 100)
       or (v_clave = 'duracion_manual_s' and (v_val not between 1 and 30 or v_val <> trunc(v_val)))
       or (v_clave = 'intervalo_telemetria_s' and (v_val not between 2 and 300 or v_val <> trunc(v_val))) then
      raise exception 'VALIDATION_ERROR:% fuera de rango', v_clave using errcode = 'P0422';
    end if;
  end loop;

  v_actor := core_schema.fn_actor_label(v_uid);
  perform core_schema.fn_asegurar_configuracion(
    v_dev.id_dispositivo, core_schema.fn_configuracion_por_defecto(), 'sistema', 2::smallint);
  -- bloquea la fila para serializar cambios concurrentes
  select * into v_cd from core_schema.tbl_configuracion_dispositivo
   where id_dispositivo = v_dev.id_dispositivo for update;

  if p_version_esperada is not null and p_version_esperada <> v_cd.num_version_deseada then
    raise exception 'CONFIG_VERSION_CONFLICT' using errcode = 'P0409',
      detail = format('current_version=%s', v_cd.num_version_deseada);
  end if;

  v_actual := core_schema.fn_valores_version(v_dev.id_dispositivo, v_cd.num_version_deseada);
  v_nuevo := v_actual || p_valores;
  if v_nuevo is distinct from v_actual then   -- sin cambios: no hay versión nueva
    for v_clave in select jsonb_object_keys(p_valores) loop
      if (v_actual -> v_clave) is distinct from (v_nuevo -> v_clave) then
        v_dif := v_dif || jsonb_build_object(v_clave,
          jsonb_build_object('antes', v_actual -> v_clave, 'despues', v_nuevo -> v_clave));
      end if;
    end loop;
    v_ver := core_schema.fn_crear_version_configuracion(
      v_dev.id_dispositivo, v_nuevo, v_actor, 2::smallint, now());

    insert into core_schema.tbl_auditoria (
      desc_actor, id_usuario, id_rol, id_tipo_accion_auditoria, id_dispositivo, cod_objetivo, detalle)
    values (
      v_actor, v_uid, (select r.id_rol from catalog_schema.tbl_rol r where r.num_nivel = v_nivel),
      3, v_dev.id_dispositivo, 'device:' || p_cod_dispositivo,
      jsonb_build_object('version', v_ver, 'cambios', v_dif));
    insert into core_schema.tbl_evento_sistema (
      id_dispositivo, id_tipo_evento, id_severidad, id_tipo_adaptador, es_simulado, cod_dedup,
      desc_mensaje, detalle, fecha_evento)
    values (
      v_dev.id_dispositivo, 16, 1, v_dev.id_tipo_adaptador, v_dev.es_simulado, 'cfg:cloud:' || v_ver::text,
      format('Configuración deseada actualizada (v%s).', v_ver),
      jsonb_build_object('version', v_ver, 'cambios', v_dif, 'actor', v_actor), now());
  end if;

  return (select to_jsonb(v) from semantic_schema.view_configuracion_detalle v
           where v.id_dispositivo = v_dev.id_dispositivo);
end;
$$;

create function api_schema.fn_restaurar_configuracion(p_cod_dispositivo text)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select api_schema.fn_actualizar_configuracion_deseada(
           p_cod_dispositivo, core_schema.fn_configuracion_por_defecto(), null);
$$;

-- ------------------------------------------------------------------ analítica
-- Serie agregada para gráficas históricas (comprueba pertenencia). Máx. 5000 puntos.
create function api_schema.fn_agregar_telemetria(
  p_cod_dispositivo        text,
  p_variable               text,
  p_desde                  timestamptz,
  p_hasta                  timestamptz,
  p_segundos_intervalo     integer
)
returns table (
  fecha_intervalo timestamptz,
  valor_promedio  double precision,
  valor_minimo    double precision,
  valor_maximo    double precision,
  num_muestras    bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  if (select auth.uid()) is null then
    raise exception 'UNAUTHENTICATED' using errcode = '28000';
  end if;
  if p_variable not in ('humedad_suelo', 'distancia_tanque_cm', 'temperatura_ambiente',
                        'humedad_ambiente', 'iluminacion_pct') then
    raise exception 'VALIDATION_ERROR:variable desconocida' using errcode = 'P0422';
  end if;
  if p_segundos_intervalo is null or p_segundos_intervalo < 10 or p_desde is null or p_hasta is null
     or p_desde > p_hasta
     or (extract(epoch from (p_hasta - p_desde)) / p_segundos_intervalo) > 5000 then
    raise exception 'VALIDATION_ERROR:rango/intervalo invalido (min 10 s, max 5000 puntos)' using errcode = 'P0422';
  end if;
  select d.id_dispositivo into v_id from core_schema.tbl_dispositivo d where d.cod_dispositivo = p_cod_dispositivo;
  if v_id is null or not core_schema.fn_es_miembro(v_id, 1) then
    raise exception 'DEVICE_NOT_FOUND' using errcode = 'P0404';   -- no revela existencia
  end if;
  return query execute format(
    'select to_timestamp(floor(extract(epoch from t.fecha_referencia) / $4) * $4),
            avg(t.%1$I)::double precision, min(t.%1$I)::double precision, max(t.%1$I)::double precision,
            count(t.%1$I)
       from core_schema.tbl_telemetria t
      where t.id_dispositivo = $1 and t.fecha_referencia >= $2 and t.fecha_referencia <= $3
        and t.%1$I is not null
      group by 1 order by 1', p_variable)
    using v_id, p_desde, p_hasta, p_segundos_intervalo;
end;
$$;

-- Ciclos y tiempo acumulado de la bomba. ESTIMACIÓN: la duración se deriva de marcas de tiempo
-- de eventos PUMP_STOP (es_duracion_estimada); no existe caudalímetro.
create function api_schema.fn_uso_bomba(p_cod_dispositivo text, p_desde timestamptz, p_hasta timestamptz)
returns table (num_ciclos bigint, num_segundos_activa numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  if (select auth.uid()) is null then
    raise exception 'UNAUTHENTICATED' using errcode = '28000';
  end if;
  select d.id_dispositivo into v_id from core_schema.tbl_dispositivo d where d.cod_dispositivo = p_cod_dispositivo;
  if v_id is null or not core_schema.fn_es_miembro(v_id, 1) then
    raise exception 'DEVICE_NOT_FOUND' using errcode = 'P0404';
  end if;
  return query
    select count(*)::bigint, coalesce(sum(e.duracion_s), 0)::numeric
      from core_schema.tbl_evento_actuador e
     where e.id_dispositivo = v_id and e.id_tipo_evento = 2   -- PUMP_STOP
       and e.fecha_evento >= p_desde and e.fecha_evento <= p_hasta;
end;
$$;
