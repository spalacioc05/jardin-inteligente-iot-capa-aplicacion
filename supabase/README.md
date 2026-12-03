# Supabase · Jardín IoT (modelo de datos v2)

Especificación: [`docs/datos/diccionario-datos.md`](../docs/datos/diccionario-datos.md).

> Las migraciones 10 a 13 se aplicaron en Supabase local (PostgreSQL 15). Los ensayos de RLS usan usuarios y JWT de esa pila. Consulte el plan de publicación en el [informe de entrega](../docs/entrega-2026-12-03.md).

## Orden de migraciones (`supabase/migrations/`)

| # | Archivo | Contenido |
|---|---|---|
| 1 | `20261203000001_catalogos.sql` | esquemas lógicos + catálogos y sus datos iniciales (ids estables) |
| 2 | `20261203000002_nucleo.sql` | dispositivo, sesión de arranque, mensaje crudo, telemetría, estado actual, configuración versionada, comandos, eventos/alertas, auditoría, perfiles + triggers de integridad |
| 3 | `20261203000003_calidad_y_semantica.sql` | `tbl_error_calidad` y vistas `semantic_schema` (security_invoker) |
| 4 | `20261203000004_seguridad_rls.sql` | funciones de autorización, RLS forzada y políticas `pol_*` |
| 5 | `20261203000005_api_rpc.sql` | vistas y RPC de usuario en `api_schema` |
| 6 | `20261203000006_puente_y_retencion.sql` | RPC `fn_puente_*` (service_role) y `fn_depurar_datos` |
| 7 | `20261203000007_privilegios_y_realtime.sql` | revocación total + GRANT explícito, publicación Realtime |
| 8 | `20261203000008_inventario.sql` | inventario y componentes del montaje |
| 9 | `20261203000009_mantenimiento.sql` | bitácora de mantenimiento |
| 10 | `20261203000010_adaptador_serial_usb.sql` | adaptador USB serial en el catálogo de transportes |
| 11 | `20261203000011_mi_planta.sql` | catálogo botánico, perfil versionado y RPC de asignación |
| 12 | `20261203000012_capacidades_serial_y_asignacion.sql` | capacidades USB con vigencia, protección SQL del control y concurrencia de asignaciones |
| 13 | `20261203000013_salidas_reportadas.sql` | validación de estados reportados en histórico y estado actual del puente |

Los catálogos viven en la migración 1 (no en `seed.sql`), por lo que existen tras `db reset` y `db push`.
`seed.sql` no crea usuarios ni secretos (sólo un dispositivo simulado opcional con `app.seed_demo`).

## Cómo aplicarlas (lo hace la persona responsable del proyecto)

```bash
supabase link --project-ref "$JARDIN_SUPABASE_REF"
supabase db push --remote --dry-run    # muestra qué se aplicaría
supabase db push --remote              # aplica las migraciones autorizadas
```

Después: invitar usuarios desde el panel (el registro abierto está desactivado), promover al primer
administrador y crear membresías (ver comentarios de `seed.sql`).
**Dashboard → Settings → API → Exposed schemas: dejar sólo `api_schema`** (el `config.toml` lo hace en local;
en un proyecto alojado debe configurarse manualmente).

## Seguridad

* `anon` no tiene ningún acceso. `authenticated` sólo lee (RLS) y ejecuta las `fn_*` de usuario.
* `core_schema`, `raw_schema`, `catalog_schema`, `quality_schema` y `semantic_schema` no se exponen por PostgREST.
  Excepción de privilegio documentada: `authenticated` tiene `SELECT` (filtrado por RLS) sobre las tablas que
  leen las vistas `security_invoker` y sobre las tres tablas publicadas en Realtime.
* `raw_schema.tbl_mensaje_crudo`: RLS forzada, sin políticas ni GRANT.
* El puente usa la clave **secreta** (`service_role`) sólo desde el backend, por variable de entorno
  (`SUPABASE_SECRET_KEY`). El navegador usa únicamente la clave pública.
