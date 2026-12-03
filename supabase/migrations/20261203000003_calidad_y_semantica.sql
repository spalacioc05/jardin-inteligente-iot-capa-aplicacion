-- =============================================================================
-- Jardín IoT · Modelo de datos v2 · 3/8 · quality_schema y semantic_schema
-- Las vistas son security_invoker: respetan las políticas RLS del usuario que consulta.
-- (Sin vistas materializadas: ≈ 8 640 filas/día/dispositivo no lo justifican; ver diccionario §6.)
-- =============================================================================

-- ------------------------------------------------------------------ errores de calidad
create table quality_schema.tbl_error_calidad (
  id_error_calidad      bigint generated always as identity constraint pk_error_calidad primary key,
  id_dispositivo        bigint,
  id_mensaje_crudo      bigint constraint fk_error_calidad_mensaje_crudo
                        references raw_schema.tbl_mensaje_crudo (id_mensaje_crudo) on delete set null,
  id_tipo_error_calidad smallint not null
                        constraint fk_error_calidad_tipo_error references catalog_schema.tbl_tipo_error_calidad (id_tipo_error_calidad),
  id_tipo_sensor        smallint constraint fk_error_calidad_tipo_sensor references catalog_schema.tbl_tipo_sensor (id_tipo_sensor),
  desc_detalle          text not null,
  valor_original        double precision,   -- valor descartado (p. ej. 9999 cm); en tbl_telemetria queda NULL
  cod_dedup             text not null,
  es_simulado           boolean not null default false,
  fecha_deteccion       timestamptz not null default now(),
  constraint fk_error_calidad_dispositivo foreign key (id_dispositivo, es_simulado)
    references core_schema.tbl_dispositivo (id_dispositivo, es_simulado) on delete cascade
);
-- unicidad también para dispositivos no registrados (id_dispositivo NULL)
create unique index uq_error_calidad_dedup
  on quality_schema.tbl_error_calidad ((coalesce(id_dispositivo, 0)), cod_dedup);
create index idx_error_calidad_dispositivo_fecha on quality_schema.tbl_error_calidad (id_dispositivo, fecha_deteccion desc);
create index idx_error_calidad_fecha on quality_schema.tbl_error_calidad (fecha_deteccion);
create index idx_error_calidad_mensaje_crudo on quality_schema.tbl_error_calidad (id_mensaje_crudo) where id_mensaje_crudo is not null;

create view quality_schema.view_calidad_resumen with (security_invoker = true) as
select d.cod_dispositivo,
       e.es_simulado,
       te.cod_tipo_error_calidad,
       date_trunc('day', e.fecha_deteccion) as fecha_dia,
       count(*)                             as num_errores
  from quality_schema.tbl_error_calidad e
  left join core_schema.tbl_dispositivo d on d.id_dispositivo = e.id_dispositivo
  join catalog_schema.tbl_tipo_error_calidad te on te.id_tipo_error_calidad = e.id_tipo_error_calidad
 group by d.cod_dispositivo, e.es_simulado, te.cod_tipo_error_calidad, date_trunc('day', e.fecha_deteccion);

-- ------------------------------------------------------------------ vistas semánticas
create view semantic_schema.view_telemetria_detalle with (security_invoker = true) as
select t.id_telemetria,
       t.id_dispositivo,
       d.cod_dispositivo,
       s.cod_sesion_arranque,
       s.num_orden as num_orden_sesion,
       t.num_secuencia,
       t.fecha_medicion,
       t.fecha_recepcion,
       t.fecha_procesamiento,
       t.fecha_referencia,
       ofm.cod_origen_fecha_medicion,
       ta.cod_tipo_adaptador,
       t.es_simulado,
       t.humedad_suelo, t.adc_suelo, t.adc_suelo_crudo,
       t.distancia_tanque_cm,
       t.iluminacion_pct, t.adc_luz, t.adc_luz_crudo,
       t.temperatura_ambiente, t.humedad_ambiente,
       t.es_bomba_activa, t.es_iluminacion_activa, t.es_buzzer_activo, t.es_bloqueo_tiempo, t.es_emergencia,
       it.cod_indicador_tanque,
       mb.cod_modo_operacion as cod_modo_bomba,
       mi.cod_modo_operacion as cod_modo_iluminacion,
       t.num_version_configuracion,
       cs.cod_calidad_lectura as cod_calidad_suelo,
       cd.cod_calidad_lectura as cod_calidad_distancia,
       cl.cod_calidad_lectura as cod_calidad_luz,
       ct.cod_calidad_lectura as cod_calidad_temperatura,
       ch.cod_calidad_lectura as cod_calidad_humedad_aire,
       t.num_version_esquema
  from core_schema.tbl_telemetria t
  join core_schema.tbl_dispositivo d       on d.id_dispositivo = t.id_dispositivo
  join core_schema.tbl_sesion_arranque s   on s.id_sesion_arranque = t.id_sesion_arranque
  join catalog_schema.tbl_tipo_adaptador ta on ta.id_tipo_adaptador = t.id_tipo_adaptador
  join catalog_schema.tbl_origen_fecha_medicion ofm on ofm.id_origen_fecha_medicion = t.id_origen_fecha_medicion
  join catalog_schema.tbl_calidad_lectura cs on cs.id_calidad_lectura = t.id_calidad_suelo
  join catalog_schema.tbl_calidad_lectura cd on cd.id_calidad_lectura = t.id_calidad_distancia
  join catalog_schema.tbl_calidad_lectura cl on cl.id_calidad_lectura = t.id_calidad_luz
  join catalog_schema.tbl_calidad_lectura ct on ct.id_calidad_lectura = t.id_calidad_temperatura
  join catalog_schema.tbl_calidad_lectura ch on ch.id_calidad_lectura = t.id_calidad_humedad_aire
  left join catalog_schema.tbl_indicador_tanque it on it.id_indicador_tanque = t.id_indicador_tanque
  left join catalog_schema.tbl_modo_operacion mb on mb.id_modo_operacion = t.id_modo_bomba
  left join catalog_schema.tbl_modo_operacion mi on mi.id_modo_operacion = t.id_modo_iluminacion;

create view semantic_schema.view_estado_dispositivo with (security_invoker = true) as
select e.id_dispositivo,
       d.cod_dispositivo,
       d.desc_nombre,
       d.es_simulado,
       ta.cod_tipo_adaptador,
       ec.cod_estado_conexion,
       e.desc_motivo_conexion,
       e.fecha_ultimo_mensaje,
       s.cod_sesion_arranque,
       e.num_orden_sesion,
       e.num_secuencia,
       e.fecha_medicion,
       e.fecha_recepcion,
       e.fecha_procesamiento,
       e.fecha_referencia,
       ofm.cod_origen_fecha_medicion,
       e.humedad_suelo, e.adc_suelo, e.adc_suelo_crudo,
       e.distancia_tanque_cm,
       e.iluminacion_pct, e.adc_luz, e.adc_luz_crudo,
       e.temperatura_ambiente, e.humedad_ambiente,
       e.es_bomba_activa, e.es_iluminacion_activa, e.es_buzzer_activo, e.es_bloqueo_tiempo, e.es_emergencia,
       it.cod_indicador_tanque,
       mb.cod_modo_operacion as cod_modo_bomba,
       mi.cod_modo_operacion as cod_modo_iluminacion,
       e.num_version_configuracion,
       cs.cod_calidad_lectura as cod_calidad_suelo,
       cd.cod_calidad_lectura as cod_calidad_distancia,
       cl.cod_calidad_lectura as cod_calidad_luz,
       ct.cod_calidad_lectura as cod_calidad_temperatura,
       ch.cod_calidad_lectura as cod_calidad_humedad_aire,
       e.fecha_actualizacion
  from core_schema.tbl_estado_actual e
  join core_schema.tbl_dispositivo d        on d.id_dispositivo = e.id_dispositivo
  join catalog_schema.tbl_tipo_adaptador ta on ta.id_tipo_adaptador = d.id_tipo_adaptador
  join catalog_schema.tbl_estado_conexion ec on ec.id_estado_conexion = e.id_estado_conexion
  left join core_schema.tbl_sesion_arranque s on s.id_sesion_arranque = e.id_sesion_arranque
  left join catalog_schema.tbl_origen_fecha_medicion ofm on ofm.id_origen_fecha_medicion = e.id_origen_fecha_medicion
  left join catalog_schema.tbl_indicador_tanque it on it.id_indicador_tanque = e.id_indicador_tanque
  left join catalog_schema.tbl_modo_operacion mb on mb.id_modo_operacion = e.id_modo_bomba
  left join catalog_schema.tbl_modo_operacion mi on mi.id_modo_operacion = e.id_modo_iluminacion
  left join catalog_schema.tbl_calidad_lectura cs on cs.id_calidad_lectura = e.id_calidad_suelo
  left join catalog_schema.tbl_calidad_lectura cd on cd.id_calidad_lectura = e.id_calidad_distancia
  left join catalog_schema.tbl_calidad_lectura cl on cl.id_calidad_lectura = e.id_calidad_luz
  left join catalog_schema.tbl_calidad_lectura ct on ct.id_calidad_lectura = e.id_calidad_temperatura
  left join catalog_schema.tbl_calidad_lectura ch on ch.id_calidad_lectura = e.id_calidad_humedad_aire;

-- Unión de los tres tipos de evento. id_evento (texto) es único entre tablas (ACT-/ALE-/SIS- + id);
-- id_evento_origen es el id numérico en su tabla de origen.
create view semantic_schema.view_evento_unificado with (security_invoker = true) as
select 'ACT-' || ea.id_evento_actuador::text as id_evento,
       ea.id_evento_actuador                 as id_evento_origen,
       ce.cod_categoria_evento,
       ea.id_dispositivo, d.cod_dispositivo,
       te.cod_tipo_evento,
       sv.cod_severidad,
       ea.desc_mensaje, ea.detalle,
       ea.fecha_evento, ea.fecha_recepcion, ea.fecha_procesamiento,
       ea.es_simulado, ta.cod_tipo_adaptador, ea.cod_dedup, ea.id_comando,
       tac.cod_tipo_actuador, ea.es_activo, mo.cod_modo_operacion,
       ea.duracion_s, ea.es_duracion_estimada,
       null::timestamptz as fecha_resolucion
  from core_schema.tbl_evento_actuador ea
  join core_schema.tbl_dispositivo d on d.id_dispositivo = ea.id_dispositivo
  join catalog_schema.tbl_tipo_evento te on te.id_tipo_evento = ea.id_tipo_evento
  join catalog_schema.tbl_categoria_evento ce on ce.id_categoria_evento = te.id_categoria_evento
  join catalog_schema.tbl_severidad sv on sv.id_severidad = te.id_severidad_defecto
  join catalog_schema.tbl_tipo_adaptador ta on ta.id_tipo_adaptador = ea.id_tipo_adaptador
  join catalog_schema.tbl_tipo_actuador tac on tac.id_tipo_actuador = ea.id_tipo_actuador
  left join catalog_schema.tbl_modo_operacion mo on mo.id_modo_operacion = ea.id_modo_operacion
union all
select 'ALE-' || a.id_alerta::text,
       a.id_alerta,
       ce.cod_categoria_evento,
       a.id_dispositivo, d.cod_dispositivo,
       te.cod_tipo_evento,
       sv.cod_severidad,
       a.desc_mensaje, a.detalle,
       a.fecha_evento, a.fecha_recepcion, a.fecha_procesamiento,
       a.es_simulado, ta.cod_tipo_adaptador, a.cod_dedup, a.id_comando,
       null::text, null::boolean, null::text,
       null::integer, null::boolean,
       a.fecha_resolucion
  from core_schema.tbl_alerta a
  join core_schema.tbl_dispositivo d on d.id_dispositivo = a.id_dispositivo
  join catalog_schema.tbl_tipo_evento te on te.id_tipo_evento = a.id_tipo_evento
  join catalog_schema.tbl_categoria_evento ce on ce.id_categoria_evento = te.id_categoria_evento
  join catalog_schema.tbl_severidad sv on sv.id_severidad = a.id_severidad
  join catalog_schema.tbl_tipo_adaptador ta on ta.id_tipo_adaptador = a.id_tipo_adaptador
union all
select 'SIS-' || es.id_evento_sistema::text,
       es.id_evento_sistema,
       ce.cod_categoria_evento,
       es.id_dispositivo, d.cod_dispositivo,
       te.cod_tipo_evento,
       sv.cod_severidad,
       es.desc_mensaje, es.detalle,
       es.fecha_evento, es.fecha_recepcion, es.fecha_procesamiento,
       es.es_simulado, ta.cod_tipo_adaptador, es.cod_dedup, null::uuid,
       null::text, null::boolean, null::text,
       null::integer, null::boolean,
       null::timestamptz
  from core_schema.tbl_evento_sistema es
  join core_schema.tbl_dispositivo d on d.id_dispositivo = es.id_dispositivo
  join catalog_schema.tbl_tipo_evento te on te.id_tipo_evento = es.id_tipo_evento
  join catalog_schema.tbl_categoria_evento ce on ce.id_categoria_evento = te.id_categoria_evento
  join catalog_schema.tbl_severidad sv on sv.id_severidad = es.id_severidad
  join catalog_schema.tbl_tipo_adaptador ta on ta.id_tipo_adaptador = es.id_tipo_adaptador;

create view semantic_schema.view_alerta_activa with (security_invoker = true) as
select *
  from semantic_schema.view_evento_unificado
 where cod_categoria_evento = 'ALERTA' and fecha_resolucion is null;

create view semantic_schema.view_comando_detalle with (security_invoker = true) as
select c.id_comando,
       c.id_dispositivo,
       d.cod_dispositivo,
       tc.cod_tipo_comando,
       c.es_activar,
       mo.cod_modo_operacion,
       case when c.es_activar is true then 'ON'
            when c.es_activar is false then 'OFF'
            else mo.cod_modo_operacion end as cod_valor_solicitado,
       c.duracion_s,
       ec.cod_estado_comando,
       mc.cod_motivo_comando,
       mc.desc_motivo_comando,
       oc.cod_origen_comando,
       c.desc_solicitante,
       c.id_usuario,
       c.es_simulado,
       c.fecha_creacion, c.fecha_reclamo, c.fecha_envio, c.fecha_expiracion, c.fecha_resolucion,
       u.desc_motivo_dispositivo,
       u.es_bomba_activa,
       u.es_iluminacion_activa,
       u.fecha_confirmacion
  from core_schema.tbl_comando c
  join core_schema.tbl_dispositivo d on d.id_dispositivo = c.id_dispositivo
  join catalog_schema.tbl_tipo_comando tc on tc.id_tipo_comando = c.id_tipo_comando
  join catalog_schema.tbl_estado_comando ec on ec.id_estado_comando = c.id_estado_comando
  join catalog_schema.tbl_origen_comando oc on oc.id_origen_comando = c.id_origen_comando
  left join catalog_schema.tbl_modo_operacion mo on mo.id_modo_operacion = c.id_modo_operacion
  left join catalog_schema.tbl_motivo_comando mc on mc.id_motivo_comando = c.id_motivo_comando
  left join lateral (
    select k.desc_motivo_dispositivo, k.es_bomba_activa, k.es_iluminacion_activa, k.fecha_confirmacion
      from core_schema.tbl_confirmacion_comando k
     where k.id_comando = c.id_comando
     order by k.fecha_confirmacion desc, k.id_confirmacion desc
     limit 1
  ) u on true;

create view semantic_schema.view_configuracion_detalle with (security_invoker = true) as
select cd.id_dispositivo,
       d.cod_dispositivo,
       cd.num_version_deseada,
       jsonb_build_object(
         'umbral_humedad_suelo_pct', vd.umbral_humedad_suelo_pct,
         'umbral_iluminacion_pct',   vd.umbral_iluminacion_pct,
         'duracion_manual_s',        vd.duracion_manual_s,
         'intervalo_telemetria_s',   vd.intervalo_telemetria_s) as valores_deseados,
       vd.desc_actor     as desc_actor_deseado,
       vd.fecha_creacion as fecha_version_deseada,
       cd.num_version_aplicada,
       case when va.id_configuracion_version is null then null else jsonb_build_object(
         'umbral_humedad_suelo_pct', va.umbral_humedad_suelo_pct,
         'umbral_iluminacion_pct',   va.umbral_iluminacion_pct,
         'duracion_manual_s',        va.duracion_manual_s,
         'intervalo_telemetria_s',   va.intervalo_telemetria_s) end as valores_aplicados,
       ec.cod_estado_configuracion,
       cd.desc_motivo_rechazo,
       cd.fecha_aplicacion,
       cd.fecha_actualizacion
  from core_schema.tbl_configuracion_dispositivo cd
  join core_schema.tbl_dispositivo d on d.id_dispositivo = cd.id_dispositivo
  join core_schema.tbl_configuracion_version vd
       on vd.id_dispositivo = cd.id_dispositivo and vd.num_version = cd.num_version_deseada
  left join core_schema.tbl_configuracion_version va
       on va.id_dispositivo = cd.id_dispositivo and va.num_version = cd.num_version_aplicada
  join catalog_schema.tbl_estado_configuracion ec on ec.id_estado_configuracion = cd.id_estado_configuracion;

create view semantic_schema.view_error_calidad_detalle with (security_invoker = true) as
select e.id_error_calidad,
       e.id_dispositivo,
       d.cod_dispositivo,
       te.cod_tipo_error_calidad,
       ts.cod_tipo_sensor,
       e.desc_detalle,
       e.valor_original,
       e.cod_dedup,
       e.es_simulado,
       e.fecha_deteccion
  from quality_schema.tbl_error_calidad e
  left join core_schema.tbl_dispositivo d on d.id_dispositivo = e.id_dispositivo
  join catalog_schema.tbl_tipo_error_calidad te on te.id_tipo_error_calidad = e.id_tipo_error_calidad
  left join catalog_schema.tbl_tipo_sensor ts on ts.id_tipo_sensor = e.id_tipo_sensor;
