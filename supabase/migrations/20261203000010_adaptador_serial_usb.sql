-- =============================================================================
-- Jardín IoT · Modelo de datos v2 · 10 · Adaptador USB serial
-- Migración ADITIVA: no modifica ni recrea ningún objeto de las migraciones 1–9.
--   · catalog_schema.tbl_tipo_adaptador  agrega el tipo 'serial_usb' (id 6): ESP32 conectada por cable USB al
--     equipo que ejecuta el backend. Es un dispositivo REAL de sólo lectura (el firmware transmite; no recibe órdenes).
-- NO ejecutada en Supabase Cloud: requiere autorización explícita (ver README).
-- =============================================================================
insert into catalog_schema.tbl_tipo_adaptador (id_tipo_adaptador, cod_tipo_adaptador, desc_tipo_adaptador) values
  (6, 'serial_usb', 'USB serial (sólo lectura: el firmware transmite, no recibe órdenes)');
