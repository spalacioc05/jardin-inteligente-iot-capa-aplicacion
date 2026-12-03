-- =============================================================================
-- Seed: SIN usuarios, contraseñas ni claves. Los catálogos NO se siembran aquí: viven en la
-- migración 20261203000001_catalogos.sql (existen tras `supabase db reset` y `supabase db push`).
--
-- Primer administrador (ejecutar manualmente en el SQL Editor tras invitar al usuario):
--   update core_schema.tbl_perfil set id_rol = 1 where id_perfil = '<uuid-del-usuario>';
-- Membresías por dispositivo (id_rol: 1 admin · 2 operator · 3 viewer):
--   insert into core_schema.tbl_membresia_dispositivo (id_perfil, id_dispositivo, id_rol)
--   select '<uuid-del-usuario>', d.id_dispositivo, 2
--     from core_schema.tbl_dispositivo d where d.cod_dispositivo = 'ESP32_Jardin_Nodo1';
-- Los dispositivos los registra el puente (api_schema.fn_puente_registrar_dispositivo) al sincronizar.
-- =============================================================================

-- Registro opcional del dispositivo SIMULADO, sólo si se activa explícitamente:
--   set app.seed_demo = 'on';   (en la misma sesión, antes de ejecutar este archivo)
do $$
begin
  if coalesce(current_setting('app.seed_demo', true), 'off') = 'on' then
    insert into core_schema.tbl_dispositivo
      (cod_dispositivo, desc_nombre, desc_dispositivo, id_tipo_adaptador, es_simulado)
    values ('SIM_Jardin_Nodo1', 'Simulador · Jardín (SIMULADO)',
            'Dispositivo simulado. Sus datos nunca son evidencia experimental.', 1, true)
    on conflict (cod_dispositivo) do nothing;
  end if;
end $$;
