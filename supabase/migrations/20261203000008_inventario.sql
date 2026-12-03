-- =============================================================================
-- Jardín IoT · Modelo de datos v2 · 8/8 · Inventario de sensores, actuadores y GPIO
-- Migración ADITIVA (no modifica objetos anteriores). No duplica catálogos: el *tipo* de sensor/actuador
-- y la unidad ya existen (catalog_schema.tbl_tipo_sensor / tbl_tipo_actuador / tbl_unidad_medida,
-- creados en la migración 1); aquí sólo se modelan las INSTANCIAS por dispositivo y su cableado.
-- Los GPIO NO se siembran: se desconoce el cableado real (se declaran en tbl_asignacion_gpio).
-- =============================================================================

create table core_schema.tbl_sensor (
  id_sensor        bigint generated always as identity constraint pk_sensor primary key,
  id_dispositivo   bigint not null
                   constraint fk_sensor_dispositivo references core_schema.tbl_dispositivo (id_dispositivo) on delete cascade,
  id_tipo_sensor   smallint not null
                   constraint fk_sensor_tipo_sensor references catalog_schema.tbl_tipo_sensor (id_tipo_sensor),
  cod_sensor       text not null constraint chk_sensor_cod check (cod_sensor <> '' and cod_sensor = btrim(cod_sensor)),
  desc_modelo      text,
  es_activo        boolean not null default true,
  fecha_creacion   timestamptz not null default now(),
  constraint uq_sensor_dispositivo_cod unique (id_dispositivo, cod_sensor),
  constraint uq_sensor_dispositivo unique (id_sensor, id_dispositivo)
);

create table core_schema.tbl_actuador (
  id_actuador      bigint generated always as identity constraint pk_actuador primary key,
  id_dispositivo   bigint not null
                   constraint fk_actuador_dispositivo references core_schema.tbl_dispositivo (id_dispositivo) on delete cascade,
  id_tipo_actuador smallint not null
                   constraint fk_actuador_tipo_actuador references catalog_schema.tbl_tipo_actuador (id_tipo_actuador),
  cod_actuador     text not null constraint chk_actuador_cod check (cod_actuador <> '' and cod_actuador = btrim(cod_actuador)),
  desc_modelo      text,
  es_activo        boolean not null default true,
  fecha_creacion   timestamptz not null default now(),
  constraint uq_actuador_dispositivo_cod unique (id_dispositivo, cod_actuador),
  constraint uq_actuador_dispositivo unique (id_actuador, id_dispositivo)
);

create table core_schema.tbl_asignacion_gpio (
  id_asignacion_gpio bigint generated always as identity constraint pk_asignacion_gpio primary key,
  id_dispositivo   bigint not null
                   constraint fk_gpio_dispositivo references core_schema.tbl_dispositivo (id_dispositivo) on delete cascade,
  num_gpio         smallint not null constraint chk_gpio_numero check (num_gpio between 0 and 48),
  id_modo_gpio     smallint not null
                   constraint fk_gpio_modo_gpio references catalog_schema.tbl_modo_gpio (id_modo_gpio),
  id_sensor        bigint,
  id_actuador      bigint,
  desc_funcion     text,                       -- p. ej. TRIG / ECHO / DATA
  fecha_creacion   timestamptz not null default now(),
  -- el sensor/actuador asignado debe pertenecer al MISMO dispositivo
  constraint fk_gpio_sensor_dispositivo foreign key (id_sensor, id_dispositivo)
    references core_schema.tbl_sensor (id_sensor, id_dispositivo) on delete cascade,
  constraint fk_gpio_actuador_dispositivo foreign key (id_actuador, id_dispositivo)
    references core_schema.tbl_actuador (id_actuador, id_dispositivo) on delete cascade,
  constraint uq_gpio_dispositivo_pin unique (id_dispositivo, num_gpio),
  constraint chk_gpio_sensor_o_actuador check ((id_sensor is not null) <> (id_actuador is not null))
);
create index idx_gpio_sensor   on core_schema.tbl_asignacion_gpio (id_sensor)   where id_sensor is not null;
create index idx_gpio_actuador on core_schema.tbl_asignacion_gpio (id_actuador) where id_actuador is not null;

-- ------------------------------------------------------------------ siembra de instancias por dispositivo
-- Un dispositivo nuevo recibe un sensor por cada tipo de sensor y un actuador por cada tipo de actuador
-- (cod = cod del tipo). Idempotente. Sin GPIO: el cableado real se declara explícitamente.
create function core_schema.fn_sembrar_inventario(p_id_dispositivo bigint)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into core_schema.tbl_sensor (id_dispositivo, id_tipo_sensor, cod_sensor)
  select p_id_dispositivo, t.id_tipo_sensor, t.cod_tipo_sensor
    from catalog_schema.tbl_tipo_sensor t where t.es_activo
  on conflict (id_dispositivo, cod_sensor) do nothing;
  insert into core_schema.tbl_actuador (id_dispositivo, id_tipo_actuador, cod_actuador)
  select p_id_dispositivo, t.id_tipo_actuador, t.cod_tipo_actuador
    from catalog_schema.tbl_tipo_actuador t where t.es_activo
  on conflict (id_dispositivo, cod_actuador) do nothing;
$$;

create function core_schema.fn_trg_dispositivo_inventario()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform core_schema.fn_sembrar_inventario(new.id_dispositivo);
  return new;
end;
$$;

create trigger trg_dispositivo_inventario
  after insert on core_schema.tbl_dispositivo
  for each row execute function core_schema.fn_trg_dispositivo_inventario();

-- dispositivos ya existentes
select core_schema.fn_sembrar_inventario(d.id_dispositivo) from core_schema.tbl_dispositivo d;

-- ------------------------------------------------------------------ vistas
create view semantic_schema.view_inventario_dispositivo with (security_invoker = true) as
select d.id_dispositivo, d.cod_dispositivo, 'sensor'::text as cod_clase, s.cod_sensor as cod_componente,
       ts.cod_tipo_sensor as cod_tipo, um.cod_unidad_medida, um.desc_simbolo, s.desc_modelo,
       s.es_activo, g.num_gpio, mg.cod_modo_gpio, g.desc_funcion
  from core_schema.tbl_sensor s
  join core_schema.tbl_dispositivo d on d.id_dispositivo = s.id_dispositivo
  join catalog_schema.tbl_tipo_sensor ts on ts.id_tipo_sensor = s.id_tipo_sensor
  join catalog_schema.tbl_unidad_medida um on um.id_unidad_medida = ts.id_unidad_medida
  left join core_schema.tbl_asignacion_gpio g on g.id_sensor = s.id_sensor
  left join catalog_schema.tbl_modo_gpio mg on mg.id_modo_gpio = g.id_modo_gpio
union all
select d.id_dispositivo, d.cod_dispositivo, 'actuador'::text, a.cod_actuador,
       ta.cod_tipo_actuador, null, null, a.desc_modelo, a.es_activo, g.num_gpio, mg.cod_modo_gpio, g.desc_funcion
  from core_schema.tbl_actuador a
  join core_schema.tbl_dispositivo d on d.id_dispositivo = a.id_dispositivo
  join catalog_schema.tbl_tipo_actuador ta on ta.id_tipo_actuador = a.id_tipo_actuador
  left join core_schema.tbl_asignacion_gpio g on g.id_actuador = a.id_actuador
  left join catalog_schema.tbl_modo_gpio mg on mg.id_modo_gpio = g.id_modo_gpio;

create view api_schema.view_api_inventario with (security_invoker = true) as
select * from semantic_schema.view_inventario_dispositivo;

-- ------------------------------------------------------------------ RLS: lectura por pertenencia al dispositivo
alter table core_schema.tbl_sensor          enable row level security;
alter table core_schema.tbl_sensor          force  row level security;
alter table core_schema.tbl_actuador        enable row level security;
alter table core_schema.tbl_actuador        force  row level security;
alter table core_schema.tbl_asignacion_gpio enable row level security;
alter table core_schema.tbl_asignacion_gpio force  row level security;

create policy pol_sensor_select on core_schema.tbl_sensor for select to authenticated
  using (id_dispositivo in (select core_schema.fn_dispositivos_accesibles(1)));
create policy pol_actuador_select on core_schema.tbl_actuador for select to authenticated
  using (id_dispositivo in (select core_schema.fn_dispositivos_accesibles(1)));
create policy pol_asignacion_gpio_select on core_schema.tbl_asignacion_gpio for select to authenticated
  using (id_dispositivo in (select core_schema.fn_dispositivos_accesibles(1)));
-- (sin políticas de escritura: el inventario sólo lo modifica un administrador de la base con migraciones/SQL)

-- ------------------------------------------------------------------ privilegios (mínimo privilegio)
revoke all on core_schema.tbl_sensor, core_schema.tbl_actuador, core_schema.tbl_asignacion_gpio
  from public, anon, authenticated, service_role;
revoke all on semantic_schema.view_inventario_dispositivo, api_schema.view_api_inventario
  from public, anon, authenticated, service_role;
revoke all on function core_schema.fn_sembrar_inventario(bigint), core_schema.fn_trg_dispositivo_inventario()
  from public, anon, authenticated, service_role;

grant select on core_schema.tbl_sensor, core_schema.tbl_actuador, core_schema.tbl_asignacion_gpio to authenticated;
grant select on semantic_schema.view_inventario_dispositivo, api_schema.view_api_inventario to authenticated;
