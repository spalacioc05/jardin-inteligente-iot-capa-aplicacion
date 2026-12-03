# ADR-0007 — Modelo de datos por capas con catálogos relacionales

**Estado:** aceptada · **Contexto:** refactor de la arquitectura de datos (Fundamentals of Data Engineering; Data Engineering Cookbook).

## Contexto
La primera versión guardaba eventos, telemetría y estados con textos libres (`'ONLINE'`, `'PENDIENTE'`…),
sin separar el mensaje original del dato normalizado, y sin garantías de integridad entre dispositivo
real y simulado.

## Decisión
* Capas: **crudo** (`raw_schema`, inmutable, sólo evidencia) → **catálogos** → **núcleo normalizado**
  (`core_schema`) → **calidad** (`quality_schema`) → **semántica** (`semantic_schema`, vistas) → `api_schema`.
* Toda lista cerrada del negocio es una tabla de catálogo con `id smallint` estable, `cod_*` y `desc_*`;
  los booleanos permanecen `BOOLEAN` (sin catálogos artificiales).
* Tres fechas separadas: `fecha_medicion` (dispositivo), `fecha_recepcion`, `fecha_procesamiento`.
* Valores inválidos se guardan `NULL` + error de calidad; nunca 0.
* SQLite no tiene esquemas: usa los mismos nombres de objeto; el mapeo lógico está en el diccionario.

## Consecuencias
(+) integridad referencial, auditoría y trazabilidad; consultas por vistas estables.
(−) más tablas y JOINs; mitigado con vistas y con los índices `idx_*` sobre claves compuestas.
