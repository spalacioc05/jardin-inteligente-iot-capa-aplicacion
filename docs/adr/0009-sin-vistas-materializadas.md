# ADR-0009 — No crear vistas materializadas por ahora

**Estado:** aceptada (revisable)

## Contexto
La guía de nomenclatura prevé `mv_*`. El volumen esperado es de ≈ 8 640 filas/día/dispositivo
(un mensaje cada 10 s), y las agregaciones por rango usan `idx_telemetria_dispositivo_fecha`.

## Decisión
No crear vistas materializadas: añadirían refresco, almacenamiento y un caso de consistencia sin una
necesidad medida. Las agregaciones se calculan bajo demanda (`fn_agregar_telemetria` / `analytics.py`).

## Cuándo revisar
Si la consulta de 30 días supera el presupuesto de latencia del escenario de calidad o hay muchos
dispositivos: `mv_telemetria_hora` refrescada con `pg_cron` (disponible en Supabase free) y `REFRESH … CONCURRENTLY`.
