# Contrato del puente local → Supabase

El backend local (FastAPI) **sólo hace llamadas salientes HTTPS** a PostgREST de Supabase con la
clave secreta (`SUPABASE_SECRET_KEY`, jamás en el frontend ni en git). Sólo se invocan funciones del
`api_schema` restringidas a `service_role`; las tablas internas (`raw_schema`, `core_schema`, …) no
están expuestas. Todas las funciones son **idempotentes** (claves de deduplicación únicas).

| Función | Parámetros | Efecto |
|---|---|---|
| `fn_puente_registrar_dispositivo` | `p_cod_dispositivo, p_desc_nombre, p_cod_tipo_adaptador, p_es_simulado` | alta/actualización (nunca cambia `es_simulado`) |
| `fn_puente_ingestar_telemetria` | `p_filas jsonb[]` | sesión de arranque + mensaje crudo + telemetría, dedup por (dispositivo, sesión, secuencia) |
| `fn_puente_ingestar_eventos` | `p_filas jsonb[]` | enruta a actuador / alerta / sistema; cierra alertas al recuperarse |
| `fn_puente_ingestar_errores_calidad` | `p_filas jsonb[]` | incidencias de calidad (valor original conservado) |
| `fn_puente_actualizar_estado_actual` | `p_cod_dispositivo, p_telemetria, p_cod_estado_conexion, p_fecha_ultimo_mensaje, p_desc_motivo_conexion` | instantánea; **no retrocede** (orden de sesión + secuencia) |
| `fn_puente_expirar_comandos` | — | marca `EXPIRADO` las órdenes vencidas |
| `fn_puente_reclamar_comandos` | `p_cods_dispositivo text[], p_limite` | reclamo atómico (`FOR UPDATE SKIP LOCKED`) de órdenes `cloud` pendientes |
| `fn_puente_reportar_comandos` | `p_filas jsonb[]` | resultado de órdenes (la confirmación del dispositivo precede a `CONFIRMADO`) |
| `fn_puente_sincronizar_configuracion` | `p_cod_dispositivo, p_valores_deseados, p_fecha_deseada, p_desc_actor, p_valores_aplicados, p_cod_estado_aplicado, p_fecha_aplicacion` | última escritura gana (por fecha); responde `{desired, version, updated_by, newer_than_local}` |
| `fn_depurar_datos` | `p_dias_telemetria, p_dias_crudo, p_dias_eventos` | retención |

## Confirmación por fila (obligatoria)

Las funciones de ingesta (`fn_puente_ingestar_telemetria`, `_eventos`, `_errores_calidad`, `fn_puente_reportar_comandos`)
procesan cada fila en su propia subtransacción y responden **un resultado por fila**:

```json
{"insertadas": 2, "duplicadas": 1, "rechazadas": 1, "errores": ["P0422:…"],
 "resultados": [{"i": 0, "estado": "insertada"}, {"i": 1, "estado": "duplicada"},
                {"i": 2, "estado": "rechazada", "error": "P0422:SECUENCIA_O_FECHA_INVALIDA"}, …]}
```

El puente sólo retira de la cola (*outbox*) las filas `insertada`/`duplicada` (la nube ya las tiene).
Las `rechazada` se reprograman con retroceso exponencial y, tras 5 intentos, quedan `muerto` con su error
(sólo se registran códigos SQLSTATE y recuentos, no el contenido). Una respuesta que no traiga exactamente un
resultado coherente por fila (p. ej. un número, un arreglo incompleto, índices repetidos o totales que no
cuadran) **no confirma nada**: un lote ambiguo se reintenta fila por fila. Filas repetidas dentro de un lote se
deduplican por su clave antes de enviarse.

## Cabeceras

`apikey` siempre. Con claves nuevas `sb_secret_…` (no son JWT) **sólo** `apikey`; con la clave heredada
`service_role` (JWT `eyJ…`) además `Authorization: Bearer <misma clave>`. Cada llamada declara el esquema con
`Content-Profile: api_schema` y `Accept-Profile: api_schema` (PostgREST las usa para POST/RPC y GET, respectivamente).

## Fecha de medición

`recorded_at` puede faltar o ser `null`: significa «el dispositivo no informó una hora UTC fiable». Viaja
con `timestamp_source` (`DISPOSITIVO_UTC` | `RECEPCION` | `RELOJ_NO_CONFIABLE`); la función SQL rechaza una fila
cuyo origen y fecha sean incoherentes y guarda `fecha_referencia = coalesce(recorded_at, received_at)`.

## Filas (vocabulario del dispositivo; la función SQL resuelve los catálogos por `cod_*`)

* **Telemetría**: la del contrato (`device_id`, `sesion_arranque`, `secuencia`, `recorded_at`,
  `received_at`, `processed_at`, mediciones, `bomba`…, `calidad{sensor: OK|INVALIDA|SIN_DATO}`,
  `source`, `simulated`) + `payload_crudo` (mensaje original).
* **Evento**: [event.schema.json](event.schema.json) + `cod_dedup`; para eventos de actuador
  `actuador`, `activo`, `modo`, `duracion_s`, `duracion_estimada`; `id_comando` si aplica.
* **Error de calidad**: `{device_id, tipo, sensor?, detalle, valor_original?, cod_dedup, simulated, detected_at}`.
* **Resultado de orden**: `{id, state, reason?, bomba?, iluminacion?, acked_at?}`.

Los datos simulados sólo se sincronizan con `CLOUD_SYNC_SIMULATED=true` y siempre viajan con
`simulated: true`.
