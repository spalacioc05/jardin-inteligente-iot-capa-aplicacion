# ADR-0010 — Funciones SQL (RPC) con `api_schema` en lugar de Edge Functions

**Estado:** aceptada

## Decisión
La lógica que debe ser atómica y cercana a los datos (solicitar comando, aplicar configuración,
ingesta idempotente del puente, agregación) se implementa como funciones `fn_*` en PostgreSQL.
Sólo `api_schema` se expone a PostgREST; `raw_schema`, `core_schema`, `catalog_schema`,
`quality_schema` y `semantic_schema` quedan privados. Las funciones del puente son exclusivas de `service_role`
(`REVOKE ALL … FROM PUBLIC, anon, authenticated`); las de usuario usan `SECURITY INVOKER`/`DEFINER` con
`search_path = ''` y validan membresía y rol.

## Por qué no Edge Functions
Una herramienta adicional (Deno, despliegue y cuotas propias) sin ventaja aquí: la regla de negocio
vive junto a las restricciones y las pruebas SQL; el ESP32 sigue siendo la autoridad final.

## Consecuencias
(−) lógica en SQL requiere pruebas contra PostgreSQL real, **que aún no se han ejecutado** (ver README de `supabase/`).
