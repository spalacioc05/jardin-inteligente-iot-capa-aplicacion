# Modo cloud: pasos externos (los realiza la persona responsable)

Los procedimientos actualizados y el estado de validación local están en el [informe de entrega](../entrega-2026-12-03.md).

## Supabase
1. Crear un proyecto (plan gratuito basta). Anotar `Project URL` y las claves (**publishable** y **secret**).
2. Aplicar las migraciones: `supabase link --project-ref <ref>` y `supabase db push --remote`
   (ver [`supabase/README.md`](../../supabase/README.md)). **Probar antes en local** (`supabase start`, `supabase migration up`, `supabase db lint`).
3. *Settings → API → Exposed schemas*: dejar **sólo `api_schema`**.
4. *Authentication*: desactivar registro abierto; invitar usuarios; promover al primer admin y crear membresías.
5. Confirmar que las tablas de `tbl_estado_actual`, `tbl_comando`, `tbl_alerta` están en la publicación Realtime.
6. Programar `fn_depurar_datos` (p. ej. `pg_cron`) para la retención.

## Backend (puente)
En `.env` local: `CLOUD_SYNC_ENABLED=true`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY`. La clave secreta **nunca** va en el frontend.
Los datos del simulador sólo se sincronizan con `CLOUD_SYNC_SIMULATED=true` y quedan etiquetados.

## Cloudflare Pages
* Build: `npm ci && npm run build`, directorio raíz `frontend`, salida `dist`.
* Variables (públicas): `VITE_DATA_SOURCE=cloud`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`.
* `public/_redirects` ya contiene el *fallback* de SPA y `public/_headers` las cabeceras básicas.
* En Supabase *Authentication → URL configuration*: añadir el dominio de Pages a las URL permitidas.
