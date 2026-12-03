-- Una muestra canónica exige estados explícitos. Las lecturas de sensores pueden ser nulas.
create function core_schema.fn_validar_salidas_reportadas(p_fila jsonb)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if jsonb_typeof(p_fila -> 'bomba') is distinct from 'boolean'
     or jsonb_typeof(p_fila -> 'iluminacion') is distinct from 'boolean'
     or jsonb_typeof(p_fila -> 'buzzer') is distinct from 'boolean'
     or jsonb_typeof(p_fila -> 'bloqueo_tiempo') is distinct from 'boolean' then
    raise exception 'SALIDAS_NO_REPORTADAS' using errcode = 'P0422';
  end if;
end;
$$;

revoke all on function core_schema.fn_validar_salidas_reportadas(jsonb)
  from public, anon, authenticated, service_role;

create or replace function core_schema.fn_registrar_telemetria(
  p_fila jsonb, out p_id_telemetria bigint, out p_resultado text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_dev       core_schema.tbl_dispositivo;
  v_sesion    text := nullif(btrim(p_fila ->> 'sesion_arranque'), '');
  v_sec       bigint;
  v_id_sesion bigint;
  v_recepcion timestamptz;
  v_medicion  timestamptz;
  v_origen    smallint;   -- origen de la fecha de medición (catálogo tbl_origen_fecha_medicion)
  v_adaptador smallint;
  v_id_crudo  bigint;
begin
  perform core_schema.fn_validar_salidas_reportadas(p_fila);
  select * into v_dev from core_schema.tbl_dispositivo where cod_dispositivo = p_fila ->> 'device_id';
  if not found then
    raise exception 'DISPOSITIVO_NO_REGISTRADO' using errcode = 'P0404';
  end if;
  if v_sesion is null or (p_fila ->> 'secuencia') is null then
    raise exception 'SESION_O_SECUENCIA_AUSENTE' using errcode = 'P0422';
  end if;
  v_sec := (p_fila ->> 'secuencia')::bigint;
  -- fecha_medicion sólo existe si el dispositivo informó una hora UTC fiable (origen 1); si no, NULL
  -- y la recepción queda como fecha_referencia. La recepción NUNCA se guarda como medición.
  v_medicion := nullif(p_fila ->> 'recorded_at', '')::timestamptz;
  v_origen := coalesce(core_schema.fn_id_catalogo('origen_fecha_medicion', p_fila ->> 'timestamp_source'),
                       case when v_medicion is null then 2 else 1 end);
  if v_sec < 0 or (v_medicion is not null) <> (v_origen = 1) then
    raise exception 'SECUENCIA_O_FECHA_INVALIDA' using errcode = 'P0422';
  end if;
  -- real y simulado nunca se mezclan: la marca del mensaje debe coincidir con la del dispositivo
  if (p_fila ->> 'simulated') is not null
     and (p_fila ->> 'simulated')::boolean is distinct from v_dev.es_simulado then
    raise exception 'SIMULACION_INCONSISTENTE' using errcode = 'P0422';
  end if;
  v_recepcion := coalesce((p_fila ->> 'received_at')::timestamptz, now());
  v_adaptador := coalesce(core_schema.fn_id_catalogo('tipo_adaptador', p_fila ->> 'source'), v_dev.id_tipo_adaptador);

  v_id_sesion := core_schema.fn_obtener_sesion_arranque(
    v_dev.id_dispositivo, v_sesion, coalesce((p_fila ->> 'sesion_sintetica')::boolean, false), v_recepcion);

  select t.id_telemetria into p_id_telemetria
    from core_schema.tbl_telemetria t
   where t.id_dispositivo = v_dev.id_dispositivo
     and t.id_sesion_arranque = v_id_sesion and t.num_secuencia = v_sec;
  if found then
    p_resultado := 'duplicada';
    return;
  end if;

  if jsonb_typeof(p_fila -> 'payload_crudo') = 'object' then
    insert into raw_schema.tbl_mensaje_crudo (
      id_dispositivo, cod_dispositivo_declarado, id_tipo_mensaje, id_tipo_adaptador, id_estado_mensaje,
      es_simulado, cod_sesion_arranque, num_secuencia, payload, fecha_recepcion, fecha_procesamiento)
    values (
      v_dev.id_dispositivo, v_dev.cod_dispositivo, 1, v_adaptador, 1,
      v_dev.es_simulado, v_sesion, v_sec, p_fila -> 'payload_crudo', v_recepcion, now())
    returning id_mensaje_crudo into v_id_crudo;
  end if;

  insert into core_schema.tbl_telemetria (
    id_dispositivo, id_sesion_arranque, num_secuencia, id_mensaje_crudo, id_tipo_adaptador, es_simulado,
    fecha_medicion, fecha_recepcion, fecha_procesamiento, fecha_referencia, id_origen_fecha_medicion,
    humedad_suelo, adc_suelo, adc_suelo_crudo, distancia_tanque_cm,
    iluminacion_pct, adc_luz, adc_luz_crudo, temperatura_ambiente, humedad_ambiente,
    es_bomba_activa, es_iluminacion_activa, es_buzzer_activo, es_bloqueo_tiempo, es_emergencia,
    id_indicador_tanque, id_modo_bomba, id_modo_iluminacion, num_version_configuracion,
    id_calidad_suelo, id_calidad_distancia, id_calidad_luz, id_calidad_temperatura, id_calidad_humedad_aire,
    num_version_esquema)
  values (
    v_dev.id_dispositivo, v_id_sesion, v_sec, v_id_crudo, v_adaptador, v_dev.es_simulado,
    v_medicion, v_recepcion, coalesce((p_fila ->> 'processed_at')::timestamptz, now()),
    coalesce(v_medicion, v_recepcion), v_origen,
    (p_fila ->> 'humedad_suelo')::double precision,
    (p_fila ->> 'adc_suelo')::integer,
    (p_fila ->> 'adc_suelo_crudo')::integer,
    (p_fila ->> 'distancia_tanque_cm')::double precision,
    (p_fila ->> 'iluminacion_pct')::double precision,
    (p_fila ->> 'adc_luz')::integer,
    (p_fila ->> 'adc_luz_crudo')::integer,
    (p_fila ->> 'temperatura_ambiente')::double precision,
    (p_fila ->> 'humedad_ambiente')::double precision,
    (p_fila ->> 'bomba')::boolean,
    (p_fila ->> 'iluminacion')::boolean,
    (p_fila ->> 'buzzer')::boolean,
    (p_fila ->> 'bloqueo_tiempo')::boolean,
    (p_fila ->> 'emergencia')::boolean,
    core_schema.fn_id_catalogo('indicador_tanque', p_fila ->> 'indicador'),
    core_schema.fn_id_catalogo('modo_operacion', p_fila ->> 'modo_bomba'),
    core_schema.fn_id_catalogo('modo_operacion', p_fila ->> 'modo_iluminacion'),
    (p_fila ->> 'config_version')::integer,
    coalesce(core_schema.fn_id_catalogo('calidad_lectura', p_fila -> 'calidad' ->> 'suelo'), 3),
    coalesce(core_schema.fn_id_catalogo('calidad_lectura', p_fila -> 'calidad' ->> 'distancia'), 3),
    coalesce(core_schema.fn_id_catalogo('calidad_lectura', p_fila -> 'calidad' ->> 'luz'), 3),
    coalesce(core_schema.fn_id_catalogo('calidad_lectura', p_fila -> 'calidad' ->> 'temperatura'), 3),
    coalesce(core_schema.fn_id_catalogo('calidad_lectura', p_fila -> 'calidad' ->> 'humedad_aire'), 3),
    coalesce((p_fila ->> 'schema_version')::integer, 1))
  on conflict (id_dispositivo, id_sesion_arranque, num_secuencia) do nothing
  returning id_telemetria into p_id_telemetria;

  if p_id_telemetria is null then   -- carrera con otro lote: ya existía
    select t.id_telemetria into p_id_telemetria
      from core_schema.tbl_telemetria t
     where t.id_dispositivo = v_dev.id_dispositivo
       and t.id_sesion_arranque = v_id_sesion and t.num_secuencia = v_sec;
    p_resultado := 'duplicada';
  else
    p_resultado := 'insertada';
  end if;
end;
$$;

create or replace function api_schema.fn_puente_actualizar_estado_actual(
  p_cod_dispositivo        text,
  p_telemetria             jsonb,
  p_cod_estado_conexion    text,
  p_fecha_ultimo_mensaje   timestamptz,
  p_desc_motivo_conexion   text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_dev       core_schema.tbl_dispositivo;
  v_conn      smallint;
  v_sesion    text;
  v_sec       bigint;
  v_id_sesion bigint;
  v_orden     integer;
  v_n         integer;
  v_avanzo    boolean := false;
  v_rechazada boolean := false;
  v_error     text;
begin
  select * into v_dev from core_schema.tbl_dispositivo where cod_dispositivo = p_cod_dispositivo;
  if not found then
    raise exception 'DEVICE_NOT_FOUND' using errcode = 'P0404';
  end if;
  v_conn := coalesce(core_schema.fn_id_catalogo('estado_conexion', p_cod_estado_conexion), 3);

  insert into core_schema.tbl_estado_actual as ea
    (id_dispositivo, id_estado_conexion, desc_motivo_conexion, fecha_ultimo_mensaje, fecha_actualizacion)
  values (v_dev.id_dispositivo, v_conn, p_desc_motivo_conexion, p_fecha_ultimo_mensaje, now())
  on conflict (id_dispositivo) do update
    set id_estado_conexion   = excluded.id_estado_conexion,
        desc_motivo_conexion = excluded.desc_motivo_conexion,
        fecha_ultimo_mensaje = greatest(ea.fecha_ultimo_mensaje, excluded.fecha_ultimo_mensaje),
        fecha_actualizacion  = now();

  if p_telemetria is not null and jsonb_typeof(p_telemetria) = 'object' then
    begin
      perform core_schema.fn_validar_salidas_reportadas(p_telemetria);
      v_sesion := nullif(btrim(p_telemetria ->> 'sesion_arranque'), '');
      if v_sesion is null or (p_telemetria ->> 'secuencia') is null then
        raise exception 'SESION_O_SECUENCIA_AUSENTE' using errcode = 'P0422';
      end if;
      v_sec := (p_telemetria ->> 'secuencia')::bigint;
      if (p_telemetria ->> 'simulated') is not null
         and (p_telemetria ->> 'simulated')::boolean is distinct from v_dev.es_simulado then
        raise exception 'SIMULACION_INCONSISTENTE' using errcode = 'P0422';
      end if;
      v_id_sesion := core_schema.fn_obtener_sesion_arranque(
        v_dev.id_dispositivo, v_sesion, coalesce((p_telemetria ->> 'sesion_sintetica')::boolean, false),
        coalesce((p_telemetria ->> 'received_at')::timestamptz, now()));
      select s.num_orden into v_orden from core_schema.tbl_sesion_arranque s where s.id_sesion_arranque = v_id_sesion;

      update core_schema.tbl_estado_actual ea
         set id_sesion_arranque = v_id_sesion,
             num_orden_sesion   = v_orden,
             num_secuencia      = v_sec,
             fecha_medicion     = nullif(p_telemetria ->> 'recorded_at', '')::timestamptz,
             fecha_recepcion    = coalesce((p_telemetria ->> 'received_at')::timestamptz, now()),
             fecha_procesamiento = coalesce((p_telemetria ->> 'processed_at')::timestamptz, now()),
             fecha_referencia   = coalesce(nullif(p_telemetria ->> 'recorded_at', '')::timestamptz,
                                           (p_telemetria ->> 'received_at')::timestamptz, now()),
             id_origen_fecha_medicion = coalesce(
               core_schema.fn_id_catalogo('origen_fecha_medicion', p_telemetria ->> 'timestamp_source'),
               case when nullif(p_telemetria ->> 'recorded_at', '') is null then 2 else 1 end),
             humedad_suelo        = (p_telemetria ->> 'humedad_suelo')::double precision,
             adc_suelo            = (p_telemetria ->> 'adc_suelo')::integer,
             adc_suelo_crudo      = (p_telemetria ->> 'adc_suelo_crudo')::integer,
             distancia_tanque_cm  = (p_telemetria ->> 'distancia_tanque_cm')::double precision,
             iluminacion_pct      = (p_telemetria ->> 'iluminacion_pct')::double precision,
             adc_luz              = (p_telemetria ->> 'adc_luz')::integer,
             adc_luz_crudo        = (p_telemetria ->> 'adc_luz_crudo')::integer,
             temperatura_ambiente = (p_telemetria ->> 'temperatura_ambiente')::double precision,
             humedad_ambiente     = (p_telemetria ->> 'humedad_ambiente')::double precision,
             es_bomba_activa      = (p_telemetria ->> 'bomba')::boolean,
             es_iluminacion_activa = (p_telemetria ->> 'iluminacion')::boolean,
             es_buzzer_activo     = (p_telemetria ->> 'buzzer')::boolean,
             es_bloqueo_tiempo    = (p_telemetria ->> 'bloqueo_tiempo')::boolean,
             es_emergencia        = (p_telemetria ->> 'emergencia')::boolean,
             id_indicador_tanque  = core_schema.fn_id_catalogo('indicador_tanque', p_telemetria ->> 'indicador'),
             id_modo_bomba        = core_schema.fn_id_catalogo('modo_operacion', p_telemetria ->> 'modo_bomba'),
             id_modo_iluminacion  = core_schema.fn_id_catalogo('modo_operacion', p_telemetria ->> 'modo_iluminacion'),
             num_version_configuracion = (p_telemetria ->> 'config_version')::integer,
             id_calidad_suelo        = coalesce(core_schema.fn_id_catalogo('calidad_lectura', p_telemetria -> 'calidad' ->> 'suelo'), 3),
             id_calidad_distancia    = coalesce(core_schema.fn_id_catalogo('calidad_lectura', p_telemetria -> 'calidad' ->> 'distancia'), 3),
             id_calidad_luz          = coalesce(core_schema.fn_id_catalogo('calidad_lectura', p_telemetria -> 'calidad' ->> 'luz'), 3),
             id_calidad_temperatura  = coalesce(core_schema.fn_id_catalogo('calidad_lectura', p_telemetria -> 'calidad' ->> 'temperatura'), 3),
             id_calidad_humedad_aire = coalesce(core_schema.fn_id_catalogo('calidad_lectura', p_telemetria -> 'calidad' ->> 'humedad_aire'), 3)
       where ea.id_dispositivo = v_dev.id_dispositivo
         and (ea.num_orden_sesion is null
              or (ea.num_orden_sesion, ea.num_secuencia) < (v_orden, v_sec));
      get diagnostics v_n = row_count;
      v_avanzo := v_n > 0;
    exception when others then
      v_rechazada := true;
      v_error := sqlstate || ':' || left(sqlerrm, 120);
    end;
  end if;

  return jsonb_build_object(
    'avanzo', v_avanzo,
    'fuera_de_orden', (p_telemetria is not null and not v_avanzo and not v_rechazada),
    'rechazada', v_rechazada,
    'error', v_error);
end;
$$;
