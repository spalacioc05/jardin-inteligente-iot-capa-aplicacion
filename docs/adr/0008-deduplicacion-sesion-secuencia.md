# ADR-0008 — Deduplicación y orden por sesión de arranque + secuencia

**Estado:** aceptada

## Contexto
El `message_id` único no distingue un reintento de un reinicio del ESP32 (la secuencia vuelve a 0), ni
permite saber qué mensaje es más reciente cuando llegan desordenados (MQTT QoS 1, reintentos HTTP).

## Decisión
* Identidad del mensaje: `(id_dispositivo, id_sesion_arranque, num_secuencia)` con índice único
  `uq_telemetria_dedup`. `tbl_sesion_arranque.num_orden` es creciente por dispositivo.
* `tbl_estado_actual` sólo avanza si `(num_orden_sesion, num_secuencia)` es **estrictamente mayor**, en un
  único `UPDATE … WHERE` (atómico, sin carrera lectura-escritura). Lo demás se registra como
  `FUERA_DE_ORDEN`/`DUPLICADO` en `tbl_error_calidad`, con su crudo.
* Dispositivos que no envían `sesion_arranque`/`secuencia` (firmware legado): el adaptador sintetiza una
  sesión `adp-…` (`es_sintetica = true`) para que el resto del sistema vea un único formato.

## Consecuencias
(+) idempotencia real en reintentos y tras reinicios; estado actual correcto con desorden.
(−) los firmware sin secuencia dependen de la sesión sintética (menor garantía); documentado en `contracts/`.
