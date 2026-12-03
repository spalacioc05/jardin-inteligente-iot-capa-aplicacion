-- Capacidades USB declaradas por el firmware y publicadas por el puente.
-- La vigencia impide habilitar órdenes a partir de datos de un enlace anterior.
update catalog_schema.tbl_tipo_adaptador
   set desc_tipo_adaptador = 'USB serial; las órdenes dependen de las capacidades vigentes del firmware'
 where cod_tipo_adaptador = 'serial_usb';

create table core_schema.tbl_capacidad_comando_serial (
  id_dispositivo bigint not null references core_schema.tbl_dispositivo (id_dispositivo) on delete cascade,
  id_tipo_comando smallint not null references catalog_schema.tbl_tipo_comando (id_tipo_comando),
  fecha_expiracion timestamptz not null,
  constraint pk_capacidad_comando_serial primary key (id_dispositivo, id_tipo_comando)
);

alter table core_schema.tbl_capacidad_comando_serial enable row level security;
alter table core_schema.tbl_capacidad_comando_serial force row level security;
create policy pol_capacidad_serial_select on core_schema.tbl_capacidad_comando_serial
  for select to authenticated using (id_dispositivo in (select core_schema.fn_dispositivos_accesibles(1)));

create view api_schema.view_api_capacidad_comando_serial with (security_invoker = true) as
select d.cod_dispositivo, t.cod_tipo_comando, c.fecha_expiracion
  from core_schema.tbl_capacidad_comando_serial c
  join core_schema.tbl_dispositivo d using (id_dispositivo)
  join catalog_schema.tbl_tipo_comando t using (id_tipo_comando)
  join catalog_schema.tbl_tipo_adaptador a using (id_tipo_adaptador)
 where a.cod_tipo_adaptador = 'serial_usb' and c.fecha_expiracion > statement_timestamp();

create function api_schema.fn_puente_capacidades_serial(p_cod_dispositivo text, p_comandos text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  select d.id_dispositivo into v_id from core_schema.tbl_dispositivo d
    join catalog_schema.tbl_tipo_adaptador a using (id_tipo_adaptador)
   where d.cod_dispositivo = p_cod_dispositivo and a.cod_tipo_adaptador = 'serial_usb'
     and not d.es_simulado
     for update of d;
  if not found then
    raise exception 'DEVICE_NOT_FOUND' using errcode = 'P0404';
  end if;

  delete from core_schema.tbl_capacidad_comando_serial where id_dispositivo = v_id;
  insert into core_schema.tbl_capacidad_comando_serial (id_dispositivo, id_tipo_comando, fecha_expiracion)
    select v_id, t.id_tipo_comando, clock_timestamp() + interval '12 seconds'
      from catalog_schema.tbl_tipo_comando t
     where t.cod_tipo_comando = any(p_comandos);
end;
$$;

-- La UI y el puente también verifican capacidades. La restricción SQL cubre llamadas
-- directas a las RPC de la nube con los JWT de operadores y administradores.
create function core_schema.fn_proteger_control_serial()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.id_origen_comando <> 2 or not exists (
    select 1 from core_schema.tbl_dispositivo d
      join catalog_schema.tbl_tipo_adaptador a using (id_tipo_adaptador)
     where d.id_dispositivo = new.id_dispositivo and a.cod_tipo_adaptador = 'serial_usb'
  ) then
    return new;
  end if;
  if tg_table_name = 'tbl_comando' then
    if exists (
      select 1 from core_schema.tbl_capacidad_comando_serial c
       where c.id_dispositivo = new.id_dispositivo
         and c.id_tipo_comando = new.id_tipo_comando
         and c.fecha_expiracion > statement_timestamp()
    ) then
      return new;
    end if;
    raise exception 'DEVICE_READ_ONLY:capacidad USB ausente o vencida' using errcode = 'P0412';
  end if;
  raise exception 'DEVICE_READ_ONLY:USB sin configuración remota' using errcode = 'P0412';
end;
$$;

create trigger trg_comando_capacidad_serial before insert on core_schema.tbl_comando
  for each row execute function core_schema.fn_proteger_control_serial();
create trigger trg_config_version_capacidad_serial before insert on core_schema.tbl_configuracion_version
  for each row execute function core_schema.fn_proteger_control_serial();

revoke all on core_schema.tbl_capacidad_comando_serial, api_schema.view_api_capacidad_comando_serial
  from public, anon, authenticated, service_role;
grant select on core_schema.tbl_capacidad_comando_serial, api_schema.view_api_capacidad_comando_serial to authenticated;
revoke all on function core_schema.fn_proteger_control_serial() from public, anon, authenticated, service_role;
revoke all on function api_schema.fn_puente_capacidades_serial(text, text[]) from public, anon, authenticated, service_role;
grant execute on function api_schema.fn_puente_capacidades_serial(text, text[]) to service_role;

-- Historial y cupo con escritura concurrente. Se conserva la firma de la RPC 11.
create or replace function core_schema.fn_proteger_planta_dispositivo()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
     and old.fecha_vigencia_hasta is null and new.fecha_vigencia_hasta is not null
     and (to_jsonb(new) - array['fecha_vigencia_hasta']) = (to_jsonb(old) - array['fecha_vigencia_hasta']) then
    return new;
  end if;
  -- ON DELETE SET NULL del perfil que asignó: sólo cambia la referencia al usuario
  if tg_op = 'UPDATE' and new.id_asignador is null and old.id_asignador is not null
     and (to_jsonb(new) - array['id_asignador']) = (to_jsonb(old) - array['id_asignador']) then
    return new;
  end if;
  raise exception 'PLANTA_SOLO_CIERRE_DE_VIGENCIA' using errcode = 'P0422';
end;
$$;

create or replace function api_schema.fn_asignar_planta(
  p_cod_dispositivo           text,
  p_cod_estado_identificacion text,
  p_cod_especie_planta        text default null,
  p_desc_nombre_personalizado text default null,
  p_desc_notas                text default null,
  p_desc_version_catalogo     text default null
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
  v_estado  catalog_schema.tbl_estado_identificacion;
  v_esp     core_schema.tbl_especie_planta;
  v_nombre  text := nullif(btrim(coalesce(p_desc_nombre_personalizado, '')), '');
  v_notas   text := nullif(btrim(coalesce(p_desc_notas, '')), '');
  v_fuente  smallint;
  v_version integer;
  v_ahora   timestamptz;
  v_actor   text;
  v_id      bigint;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED' using errcode = '28000';
  end if;
  -- Serializa el cupo de un actor incluso si cambia varios dispositivos.
  perform 1 from core_schema.tbl_perfil where id_perfil = v_uid for update;
  -- el bloqueo de la fila del dispositivo serializa las asignaciones concurrentes (versiones sin huecos)
  select * into v_dev from core_schema.tbl_dispositivo where cod_dispositivo = p_cod_dispositivo for update;
  if not found then
    raise exception 'DEVICE_NOT_FOUND' using errcode = 'P0404';
  end if;
  v_nivel := core_schema.fn_nivel_rol_efectivo(v_dev.id_dispositivo);
  if v_nivel < 2 then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_estado from catalog_schema.tbl_estado_identificacion
   where cod_estado_identificacion = p_cod_estado_identificacion and es_activo;
  if not found then
    raise exception 'VALIDATION_ERROR:estado de identificación desconocido' using errcode = 'P0422';
  end if;
  if p_cod_especie_planta is not null then
    select * into v_esp from core_schema.tbl_especie_planta where cod_especie_planta = p_cod_especie_planta and es_activo;
    if not found then
      raise exception 'VALIDATION_ERROR:especie desconocida' using errcode = 'P0422';
    end if;
  elsif v_nombre is null then
    raise exception 'VALIDATION_ERROR:un perfil manual requiere un nombre' using errcode = 'P0422';
  end if;
  if v_nombre is not null and char_length(v_nombre) > 80 then
    raise exception 'VALIDATION_ERROR:el nombre debe tener entre 1 y 80 caracteres' using errcode = 'P0422';
  end if;
  if v_notas is not null and char_length(v_notas) > 500 then
    raise exception 'VALIDATION_ERROR:las notas admiten hasta 500 caracteres' using errcode = 'P0422';
  end if;
  v_ahora := clock_timestamp();
  -- límite de frecuencia: 30 asignaciones por hora y usuario
  if (select count(*) from core_schema.tbl_planta_dispositivo
       where id_asignador = v_uid and fecha_vigencia_desde > v_ahora - interval '1 hour') >= 30 then
    raise exception 'RATE_LIMIT' using errcode = 'P0429';
  end if;

  v_fuente := (select f.id_fuente_datos_botanicos from catalog_schema.tbl_fuente_datos_botanicos f
                where f.cod_fuente_datos_botanicos = case when p_cod_especie_planta is null then 'manual_usuario' else 'curado_proyecto' end);
  v_actor := core_schema.fn_actor_label(v_uid);

  -- cierra la vigente y abre la nueva (misma marca de tiempo: sin huecos ni solapes)
  update core_schema.tbl_planta_dispositivo
     set fecha_vigencia_hasta = v_ahora
   where id_dispositivo = v_dev.id_dispositivo and fecha_vigencia_hasta is null;
  v_version := coalesce((select max(num_version) from core_schema.tbl_planta_dispositivo where id_dispositivo = v_dev.id_dispositivo), 0) + 1;
  insert into core_schema.tbl_planta_dispositivo (
    id_dispositivo, num_version, id_especie_planta, id_estado_identificacion, id_fuente_datos_botanicos,
    desc_nombre_personalizado, desc_notas, desc_version_catalogo, fecha_vigencia_desde, id_asignador, desc_asignador)
  values (v_dev.id_dispositivo, v_version, v_esp.id_especie_planta, v_estado.id_estado_identificacion, v_fuente,
          v_nombre, v_notas, v_esp.desc_version_catalogo, v_ahora, v_uid, v_actor)
  returning id_planta_dispositivo into v_id;

  insert into core_schema.tbl_auditoria (
    desc_actor, id_usuario, id_rol, id_tipo_accion_auditoria, id_dispositivo, cod_objetivo, detalle)
  values (
    v_actor, v_uid, (select r.id_rol from catalog_schema.tbl_rol r where r.num_nivel = v_nivel),
    9, v_dev.id_dispositivo, 'plant:' || v_id::text,
    jsonb_build_object('especie', v_esp.cod_especie_planta, 'estado', v_estado.cod_estado_identificacion, 'version', v_version));

  return (select to_jsonb(x) from semantic_schema.view_planta_dispositivo_detalle x where x.id_planta_dispositivo = v_id);
end;
$$;
