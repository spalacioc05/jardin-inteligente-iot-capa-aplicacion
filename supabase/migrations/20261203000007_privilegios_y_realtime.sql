-- =============================================================================
-- Jardín IoT · Modelo de datos v2 · 7/8 · Privilegios (mínimo privilegio) y Realtime
-- Se ejecuta la ÚLTIMA: primero se revoca todo en los seis esquemas propios (PostgreSQL concede
-- EXECUTE a PUBLIC por defecto en funciones nuevas) y luego se concede de forma explícita.
--   anon            → sin acceso a ningún esquema propio.
--   authenticated   → SELECT (filtrado por RLS) sobre las vistas de api_schema/semantic_schema y las
--                     tablas que esas vistas leen; EXECUTE sobre las funciones fn_* de usuario.
--                     (core_schema/semantic_schema NO se exponen por PostgREST: sólo api_schema.)
--   service_role    → EXECUTE sobre fn_puente_* y fn_depurar_datos (el backend/puente).
--   raw_schema      → sin ningún GRANT: sólo propietario/service_role vía funciones SECURITY DEFINER.
-- =============================================================================

do $$
declare
  v_esquema text;
begin
  foreach v_esquema in array array['raw_schema', 'catalog_schema', 'core_schema',
                                   'quality_schema', 'semantic_schema', 'api_schema'] loop
    execute format('revoke all on all tables    in schema %I from public, anon, authenticated, service_role', v_esquema);
    execute format('revoke all on all functions in schema %I from public, anon, authenticated, service_role', v_esquema);
    execute format('revoke all on all sequences in schema %I from public, anon, authenticated, service_role', v_esquema);
    execute format('revoke all on schema %I from public, anon, authenticated, service_role', v_esquema);
  end loop;
end $$;

-- ------------------------------------------------------------------ uso de esquemas
-- (quality_schema se concede porque view_error_calidad_detalle es security_invoker; raw_schema nunca)
grant usage on schema api_schema, semantic_schema, core_schema, catalog_schema, quality_schema to authenticated;
grant usage on schema api_schema to service_role;

-- ------------------------------------------------------------------ lectura (RLS aplica siempre)
do $$
declare
  v_tabla record;
begin
  for v_tabla in select tablename from pg_tables where schemaname = 'catalog_schema' loop
    execute format('grant select on catalog_schema.%I to authenticated', v_tabla.tablename);
  end loop;
end $$;

grant select on
  core_schema.tbl_dispositivo, core_schema.tbl_sesion_arranque, core_schema.tbl_telemetria,
  core_schema.tbl_estado_actual, core_schema.tbl_configuracion_version, core_schema.tbl_configuracion_dispositivo,
  core_schema.tbl_comando, core_schema.tbl_confirmacion_comando, core_schema.tbl_evento_actuador,
  core_schema.tbl_alerta, core_schema.tbl_evento_sistema, core_schema.tbl_perfil,
  core_schema.tbl_membresia_dispositivo, core_schema.tbl_auditoria,
  quality_schema.tbl_error_calidad
  to authenticated;

-- Escritura directa (limitada por RLS): sólo membresías (administradores) y el nombre propio.
grant insert, update, delete on core_schema.tbl_membresia_dispositivo to authenticated;
grant update (desc_nombre) on core_schema.tbl_perfil to authenticated;   -- jamás id_rol

grant select on
  semantic_schema.view_telemetria_detalle, semantic_schema.view_estado_dispositivo,
  semantic_schema.view_evento_unificado, semantic_schema.view_alerta_activa,
  semantic_schema.view_comando_detalle, semantic_schema.view_configuracion_detalle,
  semantic_schema.view_error_calidad_detalle, quality_schema.view_calidad_resumen,
  api_schema.view_api_dispositivo, api_schema.view_api_telemetria, api_schema.view_api_estado_actual,
  api_schema.view_api_evento, api_schema.view_api_alerta_activa, api_schema.view_api_comando,
  api_schema.view_api_configuracion, api_schema.view_api_error_calidad
  to authenticated;

-- ------------------------------------------------------------------ funciones
-- Las políticas RLS y las vistas security_invoker invocan estas funciones con los derechos del usuario.
grant execute on function
  core_schema.fn_es_admin_global(),
  core_schema.fn_nivel_rol_efectivo(bigint),
  core_schema.fn_cod_rol_efectivo(bigint),
  core_schema.fn_es_miembro(bigint, integer),
  core_schema.fn_dispositivos_accesibles(integer)
  to authenticated;

grant execute on function
  api_schema.fn_mis_dispositivos(),
  api_schema.fn_solicitar_comando(text, text, text, integer, uuid, integer),
  api_schema.fn_actualizar_configuracion_deseada(text, jsonb, integer),
  api_schema.fn_restaurar_configuracion(text),
  api_schema.fn_agregar_telemetria(text, text, timestamptz, timestamptz, integer),
  api_schema.fn_uso_bomba(text, timestamptz, timestamptz)
  to authenticated;

grant execute on function
  api_schema.fn_puente_registrar_dispositivo(text, text, text, boolean),
  api_schema.fn_puente_ingestar_telemetria(jsonb),
  api_schema.fn_puente_ingestar_eventos(jsonb),
  api_schema.fn_puente_ingestar_errores_calidad(jsonb),
  api_schema.fn_puente_actualizar_estado_actual(text, jsonb, text, timestamptz, text),
  api_schema.fn_puente_reclamar_comandos(text[], integer),
  api_schema.fn_puente_expirar_comandos(),
  api_schema.fn_puente_reportar_comandos(jsonb),
  api_schema.fn_puente_sincronizar_configuracion(text, jsonb, timestamptz, text, jsonb, text, timestamptz),
  api_schema.fn_depurar_datos(integer, integer, integer)
  to service_role;

-- ------------------------------------------------------------------ Realtime
-- Sólo tablas de baja cardinalidad y SÓLO como señal de invalidación: la telemetría masiva NO se
-- publica; el frontend relee mediante las vistas de api_schema (RLS aplica en ambas rutas).
do $$
declare
  v_tabla text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach v_tabla in array array['tbl_estado_actual', 'tbl_comando', 'tbl_alerta'] loop
      if not exists (
        select 1 from pg_publication_tables
         where pubname = 'supabase_realtime' and schemaname = 'core_schema' and tablename = v_tabla
      ) then
        execute format('alter publication supabase_realtime add table core_schema.%I', v_tabla);
      end if;
    end loop;
  end if;
end $$;
