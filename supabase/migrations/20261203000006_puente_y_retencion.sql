-- =============================================================================
-- Jardín IoT · Modelo de datos v2 · 6/8 · Puente (service_role) y retención
-- El backend FastAPI sincroniza hacia aquí con conexiones SALIENTES HTTPS usando la clave
-- secreta (service_role) desde variables de entorno. Todas las funciones son idempotentes
-- (ON CONFLICT DO NOTHING sobre claves de deduplicación) y las de ingesta devuelven jsonb con
-- contadores {insertadas, duplicadas, rechazadas}: una fila inválida se RECHAZA sin abortar el lote.
-- Contrato de filas: docs/datos/diccionario-datos.md §7 (vocabulario del contrato de dispositivo).
-- Retención (ESTIMACIÓN, no garantía): ~8.640 filas/día/dispositivo × ~300 B ≈ 2,6 MB/día →
-- ≈ 78 MB en 30 días de telemetría. El plan gratuito incluye 500 MB: monitorizar el almacenamiento
-- real (Dashboard → Reports → Database) y ajustar los días de fn_depurar_datos.
-- =============================================================================

-- ------------------------------------------------------------------ registro de telemetría (interno)
-- Valida y persiste UNA fila: crudo (opcional) + telemetría normalizada, con deduplicación por
-- (dispositivo, sesión de arranque, secuencia). Lanza excepción si la fila es inválida (el llamador
-- la captura por fila). Los CHECK de tbl_telemetria rechazan valores fuera de rango.
create function core_schema.fn_registrar_telemetria(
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
    coalesce((p_fila ->> 'bomba')::boolean, false),
    coalesce((p_fila ->> 'iluminacion')::boolean, false),
    coalesce((p_fila ->> 'buzzer')::boolean, false),
    coalesce((p_fila ->> 'bloqueo_tiempo')::boolean, false),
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

-- Rol del solicitante de una orden (para reaplicar las protecciones en el puente).
create function core_schema.fn_cod_rol_de_usuario(p_id_usuario uuid, p_id_dispositivo bigint)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when exists (select 1 from core_schema.tbl_perfil p where p.id_perfil = p_id_usuario and p.id_rol = 1) then 'admin'
    else (select r.cod_rol
            from core_schema.tbl_membresia_dispositivo m
            join catalog_schema.tbl_rol r on r.id_rol = m.id_rol
           where m.id_perfil = p_id_usuario and m.id_dispositivo = p_id_dispositivo)
  end;
$$;

-- ------------------------------------------------------------------ dispositivo
create function api_schema.fn_puente_registrar_dispositivo(
  p_cod_dispositivo text, p_desc_nombre text, p_cod_tipo_adaptador text, p_es_simulado boolean
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id      bigint;
  v_sim     boolean;
  v_adaptador smallint := core_schema.fn_id_catalogo('tipo_adaptador', p_cod_tipo_adaptador);
begin
  if v_adaptador is null or p_cod_dispositivo is null or p_desc_nombre is null then
    raise exception 'VALIDATION_ERROR:dispositivo/adaptador' using errcode = 'P0422';
  end if;
  select d.id_dispositivo, d.es_simulado into v_id, v_sim
    from core_schema.tbl_dispositivo d where d.cod_dispositivo = p_cod_dispositivo;
  if found then
    if v_sim is distinct from coalesce(p_es_simulado, false) then
      raise exception 'VALIDATION_ERROR:es_simulado es inmutable' using errcode = 'P0422';
    end if;
    update core_schema.tbl_dispositivo
       set desc_nombre = p_desc_nombre, id_tipo_adaptador = v_adaptador
     where id_dispositivo = v_id;
  else
    insert into core_schema.tbl_dispositivo (cod_dispositivo, desc_nombre, id_tipo_adaptador, es_simulado)
    values (p_cod_dispositivo, p_desc_nombre, v_adaptador, coalesce(p_es_simulado, false))
    returning id_dispositivo into v_id;
  end if;
  return v_id;
end;
$$;

-- ------------------------------------------------------------------ ingesta de telemetría
create function api_schema.fn_puente_ingestar_telemetria(p_filas jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ord       bigint;
  v_prev_dup  integer;
  v_resultados jsonb := '[]'::jsonb;   -- un resultado por fila: {i, estado, error?}
  v_fila    jsonb;
  v_res     record;
  v_ins     integer := 0;
  v_dup     integer := 0;
  v_rech    integer := 0;
  v_errores text[] := '{}';
begin
  if p_filas is null or jsonb_typeof(p_filas) <> 'array' then
    raise exception 'VALIDATION_ERROR:p_filas debe ser un arreglo' using errcode = 'P0422';
  end if;
  for v_fila, v_ord in
    select e.value, e.ordinality from jsonb_array_elements(p_filas) with ordinality as e(value, ordinality)
  loop
    v_prev_dup := v_dup;
    begin
      select * into v_res from core_schema.fn_registrar_telemetria(v_fila);
      if v_res.p_resultado = 'insertada' then v_ins := v_ins + 1; else v_dup := v_dup + 1; end if;
      v_resultados := v_resultados || jsonb_build_object(
        'i', v_ord - 1, 'estado', case when v_dup > v_prev_dup then 'duplicada' else 'insertada' end);
    exception when others then
      v_rech := v_rech + 1;
      v_resultados := v_resultados || jsonb_build_object(
        'i', v_ord - 1, 'estado', 'rechazada', 'error', sqlstate || ':' || left(sqlerrm, 120));
      if cardinality(v_errores) < 5 then
        v_errores := array_append(v_errores, sqlstate || ':' || left(sqlerrm, 120));
      end if;
    end;
  end loop;
  return jsonb_build_object('insertadas', v_ins, 'duplicadas', v_dup, 'rechazadas', v_rech,
                            'errores', to_jsonb(v_errores), 'resultados', v_resultados);
end;
$$;

-- ------------------------------------------------------------------ ingesta de eventos
-- Enruta por categoría del catálogo: ACTUADOR → tbl_evento_actuador, ALERTA → tbl_alerta,
-- SISTEMA → tbl_evento_sistema (los de recuperación cierran las alertas equivalentes).
create function api_schema.fn_puente_ingestar_eventos(p_filas jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ord       bigint;
  v_prev_dup  integer;
  v_resultados jsonb := '[]'::jsonb;   -- un resultado por fila: {i, estado, error?}
  v_fila     jsonb;
  v_dev      core_schema.tbl_dispositivo;
  v_tipo     smallint;
  v_cat      smallint;
  v_sev_def  smallint;
  v_sev      smallint;
  v_dedup    text;
  v_fecha    timestamptz;
  v_recep    timestamptz;
  v_proc     timestamptz;
  v_adapt    smallint;
  v_cmd      uuid;
  v_detalle  jsonb;
  v_actuador smallint;
  v_activo   boolean;
  v_modo     smallint;
  v_dur      integer;
  v_n        integer;
  v_ins      integer := 0;
  v_dup      integer := 0;
  v_rech     integer := 0;
  v_errores  text[] := '{}';
begin
  if p_filas is null or jsonb_typeof(p_filas) <> 'array' then
    raise exception 'VALIDATION_ERROR:p_filas debe ser un arreglo' using errcode = 'P0422';
  end if;
  for v_fila, v_ord in
    select e.value, e.ordinality from jsonb_array_elements(p_filas) with ordinality as e(value, ordinality)
  loop
    v_prev_dup := v_dup;
    begin
      select * into v_dev from core_schema.tbl_dispositivo where cod_dispositivo = v_fila ->> 'device_id';
      if not found then
        raise exception 'DISPOSITIVO_NO_REGISTRADO' using errcode = 'P0404';
      end if;
      if (v_fila ->> 'simulated') is not null
         and (v_fila ->> 'simulated')::boolean is distinct from v_dev.es_simulado then
        raise exception 'SIMULACION_INCONSISTENTE' using errcode = 'P0422';
      end if;
      v_tipo := core_schema.fn_id_catalogo('tipo_evento', v_fila ->> 'type');
      if v_tipo is null then
        raise exception 'TIPO_EVENTO_DESCONOCIDO' using errcode = 'P0422';
      end if;
      select t.id_categoria_evento, t.id_severidad_defecto into v_cat, v_sev_def
        from catalog_schema.tbl_tipo_evento t where t.id_tipo_evento = v_tipo;
      if (v_fila ->> 'categoria') is not null and (
           select c.cod_categoria_evento from catalog_schema.tbl_categoria_evento c
            where c.id_categoria_evento = v_cat) <> (v_fila ->> 'categoria') then
        raise exception 'CATEGORIA_INCONSISTENTE' using errcode = 'P0422';
      end if;
      v_sev   := coalesce(core_schema.fn_id_catalogo('severidad', v_fila ->> 'severity'), v_sev_def);
      v_dedup := nullif(btrim(v_fila ->> 'cod_dedup'), '');
      v_fecha := (v_fila ->> 'occurred_at')::timestamptz;
      if v_dedup is null or v_fecha is null or nullif(v_fila ->> 'message', '') is null then
        raise exception 'EVENTO_INCOMPLETO' using errcode = 'P0422';
      end if;
      v_recep := coalesce((v_fila ->> 'received_at')::timestamptz, now());
      v_proc  := coalesce((v_fila ->> 'processed_at')::timestamptz, now());
      v_adapt := coalesce(core_schema.fn_id_catalogo('tipo_adaptador', v_fila ->> 'source'), v_dev.id_tipo_adaptador);
      v_detalle := case when jsonb_typeof(v_fila -> 'details') = 'object' then v_fila -> 'details' else '{}'::jsonb end;
      -- sólo se enlaza la orden si existe también en la nube (las órdenes locales no se sincronizan)
      select c.id_comando into v_cmd
        from core_schema.tbl_comando c
       where c.id_dispositivo = v_dev.id_dispositivo
         and c.id_comando::text = coalesce(v_fila ->> 'id_comando', v_detalle ->> 'command_id');

      if v_cat = 1 then
        v_actuador := coalesce(
          core_schema.fn_id_catalogo('tipo_actuador', coalesce(v_fila ->> 'actuador', v_detalle ->> 'actuador')),
          case when v_tipo in (1, 2) then 1 when v_tipo in (3, 4) then 2 end);
        if v_actuador is null then
          raise exception 'ACTUADOR_AUSENTE' using errcode = 'P0422';
        end if;
        v_activo := coalesce((v_fila ->> 'activo')::boolean,
                             case when v_tipo in (1, 3) then true when v_tipo in (2, 4) then false end);
        v_modo := core_schema.fn_id_catalogo('modo_operacion', upper(coalesce(v_fila ->> 'modo', v_detalle ->> 'modo')));
        v_dur  := (nullif(coalesce(v_fila ->> 'duracion_s', v_detalle ->> 'duration_s'), ''))::numeric::integer;
        insert into core_schema.tbl_evento_actuador (
          id_dispositivo, id_tipo_evento, id_tipo_adaptador, es_simulado, cod_dedup, desc_mensaje, detalle,
          id_tipo_actuador, es_activo, id_modo_operacion, duracion_s, es_duracion_estimada, id_comando,
          fecha_evento, fecha_recepcion, fecha_procesamiento)
        values (
          v_dev.id_dispositivo, v_tipo, v_adapt, v_dev.es_simulado, v_dedup, v_fila ->> 'message', v_detalle,
          v_actuador, v_activo, v_modo, v_dur,
          coalesce((v_fila ->> 'duracion_estimada')::boolean, (v_detalle ->> 'duracion_estimada')::boolean, false),
          v_cmd, v_fecha, v_recep, v_proc)
        on conflict (id_dispositivo, cod_dedup) do nothing;
        get diagnostics v_n = row_count;
      elsif v_cat = 2 then
        insert into core_schema.tbl_alerta (
          id_dispositivo, id_tipo_evento, id_severidad, id_tipo_adaptador, es_simulado, cod_dedup,
          desc_mensaje, detalle, id_comando, fecha_evento, fecha_recepcion, fecha_procesamiento)
        values (
          v_dev.id_dispositivo, v_tipo, v_sev, v_adapt, v_dev.es_simulado, v_dedup,
          v_fila ->> 'message', v_detalle, v_cmd, v_fecha, v_recep, v_proc)
        on conflict (id_dispositivo, cod_dedup) do nothing;
        get diagnostics v_n = row_count;
      else
        insert into core_schema.tbl_evento_sistema (
          id_dispositivo, id_tipo_evento, id_severidad, id_tipo_adaptador, es_simulado, cod_dedup,
          desc_mensaje, detalle, fecha_evento, fecha_recepcion, fecha_procesamiento)
        values (
          v_dev.id_dispositivo, v_tipo, v_sev, v_adapt, v_dev.es_simulado, v_dedup,
          v_fila ->> 'message', v_detalle, v_fecha, v_recep, v_proc)
        on conflict (id_dispositivo, cod_dedup) do nothing;
        get diagnostics v_n = row_count;
        if v_n = 1 and v_tipo in (13, 14, 15) then
          perform core_schema.fn_resolver_alertas(v_dev.id_dispositivo, v_tipo, v_fecha, v_detalle ->> 'sensor');
        end if;
      end if;
      if v_n = 1 then v_ins := v_ins + 1; else v_dup := v_dup + 1; end if;
      v_resultados := v_resultados || jsonb_build_object(
        'i', v_ord - 1, 'estado', case when v_dup > v_prev_dup then 'duplicada' else 'insertada' end);
    exception when others then
      v_rech := v_rech + 1;
      v_resultados := v_resultados || jsonb_build_object(
        'i', v_ord - 1, 'estado', 'rechazada', 'error', sqlstate || ':' || left(sqlerrm, 120));
      if cardinality(v_errores) < 5 then
        v_errores := array_append(v_errores, sqlstate || ':' || left(sqlerrm, 120));
      end if;
    end;
  end loop;
  return jsonb_build_object('insertadas', v_ins, 'duplicadas', v_dup, 'rechazadas', v_rech,
                            'errores', to_jsonb(v_errores), 'resultados', v_resultados);
end;
$$;

-- ------------------------------------------------------------------ errores de calidad
create function api_schema.fn_puente_ingestar_errores_calidad(p_filas jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ord       bigint;
  v_prev_dup  integer;
  v_resultados jsonb := '[]'::jsonb;   -- un resultado por fila: {i, estado, error?}
  v_fila    jsonb;
  v_dev     core_schema.tbl_dispositivo;
  v_tipo    smallint;
  v_dedup   text;
  v_sim     boolean;
  v_n       integer;
  v_ins     integer := 0;
  v_dup     integer := 0;
  v_rech    integer := 0;
  v_errores text[] := '{}';
begin
  if p_filas is null or jsonb_typeof(p_filas) <> 'array' then
    raise exception 'VALIDATION_ERROR:p_filas debe ser un arreglo' using errcode = 'P0422';
  end if;
  for v_fila, v_ord in
    select e.value, e.ordinality from jsonb_array_elements(p_filas) with ordinality as e(value, ordinality)
  loop
    v_prev_dup := v_dup;
    begin
      v_tipo  := core_schema.fn_id_catalogo('tipo_error_calidad', v_fila ->> 'tipo');
      v_dedup := nullif(btrim(v_fila ->> 'cod_dedup'), '');
      if v_tipo is null or v_dedup is null or nullif(v_fila ->> 'detalle', '') is null then
        raise exception 'ERROR_CALIDAD_INCOMPLETO' using errcode = 'P0422';
      end if;
      select * into v_dev from core_schema.tbl_dispositivo where cod_dispositivo = v_fila ->> 'device_id';
      v_sim := coalesce((v_fila ->> 'simulated')::boolean, false);
      if found and v_sim is distinct from v_dev.es_simulado then
        raise exception 'SIMULACION_INCONSISTENTE' using errcode = 'P0422';
      end if;
      insert into quality_schema.tbl_error_calidad (
        id_dispositivo, id_tipo_error_calidad, id_tipo_sensor, desc_detalle, valor_original,
        cod_dedup, es_simulado, fecha_deteccion)
      values (
        case when v_dev.id_dispositivo is not null and v_dev.cod_dispositivo = v_fila ->> 'device_id'
             then v_dev.id_dispositivo end,
        v_tipo, core_schema.fn_id_catalogo('tipo_sensor', v_fila ->> 'sensor'),
        v_fila ->> 'detalle', (v_fila ->> 'valor_original')::double precision,
        v_dedup, v_sim, coalesce((v_fila ->> 'detected_at')::timestamptz, now()))
      on conflict ((coalesce(id_dispositivo, 0)), cod_dedup) do nothing;
      get diagnostics v_n = row_count;
      if v_n = 1 then v_ins := v_ins + 1; else v_dup := v_dup + 1; end if;
      v_resultados := v_resultados || jsonb_build_object(
        'i', v_ord - 1, 'estado', case when v_dup > v_prev_dup then 'duplicada' else 'insertada' end);
    exception when others then
      v_rech := v_rech + 1;
      v_resultados := v_resultados || jsonb_build_object(
        'i', v_ord - 1, 'estado', 'rechazada', 'error', sqlstate || ':' || left(sqlerrm, 120));
      if cardinality(v_errores) < 5 then
        v_errores := array_append(v_errores, sqlstate || ':' || left(sqlerrm, 120));
      end if;
    end;
  end loop;
  return jsonb_build_object('insertadas', v_ins, 'duplicadas', v_dup, 'rechazadas', v_rech,
                            'errores', to_jsonb(v_errores), 'resultados', v_resultados);
end;
$$;

-- ------------------------------------------------------------------ estado actual (instantánea)
-- La conexión se actualiza siempre. La instantánea de mediciones SÓLO avanza si
-- (num_orden_sesion, num_secuencia) es estrictamente mayor que el almacenado: un mensaje
-- fuera de orden NO reemplaza el estado más reciente (comparación atómica en el UPDATE).
create function api_schema.fn_puente_actualizar_estado_actual(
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
             es_bomba_activa      = coalesce((p_telemetria ->> 'bomba')::boolean, false),
             es_iluminacion_activa = coalesce((p_telemetria ->> 'iluminacion')::boolean, false),
             es_buzzer_activo     = coalesce((p_telemetria ->> 'buzzer')::boolean, false),
             es_bloqueo_tiempo    = coalesce((p_telemetria ->> 'bloqueo_tiempo')::boolean, false),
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

-- ------------------------------------------------------------------ comandos
-- Reclamo atómico: FOR UPDATE SKIP LOCKED impide que dos puentes tomen la misma orden. Nunca se
-- entrega una orden caducada. Devuelve el vocabulario del contrato de órdenes.
create function api_schema.fn_puente_reclamar_comandos(p_cods_dispositivo text[], p_limite integer default 10)
returns setof jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  with elegidos as (
    select c.id_comando
      from core_schema.tbl_comando c
      join core_schema.tbl_dispositivo d on d.id_dispositivo = c.id_dispositivo
     where d.cod_dispositivo = any (p_cods_dispositivo)
       and c.id_estado_comando = 1            -- PENDIENTE
       and c.id_origen_comando = 2            -- cloud
       and c.fecha_expiracion > now()
     order by c.fecha_creacion
     limit least(greatest(coalesce(p_limite, 10), 1), 50)
       for update of c skip locked
  ), reclamados as (
    update core_schema.tbl_comando c
       set id_estado_comando = 2, fecha_reclamo = now()   -- ENVIADO
      from elegidos
     where c.id_comando = elegidos.id_comando
    returning c.*
  )
  select jsonb_build_object(
           'id', u.id_comando,
           'device_id', d.cod_dispositivo,
           'comando', tc.cod_tipo_comando,
           'estado', case when u.es_activar is true then 'ON'
                          when u.es_activar is false then 'OFF'
                          else mo.cod_modo_operacion end,
           'duracion_s', u.duracion_s,
           'expires_at', u.fecha_expiracion,
           'requested_by', u.desc_solicitante,
           'role', core_schema.fn_cod_rol_de_usuario(u.id_usuario, u.id_dispositivo))
    from reclamados u
    join core_schema.tbl_dispositivo d on d.id_dispositivo = u.id_dispositivo
    join catalog_schema.tbl_tipo_comando tc on tc.id_tipo_comando = u.id_tipo_comando
    left join catalog_schema.tbl_modo_operacion mo on mo.id_modo_operacion = u.id_modo_operacion;
end;
$$;

create function api_schema.fn_puente_expirar_comandos()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  update core_schema.tbl_comando
     set id_estado_comando = 5,   -- EXPIRADO
         id_motivo_comando = case id_estado_comando when 2 then 17 else 10 end,  -- SIN_CONFIRMACION / COMANDO_EXPIRADO
         fecha_resolucion = now()
   where id_estado_comando in (1, 2) and fecha_expiracion <= now();
  get diagnostics v_n = row_count;
  return jsonb_build_object('expiradas', v_n);
end;
$$;

-- Resultado de órdenes: fila {id, state, reason?, bomba?, iluminacion?, acked_at?}.
-- Máquina de estados: sólo avanza desde no terminales (excepción EXPIRADO→CONFIRMADO: el
-- dispositivo es la fuente de verdad). Se registra la confirmación ANTES de pasar a un estado
-- terminal (CONFIRMADO exige confirmación del dispositivo; lo verifica trg_comando_transicion).
create function api_schema.fn_puente_reportar_comandos(p_filas jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ord       bigint;
  v_prev_dup  integer;
  v_resultados jsonb := '[]'::jsonb;   -- un resultado por fila: {i, estado, error?}
  v_fila    jsonb;
  v_id      uuid;
  v_cmd     core_schema.tbl_comando;
  v_estado  smallint;
  v_motivo  smallint;
  v_acked   timestamptz;
  v_n       integer;
  v_ins     integer := 0;
  v_dup     integer := 0;
  v_rech    integer := 0;
  v_act     integer := 0;
  v_errores text[] := '{}';
begin
  if p_filas is null or jsonb_typeof(p_filas) <> 'array' then
    raise exception 'VALIDATION_ERROR:p_filas debe ser un arreglo' using errcode = 'P0422';
  end if;
  for v_fila, v_ord in
    select e.value, e.ordinality from jsonb_array_elements(p_filas) with ordinality as e(value, ordinality)
  loop
    v_prev_dup := v_dup;
    begin
      v_id := (v_fila ->> 'id')::uuid;
      v_estado := core_schema.fn_id_catalogo('estado_comando', v_fila ->> 'state');
      if v_estado is null or v_estado = 1 then
        raise exception 'ESTADO_INVALIDO' using errcode = 'P0422';
      end if;
      select * into v_cmd from core_schema.tbl_comando where id_comando = v_id for update;
      if not found then
        raise exception 'COMANDO_NO_ENCONTRADO' using errcode = 'P0404';
      end if;
      v_motivo := core_schema.fn_id_catalogo('motivo_comando', v_fila ->> 'reason');
      v_acked  := coalesce((v_fila ->> 'acked_at')::timestamptz, (v_fila ->> 'resolved_at')::timestamptz, now());

      if v_estado = 2 then   -- ENVIADO
        if v_cmd.id_estado_comando = 1 then
          update core_schema.tbl_comando
             set id_estado_comando = 2, fecha_envio = coalesce(fecha_envio, now())
           where id_comando = v_id;
          v_act := v_act + 1;
        else
          v_dup := v_dup + 1;
        end if;
      elsif v_cmd.id_estado_comando in (1, 2) or (v_cmd.id_estado_comando = 5 and v_estado = 3) then
        insert into core_schema.tbl_confirmacion_comando (
          id_comando, id_estado_comando, id_motivo_comando, desc_motivo_dispositivo,
          es_bomba_activa, es_iluminacion_activa, fecha_confirmacion)
        values (
          v_id, v_estado, v_motivo, nullif(v_fila ->> 'reason', ''),
          (v_fila ->> 'bomba')::boolean, (v_fila ->> 'iluminacion')::boolean, v_acked)
        on conflict (id_comando, id_estado_comando, fecha_confirmacion) do nothing;
        get diagnostics v_n = row_count;
        update core_schema.tbl_comando
           set id_estado_comando = v_estado,
               id_motivo_comando = coalesce(v_motivo, id_motivo_comando),
               fecha_envio       = coalesce(fecha_envio, case when v_estado in (3, 4) then v_acked end),
               fecha_resolucion  = v_acked
         where id_comando = v_id;
        v_ins := v_ins + v_n;
        if v_n = 0 then v_dup := v_dup + 1; end if;
      else
        v_dup := v_dup + 1;   -- ya resuelta: reporte repetido
      end if;
      v_resultados := v_resultados || jsonb_build_object(
        'i', v_ord - 1, 'estado', case when v_dup > v_prev_dup then 'duplicada' else 'insertada' end);
    exception when others then
      v_rech := v_rech + 1;
      v_resultados := v_resultados || jsonb_build_object(
        'i', v_ord - 1, 'estado', 'rechazada', 'error', sqlstate || ':' || left(sqlerrm, 120));
      if cardinality(v_errores) < 5 then
        v_errores := array_append(v_errores, sqlstate || ':' || left(sqlerrm, 120));
      end if;
    end;
  end loop;
  return jsonb_build_object('insertadas', v_ins, 'duplicadas', v_dup, 'rechazadas', v_rech,
                            'actualizadas', v_act, 'errores', to_jsonb(v_errores), 'resultados', v_resultados);
end;
$$;

-- ------------------------------------------------------------------ configuración
-- Sincroniza la configuración del backend local con la nube: última escritura gana (por fecha de
-- la versión deseada) cuando los valores difieren. Los números de versión son propios de cada
-- almacén (local y nube), no se comparan entre sí.
create function api_schema.fn_puente_sincronizar_configuracion(
  p_cod_dispositivo       text,
  p_valores_deseados      jsonb,
  p_fecha_deseada         timestamptz,
  p_desc_actor            text,
  p_valores_aplicados     jsonb,
  p_cod_estado_aplicado   text,
  p_fecha_aplicacion      timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_dev      core_schema.tbl_dispositivo;
  v_cd       core_schema.tbl_configuracion_dispositivo;
  v_actual   jsonb;
  v_fecha_v  timestamptz;
  v_actor_v  text;
  v_apl      integer;
  v_estado   smallint;
  v_reciente boolean := false;
  v_actor    text := coalesce(nullif(p_desc_actor, ''), 'puente');
begin
  select * into v_dev from core_schema.tbl_dispositivo where cod_dispositivo = p_cod_dispositivo;
  if not found then
    raise exception 'DEVICE_NOT_FOUND' using errcode = 'P0404';
  end if;
  if p_valores_deseados is null or jsonb_typeof(p_valores_deseados) <> 'object' then
    raise exception 'VALIDATION_ERROR:valores deseados' using errcode = 'P0422';
  end if;
  perform core_schema.fn_asegurar_configuracion(
    v_dev.id_dispositivo, p_valores_deseados, v_actor, 1::smallint, coalesce(p_fecha_deseada, now()));
  select * into v_cd from core_schema.tbl_configuracion_dispositivo
   where id_dispositivo = v_dev.id_dispositivo for update;

  v_actual := core_schema.fn_valores_version(v_dev.id_dispositivo, v_cd.num_version_deseada);
  select v.fecha_creacion into v_fecha_v from core_schema.tbl_configuracion_version v
   where v.id_dispositivo = v_dev.id_dispositivo and v.num_version = v_cd.num_version_deseada;

  if p_valores_deseados is distinct from v_actual then
    if p_fecha_deseada is not null and p_fecha_deseada > v_fecha_v then
      perform core_schema.fn_crear_version_configuracion(
        v_dev.id_dispositivo, p_valores_deseados, v_actor, 1::smallint, p_fecha_deseada);
    else
      v_reciente := true;   -- la nube es más reciente: el puente debe aplicarla localmente
    end if;
  end if;

  select * into v_cd from core_schema.tbl_configuracion_dispositivo where id_dispositivo = v_dev.id_dispositivo;
  v_actual := core_schema.fn_valores_version(v_dev.id_dispositivo, v_cd.num_version_deseada);

  if p_valores_aplicados is not null then
    select v.num_version into v_apl
      from core_schema.tbl_configuracion_version v
     where v.id_dispositivo = v_dev.id_dispositivo
       and core_schema.fn_valores_version(v.id_dispositivo, v.num_version) = p_valores_aplicados
     order by v.num_version desc limit 1;
  end if;

  v_estado := case
    when v_reciente then 2
    when p_cod_estado_aplicado = 'RECHAZADA' then 3
    when p_valores_aplicados is not null then
      case when v_apl = v_cd.num_version_deseada and p_cod_estado_aplicado = 'CONFIRMADA' then 1 else 2 end
    else v_cd.id_estado_configuracion
  end;

  update core_schema.tbl_configuracion_dispositivo
     set num_version_aplicada = coalesce(v_apl, num_version_aplicada),
         fecha_aplicacion     = coalesce(p_fecha_aplicacion, fecha_aplicacion),
         id_estado_configuracion = v_estado,
         desc_motivo_rechazo  = case when v_estado = 3 then 'rechazada por el dispositivo' end
   where id_dispositivo = v_dev.id_dispositivo;

  select v.fecha_creacion, v.desc_actor into v_fecha_v, v_actor_v
    from core_schema.tbl_configuracion_version v
   where v.id_dispositivo = v_dev.id_dispositivo and v.num_version = v_cd.num_version_deseada;

  return jsonb_build_object(
    'desired', v_actual, 'version', v_cd.num_version_deseada,
    'updated_at', v_fecha_v, 'updated_by', v_actor_v, 'newer_than_local', v_reciente);
end;
$$;

-- ------------------------------------------------------------------ retención
-- Programación OPCIONAL con pg_cron (habilítelo en Dashboard → Database → Extensions):
--   select cron.schedule('depurar-datos', '17 3 * * *', $$select api_schema.fn_depurar_datos(30, 3, 60)$$);
-- Alternativa sin pg_cron: invocar la RPC desde el puente con la clave secreta.
create function api_schema.fn_depurar_datos(
  p_dias_telemetria integer default 30,
  p_dias_crudo      integer default 3,
  p_dias_eventos    integer default 60
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tel integer; v_crudo integer; v_act integer; v_ale integer; v_sis integer; v_cal integer;
begin
  if p_dias_telemetria is null or p_dias_telemetria < 1 or p_dias_crudo is null or p_dias_crudo < 1
     or p_dias_eventos is null or p_dias_eventos < 1 then
    raise exception 'VALIDATION_ERROR:los dias deben ser >= 1' using errcode = 'P0422';
  end if;
  delete from raw_schema.tbl_mensaje_crudo
   where fecha_recepcion < now() - make_interval(days => p_dias_crudo);
  get diagnostics v_crudo = row_count;
  delete from core_schema.tbl_telemetria
   where fecha_referencia < now() - make_interval(days => p_dias_telemetria);
  get diagnostics v_tel = row_count;
  delete from core_schema.tbl_evento_actuador
   where fecha_evento < now() - make_interval(days => p_dias_eventos);
  get diagnostics v_act = row_count;
  delete from core_schema.tbl_alerta
   where fecha_evento < now() - make_interval(days => p_dias_eventos);
  get diagnostics v_ale = row_count;
  delete from core_schema.tbl_evento_sistema
   where fecha_evento < now() - make_interval(days => p_dias_eventos);
  get diagnostics v_sis = row_count;
  delete from quality_schema.tbl_error_calidad
   where fecha_deteccion < now() - make_interval(days => p_dias_eventos);
  get diagnostics v_cal = row_count;
  return jsonb_build_object('mensajes_crudos', v_crudo, 'telemetria', v_tel, 'eventos_actuador', v_act,
                            'alertas', v_ale, 'eventos_sistema', v_sis, 'errores_calidad', v_cal);
end;
$$;
