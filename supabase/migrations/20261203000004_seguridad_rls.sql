-- =============================================================================
-- Jardín IoT · Modelo de datos v2 · 4/8 · Funciones de autorización y RLS
-- Niveles de rol (catalog_schema.tbl_rol.num_nivel): admin 3 · operator 2 · viewer 1 · sin acceso 0.
-- Lectura por pertenencia a dispositivo. Ningún cliente escribe directamente en tablas de datos:
-- sólo mediante RPC (api_schema). El puente usa service_role (RPC fn_puente_*).
-- Nota: el rol `postgres` (propietario de las funciones SECURITY DEFINER) tiene BYPASSRLS en
-- Supabase; FORCE ROW LEVEL SECURITY protege además frente a otros propietarios.
-- Los GRANT/REVOKE se aplican en la migración 7 (mínimo privilegio, barrido por esquema).
-- =============================================================================

-- ------------------------------------------------------------------ funciones de autorización
create function core_schema.fn_es_admin_global()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from core_schema.tbl_perfil p
     where p.id_perfil = (select auth.uid()) and p.id_rol = 1
  );
$$;

-- Nivel efectivo del usuario autenticado sobre un dispositivo (mayor entre admin global y membresía).
create function core_schema.fn_nivel_rol_efectivo(p_id_dispositivo bigint)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when core_schema.fn_es_admin_global() then 3
    else coalesce((
      select r.num_nivel
        from core_schema.tbl_membresia_dispositivo m
        join catalog_schema.tbl_rol r on r.id_rol = m.id_rol
       where m.id_perfil = (select auth.uid()) and m.id_dispositivo = p_id_dispositivo
    ), 0)
  end;
$$;

create function core_schema.fn_cod_rol_efectivo(p_id_dispositivo bigint)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select r.cod_rol
    from catalog_schema.tbl_rol r
   where r.num_nivel = core_schema.fn_nivel_rol_efectivo(p_id_dispositivo);
$$;

create function core_schema.fn_es_miembro(p_id_dispositivo bigint, p_nivel_minimo integer default 1)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select core_schema.fn_nivel_rol_efectivo(p_id_dispositivo) >= p_nivel_minimo;
$$;

-- Conjunto de dispositivos accesibles (se evalúa una sola vez por consulta en las políticas).
create function core_schema.fn_dispositivos_accesibles(p_nivel_minimo integer default 1)
returns setof bigint
language sql
stable
security definer
set search_path = ''
as $$
  select d.id_dispositivo
    from core_schema.tbl_dispositivo d
   where core_schema.fn_es_admin_global()
      or exists (
        select 1
          from core_schema.tbl_membresia_dispositivo m
          join catalog_schema.tbl_rol r on r.id_rol = m.id_rol
         where m.id_perfil = (select auth.uid())
           and m.id_dispositivo = d.id_dispositivo
           and r.num_nivel >= p_nivel_minimo
      );
$$;

-- ------------------------------------------------------------------ habilitar y forzar RLS
do $$
declare
  v_tabla record;
begin
  for v_tabla in
    select schemaname, tablename
      from pg_tables
     where schemaname in ('raw_schema', 'catalog_schema', 'core_schema', 'quality_schema')
  loop
    execute format('alter table %I.%I enable row level security', v_tabla.schemaname, v_tabla.tablename);
    execute format('alter table %I.%I force row level security',  v_tabla.schemaname, v_tabla.tablename);
  end loop;
end $$;

-- ------------------------------------------------------------------ catálogos: lectura para usuarios autenticados
do $$
declare
  v_tabla record;
begin
  for v_tabla in select tablename from pg_tables where schemaname = 'catalog_schema' loop
    execute format(
      'create policy %I on catalog_schema.%I for select to authenticated using (true)',
      'pol_' || substr(v_tabla.tablename, 5) || '_select_autenticados', v_tabla.tablename);
  end loop;
end $$;

-- ------------------------------------------------------------------ datos por dispositivo (sólo lectura)
create policy pol_dispositivo_select on core_schema.tbl_dispositivo for select to authenticated
  using (id_dispositivo in (select core_schema.fn_dispositivos_accesibles(1)));
create policy pol_sesion_arranque_select on core_schema.tbl_sesion_arranque for select to authenticated
  using (id_dispositivo in (select core_schema.fn_dispositivos_accesibles(1)));
create policy pol_telemetria_select on core_schema.tbl_telemetria for select to authenticated
  using (id_dispositivo in (select core_schema.fn_dispositivos_accesibles(1)));
create policy pol_estado_actual_select on core_schema.tbl_estado_actual for select to authenticated
  using (id_dispositivo in (select core_schema.fn_dispositivos_accesibles(1)));
create policy pol_evento_actuador_select on core_schema.tbl_evento_actuador for select to authenticated
  using (id_dispositivo in (select core_schema.fn_dispositivos_accesibles(1)));
create policy pol_alerta_select on core_schema.tbl_alerta for select to authenticated
  using (id_dispositivo in (select core_schema.fn_dispositivos_accesibles(1)));
create policy pol_evento_sistema_select on core_schema.tbl_evento_sistema for select to authenticated
  using (id_dispositivo in (select core_schema.fn_dispositivos_accesibles(1)));
create policy pol_configuracion_version_select on core_schema.tbl_configuracion_version for select to authenticated
  using (id_dispositivo in (select core_schema.fn_dispositivos_accesibles(1)));
create policy pol_configuracion_dispositivo_select on core_schema.tbl_configuracion_dispositivo for select to authenticated
  using (id_dispositivo in (select core_schema.fn_dispositivos_accesibles(1)));
create policy pol_comando_select on core_schema.tbl_comando for select to authenticated
  using (id_dispositivo in (select core_schema.fn_dispositivos_accesibles(1)));
create policy pol_confirmacion_comando_select on core_schema.tbl_confirmacion_comando for select to authenticated
  using (id_comando in (
    select c.id_comando from core_schema.tbl_comando c
     where c.id_dispositivo in (select core_schema.fn_dispositivos_accesibles(1))
  ));
-- (sin políticas de INSERT/UPDATE/DELETE en estas tablas: los clientes sólo escriben por RPC)

-- ------------------------------------------------------------------ perfiles y membresías
create policy pol_perfil_select on core_schema.tbl_perfil for select to authenticated
  using (id_perfil = (select auth.uid()) or core_schema.fn_es_admin_global());
create policy pol_perfil_update_propio on core_schema.tbl_perfil for update to authenticated
  using (id_perfil = (select auth.uid())) with check (id_perfil = (select auth.uid()));

create policy pol_membresia_select on core_schema.tbl_membresia_dispositivo for select to authenticated
  using (id_perfil = (select auth.uid())
         or id_dispositivo in (select core_schema.fn_dispositivos_accesibles(3)));
create policy pol_membresia_insert on core_schema.tbl_membresia_dispositivo for insert to authenticated
  with check (id_dispositivo in (select core_schema.fn_dispositivos_accesibles(3)));
create policy pol_membresia_update on core_schema.tbl_membresia_dispositivo for update to authenticated
  using (id_dispositivo in (select core_schema.fn_dispositivos_accesibles(3)))
  with check (id_dispositivo in (select core_schema.fn_dispositivos_accesibles(3)));
create policy pol_membresia_delete on core_schema.tbl_membresia_dispositivo for delete to authenticated
  using (id_dispositivo in (select core_schema.fn_dispositivos_accesibles(3)));

-- ------------------------------------------------------------------ auditoría (admin) y calidad (operador o admin)
create policy pol_auditoria_select on core_schema.tbl_auditoria for select to authenticated
  using ((id_dispositivo is null and core_schema.fn_es_admin_global())
         or id_dispositivo in (select core_schema.fn_dispositivos_accesibles(3)));

-- errores de calidad: operadores y administradores del dispositivo (nivel ≥ 2)
create policy pol_error_calidad_select on quality_schema.tbl_error_calidad for select to authenticated
  using ((id_dispositivo is null and core_schema.fn_es_admin_global())
         or id_dispositivo in (select core_schema.fn_dispositivos_accesibles(2)));

-- raw_schema.tbl_mensaje_crudo: RLS forzada SIN políticas y sin GRANT → sólo service_role/postgres.
