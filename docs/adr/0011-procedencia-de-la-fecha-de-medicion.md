# ADR-0011 — Procedencia de la fecha de medición (sin reloj UTC)

**Estado:** aceptada

## Contexto
`recorded_at` tenía por defecto la hora de recepción. Un ESP32 sin NTP (sin hora UTC fiable) habría
producido mediciones «fechadas» con la hora del servidor, indistinguibles de las medidas reales, y
una hora inverosímil (1970) habría contaminado las series y la retención.

## Decisión
* `fecha_medicion` es **nullable** y sólo se guarda cuando el dispositivo informa una hora UTC verosímil
  (con zona, ≥ 2020-01-01, ≤ 10 min en el futuro). El backend lo decide; un dispositivo no puede declarar
  fiable su propio reloj.
* `id_origen_fecha_medicion` (catálogo `tbl_origen_fecha_medicion`): `DISPOSITIVO_UTC`, `RECEPCION`,
  `RELOJ_NO_CONFIABLE`. Este último además genera un error de calidad `RELOJ_NO_CONFIABLE`.
* `fecha_referencia = coalesce(fecha_medicion, fecha_recepcion)` es el eje de orden, gráficos, retención e
  índices. Se nombra distinto a propósito: **no es una medición**.
* CHECK `chk_telemetria_origen_fecha`: origen 1 ⇔ `fecha_medicion` no nula y referencia = medición; en otro
  caso medición nula y referencia = recepción.
* UI/API/CSV muestran «Recibido …» (no «Medido …») cuando el origen no es `DISPOSITIVO_UTC`; el CSV deja
  `fecha_medicion_utc` vacío y añade `origen_fecha_medicion` y `fecha_referencia_utc`.
* El orden y la deduplicación **no dependen del reloj** (sesión de arranque + secuencia, ADR-0008).

## Consecuencias
(+) trazabilidad honesta del origen del tiempo; un reloj roto no corrompe series ni retención.
(−) consultas por «cuándo se midió» deben tolerar `NULL`; las duraciones derivadas son estimaciones.
