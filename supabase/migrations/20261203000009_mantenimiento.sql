-- =============================================================================
-- Jardín IoT · Modelo de datos v2 · 9 · Bitácora de mantenimiento
-- Migración ADITIVA: no modifica ni recrea ningún objeto de las migraciones 1–8.
--   · catalog_schema.tbl_tipo_mantenimiento  catálogo de tipos (lectura para usuarios autenticados).
--   · core_schema.tbl_mantenimiento          registro APPEND-ONLY: sólo se puede anular (con motivo), nunca editar ni borrar.
--   · api_schema.view_api_mantenimiento      lectura filtrada por RLS (security_invoker).
--   · api_schema.fn_registrar_mantenimiento  alta (operador o administrador del dispositivo).
--   · api_schema.fn_anular_mantenimiento     anulación (administrador, o quien lo registró).
-- Las escrituras SÓLO ocurren mediante RPC SECURITY DEFINER que validan rol, datos y frecuencia y dejan
-- rastro en core_schema.tbl_auditoria. Ningún rol recibe INSERT/UPDATE/DELETE directo sobre la tabla.
-- No se guarda ninguna medición ni se inventan datos: es texto escrito por una persona.
-- =============================================================================

-- ------------------------------------------------------------------ catálogos
create table catalog_schema.tbl_tipo_mantenimiento (
  id_tipo_mantenimiento   smallint not null constraint pk_tipo_mantenimiento primary key,
  cod_tipo_mantenimiento  text     not null constraint uq_tipo_mantenimiento_cod unique,
  desc_tipo_mantenimiento text     not null,
  es_activo               boolean  not null default true,
  constraint chk_tipo_mantenimiento_cod check (cod_tipo_mantenimiento <> '' and cod_tipo_mantenimiento = btrim(cod_tipo_mantenimiento))
);

insert into catalog_schema.tbl_tipo_mantenimiento (id_tipo_mantenimiento, cod_tipo_mantenimiento, desc_tipo_mantenimiento) values
  (1, 'CALIBRACION',    'Calibración de un sensor'),
  (2, 'LIMPIEZA',       'Limpieza'),
  (3, 'REVISION',       'Revisión o inspección'),
  (4, 'REEMPLAZO',      'Reemplazo de un componente'),
  (5, 'RECARGA_TANQUE', 'Recarga de agua del tanque'),
  (6, 'CABLEADO',       'Revisión o cambio de cableado'),
  (7, 'OTRO',           'Otro');

insert into catalog_schema.tbl_tipo_accion_auditoria (id_tipo_accion_auditoria, cod_tipo_accion_auditoria, desc_tipo_accion_auditoria) values
  (7, 'maintenance.create', 'Registro de mantenimiento'),
  (8, 'maintenance.void',   'Anulación de un registro de mantenimiento');

-- ------------------------------------------------------------------ tabla (append-only)
create table core_schema.tbl_mantenimiento (
  id_mantenimiento      bigint generated always as identity constraint pk_mantenimiento primary key,
  id_dispositivo        bigint not null
                        constraint fk_mantenimiento_dispositivo references core_schema.tbl_dispositivo (id_dispositivo) on delete cascade,
  id_tipo_mantenimiento smallint not null
                        constraint fk_mantenimiento_tipo references catalog_schema.tbl_tipo_mantenimiento (id_tipo_mantenimiento),
  cod_componente        text
                        constraint chk_mantenimiento_componente check (
                          cod_componente is null
                          or (cod_componente <> '' and cod_componente = btrim(cod_componente) and char_length(cod_componente) <= 40)),
  desc_detalle          text not null
                        constraint chk_mantenimiento_detalle check (btrim(desc_detalle) <> '' and char_length(desc_detalle) <= 1000),
  fecha_realizado       timestamptz not null
                        constraint chk_mantenimiento_fecha_min check (fecha_realizado >= '2020-01-01T00:00:00Z'),
  fecha_registro        timestamptz not null default now(),
  id_registrante        uuid constraint fk_mantenimiento_registrante references core_schema.tbl_perfil (id_perfil) on delete set null,
  desc_registrante      text not null,
  es_anulado            boolean not null default false,
  fecha_anulacion       timestamptz,
  id_anulador           uuid constraint fk_mantenimiento_anulador references core_schema.tbl_perfil (id_perfil) on delete set null,
  desc_motivo_anulacion text,
  -- no se registran trabajos «del futuro» (margen de 5 min por desajustes de reloj)
  constraint chk_mantenimiento_no_futuro check (fecha_realizado <= fecha_registro + interval '5 minutes'),
  constraint chk_mantenimiento_anulacion check (
    (not es_anulado and fecha_anulacion is null and desc_motivo_anulacion is null)
    or (es_anulado and fecha_anulacion is not null and desc_motivo_anulacion is not null and btrim(desc_motivo_anulacion) <> ''))
);
create index idx_mantenimiento_dispositivo_fecha on core_schema.tbl_mantenimiento (id_dispositivo, fecha_realizado desc);
create index idx_mantenimiento_registrante_fecha on core_schema.tbl_mantenimiento (id_registrante, fecha_registro desc);

-- Sólo se permite pasar de «vigente» a «anulado» (una vez) sin tocar ningún otro dato.
create function core_schema.fn_proteger_mantenimiento()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
     and old.es_anulado = false and new.es_anulado = true
     and (to_jsonb(new) - array['es_anulado', 'fecha_anulacion', 'id_anulador', 'desc_motivo_anulacion'])
       = (to_jsonb(old) - array['es_anulado', 'fecha_anulacion', 'id_anulador', 'desc_motivo_anulacion']) then
    return new;
  end if;
  -- ON DELETE SET NULL del perfil que registró: sólo cambia la referencia al usuario
  if tg_op = 'UPDATE'
     and (to_jsonb(new) - array['id_registrante', 'id_anulador']) = (to_jsonb(old) - array['id_registrante', 'id_anulador']) then
    return new;
  end if;
  raise exception 'MANTENIMIENTO_SOLO_ANULABLE' using errcode = 'P0422';
end;
$$;
create trigger trg_mantenimiento_inmutable
  before update on core_schema.tbl_mantenimiento
  for each row execute function core_schema.fn_proteger_mantenimiento();

-- ------------------------------------------------------------------ vistas
create view semantic_schema.view_mantenimiento_detalle with (security_invoker = true) as
select m.id_mantenimiento, d.cod_dispositivo, d.es_simulado,
       t.cod_tipo_mantenimiento, t.desc_tipo_mantenimiento, m.cod_componente, m.desc_detalle,
       m.fecha_realizado, m.fecha_registro, m.desc_registrante,
       m.es_anulado, m.fecha_anulacion, m.desc_motivo_anulacion
  from core_schema.tbl_mantenimiento m
  join core_schema.tbl_dispositivo d on d.id_dispositivo = m.id_dispositivo
  join catalog_schema.tbl_tipo_mantenimiento t on t.id_tipo_mantenimiento = m.id_tipo_mantenimiento;

create view api_schema.view_api_mantenimiento with (security_invoker = true) as
select * from semantic_schema.view_mantenimiento_detalle;

create view api_schema.view_api_tipo_mantenimiento with (security_invoker = true) as
select cod_tipo_mantenimiento, desc_tipo_mantenimiento
  from catalog_schema.tbl_tipo_mantenimiento
 where es_activo;

-- ------------------------------------------------------------------ RLS
alter table catalog_schema.tbl_tipo_mantenimiento enable row level security;
alter table catalog_schema.tbl_tipo_mantenimiento force  row level security;
create policy pol_tipo_mantenimiento_select on catalog_schema.tbl_tipo_mantenimiento
  for select to authenticated using (true);

alter table core_schema.tbl_mantenimiento enable row level security;
alter table core_schema.tbl_mantenimiento force  row level security;
create policy pol_mantenimiento_select on core_schema.tbl_mantenimiento for select to authenticated
  using (id_dispositivo in (select core_schema.fn_dispositivos_accesibles(1)));
-- (sin políticas de escritura: se escribe únicamente a través de las RPC de más abajo)

-- ------------------------------------------------------------------ RPC: registrar
create function api_schema.fn_registrar_mantenimiento(
  p_cod_dispositivo      text,
  p_cod_tipo_mantenimiento text,
  p_desc_detalle         text,
  p_cod_componente       text default null,
  p_fecha_realizado      timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_dev     core_schema.tbl_dispositivo;
  v_nivel   integer;
  v_tipo    catalog_schema.tbl_tipo_mantenimiento;
  v_detalle text := btrim(coalesce(p_desc_detalle, ''));
  v_comp    text := nullif(btrim(coalesce(p_cod_componente, '')), '');
  v_fecha   timestamptz := coalesce(p_fecha_realizado, now());
  v_actor   text;
  v_id      bigint;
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

  select * into v_tipo from catalog_schema.tbl_tipo_mantenimiento
   where cod_tipo_mantenimiento = p_cod_tipo_mantenimiento and es_activo;
  if not found then
    raise exception 'VALIDATION_ERROR:tipo de mantenimiento desconocido' using errcode = 'P0422';
  end if;
  if v_detalle = '' or char_length(v_detalle) > 1000 then
    raise exception 'VALIDATION_ERROR:el detalle debe tener entre 1 y 1000 caracteres' using errcode = 'P0422';
  end if;
  if v_fecha > now() + interval '5 minutes' then
    raise exception 'VALIDATION_ERROR:la fecha del trabajo no puede ser futura' using errcode = 'P0422';
  end if;
  if v_fecha < '2020-01-01T00:00:00Z'::timestamptz then
    raise exception 'VALIDATION_ERROR:la fecha del trabajo es anterior a 2020' using errcode = 'P0422';
  end if;
  -- el componente debe existir en el inventario del dispositivo o ser una pieza estructural conocida
  if v_comp is not null
     and v_comp not in ('tanque', 'manguera', 'caja_circuitos', 'estructura', 'esp32')
     and not exists (select 1 from core_schema.tbl_sensor s where s.id_dispositivo = v_dev.id_dispositivo and s.cod_sensor = v_comp)
     and not exists (select 1 from core_schema.tbl_actuador a where a.id_dispositivo = v_dev.id_dispositivo and a.cod_actuador = v_comp) then
    raise exception 'VALIDATION_ERROR:componente desconocido para este dispositivo' using errcode = 'P0422';
  end if;
  -- límite de frecuencia: 60 registros por hora y usuario
  if (select count(*) from core_schema.tbl_mantenimiento
       where id_registrante = v_uid and fecha_registro > now() - interval '1 hour') >= 60 then
    raise exception 'RATE_LIMIT' using errcode = 'P0429';
  end if;

  v_actor := core_schema.fn_actor_label(v_uid);
  insert into core_schema.tbl_mantenimiento (
    id_dispositivo, id_tipo_mantenimiento, cod_componente, desc_detalle, fecha_realizado, id_registrante, desc_registrante)
  values (v_dev.id_dispositivo, v_tipo.id_tipo_mantenimiento, v_comp, v_detalle, v_fecha, v_uid, v_actor)
  returning id_mantenimiento into v_id;

  insert into core_schema.tbl_auditoria (
    desc_actor, id_usuario, id_rol, id_tipo_accion_auditoria, id_dispositivo, cod_objetivo, detalle)
  values (
    v_actor, v_uid, (select r.id_rol from catalog_schema.tbl_rol r where r.num_nivel = v_nivel),
    7, v_dev.id_dispositivo, 'maintenance:' || v_id::text,
    jsonb_build_object('tipo', v_tipo.cod_tipo_mantenimiento, 'componente', v_comp));

  return (select to_jsonb(x) from semantic_schema.view_mantenimiento_detalle x where x.id_mantenimiento = v_id);
end;
$$;

-- ------------------------------------------------------------------ RPC: anular
create function api_schema.fn_anular_mantenimiento(
  p_id_mantenimiento bigint,
  p_motivo           text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_m      core_schema.tbl_mantenimiento;
  v_nivel  integer;
  v_motivo text := btrim(coalesce(p_motivo, ''));
  v_actor  text;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED' using errcode = '28000';
  end if;
  select * into v_m from core_schema.tbl_mantenimiento where id_mantenimiento = p_id_mantenimiento for update;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0404';
  end if;
  v_nivel := core_schema.fn_nivel_rol_efectivo(v_m.id_dispositivo);
  -- no revelar la existencia de registros de dispositivos ajenos
  if v_nivel < 1 then
    raise exception 'NOT_FOUND' using errcode = 'P0404';
  end if;
  if not (v_nivel >= 3 or (v_nivel >= 2 and v_m.id_registrante is not distinct from v_uid)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if v_m.es_anulado then
    raise exception 'VALIDATION_ERROR:el registro ya está anulado' using errcode = 'P0422';
  end if;
  if v_motivo = '' or char_length(v_motivo) > 500 then
    raise exception 'VALIDATION_ERROR:el motivo debe tener entre 1 y 500 caracteres' using errcode = 'P0422';
  end if;

  v_actor := core_schema.fn_actor_label(v_uid);
  update core_schema.tbl_mantenimiento
     set es_anulado = true, fecha_anulacion = now(), id_anulador = v_uid, desc_motivo_anulacion = v_motivo
   where id_mantenimiento = p_id_mantenimiento;

  insert into core_schema.tbl_auditoria (
    desc_actor, id_usuario, id_rol, id_tipo_accion_auditoria, id_dispositivo, cod_objetivo, detalle)
  values (
    v_actor, v_uid, (select r.id_rol from catalog_schema.tbl_rol r where r.num_nivel = v_nivel),
    8, v_m.id_dispositivo, 'maintenance:' || p_id_mantenimiento::text,
    jsonb_build_object('motivo', v_motivo));

  return (select to_jsonb(x) from semantic_schema.view_mantenimiento_detalle x where x.id_mantenimiento = p_id_mantenimiento);
end;
$$;

-- ------------------------------------------------------------------ privilegios (mínimo privilegio, explícitos)
revoke all on catalog_schema.tbl_tipo_mantenimiento, core_schema.tbl_mantenimiento
  from public, anon, authenticated, service_role;
revoke all on semantic_schema.view_mantenimiento_detalle, api_schema.view_api_mantenimiento, api_schema.view_api_tipo_mantenimiento
  from public, anon, authenticated, service_role;
revoke all on function core_schema.fn_proteger_mantenimiento() from public, anon, authenticated, service_role;
revoke all on function api_schema.fn_registrar_mantenimiento(text, text, text, text, timestamptz)
  from public, anon, authenticated, service_role;
revoke all on function api_schema.fn_anular_mantenimiento(bigint, text) from public, anon, authenticated, service_role;

grant select on catalog_schema.tbl_tipo_mantenimiento, core_schema.tbl_mantenimiento to authenticated;
grant select on semantic_schema.view_mantenimiento_detalle, api_schema.view_api_mantenimiento, api_schema.view_api_tipo_mantenimiento to authenticated;
grant execute on function api_schema.fn_registrar_mantenimiento(text, text, text, text, timestamptz) to authenticated;
grant execute on function api_schema.fn_anular_mantenimiento(bigint, text) to authenticated;
