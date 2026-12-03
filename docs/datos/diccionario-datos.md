# Diccionario de datos — Jardín IoT (capa de aplicación)

Versión del modelo: **2** · Aplica por igual a SQLite local (`backend/migrations`) y a Supabase PostgreSQL
(`supabase/migrations`). Principios: *Fundamentals of Data Engineering* (Reis & Housley) y
*Data Engineering Cookbook* (Kretz): modelado en capas, normalización (3FN) con desnormalizaciones
explícitas y justificadas, integridad referencial, idempotencia, calidad medible, mínimo privilegio,
evolución de esquemas versionada y trazabilidad.

> Estado: las migraciones de Supabase **no se han ejecutado contra ninguna base remota**. Se validan
> con `supabase db lint`/`db reset` cuando la persona responsable las aplique.

## 1. Nomenclatura

| Objeto | Prefijo / patrón | Ejemplo |
|---|---|---|
| Tabla | `tbl_<nombre>` (español, singular) | `tbl_telemetria` |
| Vista / vista materializada | `view_<nombre>` / `mv_<nombre>` | `view_estado_dispositivo` |
| PK y FK | `id_<entidad>` (la FK conserva el nombre de la PK referenciada) | `id_dispositivo` |
| Códigos de catálogo / claves naturales | `cod_<nombre>` | `cod_estado_comando` |
| Descripciones | `desc_<nombre>` | `desc_motivo_comando` |
| Fechas y marcas de tiempo (UTC) | `fecha_<nombre>` | `fecha_medicion` |
| Booleanos | `es_<condición>` (sin catálogo artificial) | `es_simulado` |
| Índices | `idx_<tabla>_<campos>` | `idx_telemetria_dispositivo_fecha` |
| Restricciones | `pk_`, `fk_`, `uq_`, `chk_` | `uq_telemetria_dedup` |
| Funciones / triggers / políticas | `fn_`, `trg_`, `pol_` | `fn_solicitar_comando` |

`snake_case`, sin tildes ni caracteres especiales. Las columnas de medición conservan el nombre del
contrato de dispositivo (`humedad_suelo`, `distancia_tanque_cm`, …) porque son el vocabulario del
firmware y del frontend; el resto de objetos sigue el estándar anterior.

## 2. Esquemas lógicos

| Esquema (PostgreSQL) | Propósito | Contenido |
|---|---|---|
| `raw_schema` | Mensajes originales, inmutables | `tbl_mensaje_crudo` |
| `catalog_schema` | Listas finitas de dominio | `tbl_*` de catálogo (§4) |
| `core_schema` | Modelo operativo normalizado | dispositivos, sesiones, telemetría, estado, configuración, comandos, eventos, alertas, auditoría, perfiles |
| `quality_schema` | Errores de calidad y resúmenes | `tbl_error_calidad`, `view_calidad_resumen` |
| `semantic_schema` | Vistas de consumo (denormalizadas, sólo lectura) | `view_*` |
| `api_schema` | **Única** superficie expuesta por PostgREST/Supabase | vistas `security_invoker` y funciones `fn_*` RPC |

SQLite no tiene esquemas: usa los mismos nombres de objeto (únicos en todo el modelo), por lo que
las consultas son portables. Los objetos de `api_schema` sólo existen en PostgreSQL.

Exposición: `supabase/config.toml` expone **sólo** `api_schema`. `anon` no tiene acceso a nada.
`authenticated` sólo recibe `SELECT` sobre vistas de `api_schema`, `EXECUTE` sobre las funciones
`fn_*` de usuario y `SELECT` (filtrado por RLS) sobre las pocas tablas publicadas en Realtime.
Las funciones `fn_puente_*` y `fn_depurar_datos` son exclusivas de `service_role`.

## 3. Capas de datos y flujo

```
dispositivo/adaptador ──► raw_schema.tbl_mensaje_crudo   (inmutable, fecha_recepcion)
                       └─► validación ──► core_schema.tbl_telemetria        (normalizada, dedup)
                                     ├─► core_schema.tbl_estado_actual      (sólo avanza)
                                     ├─► core_schema.tbl_evento_actuador / tbl_alerta / tbl_evento_sistema
                                     └─► quality_schema.tbl_error_calidad   (lecturas descartadas, duplicados…)
app ─► core_schema.tbl_comando ─► (dispositivo) ─► tbl_confirmacion_comando
app ─► core_schema.tbl_configuracion_version (inmutable) ─► tbl_configuracion_dispositivo (deseada vs aplicada)
```

Tres instantes por medición, **siempre separados**: `fecha_medicion` (reloj del dispositivo),
`fecha_recepcion` (cuando el backend recibe el mensaje) y `fecha_procesamiento` (cuando se persiste
el registro normalizado), más `fecha_referencia` y `id_origen_fecha_medicion` (ver abajo).

**Calidad del timestamp.** `fecha_medicion` sólo existe si el dispositivo informó una hora **UTC
verosímil** (con zona; ≥ 2020-01-01; no más de 10 min en el futuro). Un ESP32 sin NTP no la tiene: en
ese caso `fecha_medicion = NULL` — **la recepción jamás se guarda ni se presenta como medición** — y
`id_origen_fecha_medicion` explica por qué (catálogo `tbl_origen_fecha_medicion`):
`DISPOSITIVO_UTC` (1) · `RECEPCION` (2, no informó hora) · `RELOJ_NO_CONFIABLE` (3, hora inverosímil o sin
zona; además se registra un error de calidad `RELOJ_NO_CONFIABLE`). `fecha_referencia` = medición si
existe, si no recepción: es el eje de orden, gráficos, retención y consultas, **no** una medición.
Un dispositivo no puede declarar fiable su propio reloj: el origen lo decide el backend. El CHECK
`chk_telemetria_origen_fecha` impide la combinación incoherente. Las duraciones derivadas de marcas de
tiempo (p. ej. tiempo de bomba) son siempre estimaciones y sus eventos llevan `origen_fecha` si no
proceden de un reloj del dispositivo.

## 4. Catálogos (`catalog_schema`)

Estructura común: `id_<catalogo> smallint PK`, `cod_<catalogo> text UNIQUE NOT NULL`,
`desc_<catalogo> text NOT NULL`, `es_activo boolean NOT NULL DEFAULT true`.
**Los identificadores son estables y nunca se renumeran** (los `CHECK` y el código Python dependen
de ellos; una prueba valida que los enums de Python coinciden con los catálogos sembrados).

| Tabla | Códigos (id → cod) |
|---|---|
| `tbl_tipo_adaptador` | 1 simulator · 2 http · 3 mqtt · 4 rainmaker · 5 none |
| `tbl_estado_conexion` | 1 ONLINE · 2 OFFLINE · 3 UNKNOWN |
| `tbl_calidad_lectura` | 1 OK · 2 INVALIDA · 3 SIN_DATO |
| `tbl_indicador_tanque` | 1 VERDE · 2 AMARILLO · 3 ROJO |
| `tbl_modo_operacion` | 1 AUTO · 2 MANUAL |
| `tbl_tipo_comando` | 1 RIEGO_MANUAL · 2 ILUMINACION_MANUAL · 3 MODO_BOMBA · 4 MODO_ILUMINACION |
| `tbl_estado_comando` | 1 PENDIENTE · 2 ENVIADO · 3 CONFIRMADO · 4 RECHAZADO · 5 EXPIRADO · 6 FALLIDO (+ `es_terminal boolean`) |
| `tbl_motivo_comando` | 1 NIVEL_TANQUE_INSUFICIENTE · 2 EMERGENCIA_TANQUE · 3 SENSOR_DISTANCIA_INVALIDO · 4 SENSOR_SUELO_INVALIDO · 5 SUELO_HUMEDO · 6 REPOSO_OBLIGATORIO · 7 BOMBA_YA_ACTIVA · 8 MODO_AUTOMATICO_ACTIVO · 9 DURACION_INVALIDA · 10 COMANDO_EXPIRADO · 11 COMANDO_DUPLICADO · 12 DISPOSITIVO_DESCONECTADO · 13 ESTADO_DESCONOCIDO · 14 COMANDO_NO_SOPORTADO · 15 CONFIGURACION_INVALIDA · 16 ERROR_DE_ENVIO · 17 SIN_CONFIRMACION (`desc_` = texto en español de `REASON_TEXT`) |
| `tbl_severidad` | 1 info · 2 warning · 3 critical |
| `tbl_categoria_evento` | 1 ACTUADOR · 2 ALERTA · 3 SISTEMA |
| `tbl_tipo_evento` (+ `id_categoria_evento` FK, `id_severidad_defecto` FK) | ACTUADOR: 1 PUMP_START · 2 PUMP_STOP · 3 LIGHT_ON · 4 LIGHT_OFF · 5 MODE_CHANGE — ALERTA: 6 TANK_EMERGENCY · 7 TANK_WARNING · 8 SENSOR_FAILURE · 9 DEVICE_OFFLINE · 10 COMMAND_REJECTED · 11 SAFETY_BLOCK · 12 SAFETY_INCONSISTENCY — SISTEMA: 13 TANK_NORMAL · 14 SENSOR_RECOVERED · 15 DEVICE_ONLINE · 16 CONFIG_CHANGE · 17 CONFIG_APPLIED · 18 SYSTEM |
| `tbl_rol` (+ `num_nivel smallint`) | 1 admin (3) · 2 operator (2) · 3 viewer (1) |
| `tbl_estado_configuracion` | 1 CONFIRMADA · 2 PENDIENTE · 3 RECHAZADA · 4 SIN_CONFIRMAR |
| `tbl_origen_comando` | 1 local · 2 cloud |
| `tbl_tipo_sensor` (+ `id_unidad_medida` FK) | 1 suelo · 2 distancia · 3 luz · 4 temperatura · 5 humedad_aire |
| `tbl_unidad_medida` (+ `desc_simbolo`) | 1 PORCENTAJE (%) · 2 CENTIMETRO (cm) · 3 GRADO_CELSIUS (°C) · 4 CONTEO_ADC · 5 SEGUNDO (s) · 6 LITRO_POR_HORA (L/h) |
| `tbl_modo_gpio` | 1 ENTRADA_ANALOGICA · 2 ENTRADA_DIGITAL · 3 SALIDA_DIGITAL · 4 SALIDA_PWM |
| `tbl_origen_fecha_medicion` | 1 DISPOSITIVO_UTC · 2 RECEPCION · 3 RELOJ_NO_CONFIABLE |
| `tbl_tipo_actuador` | 1 bomba · 2 iluminacion · 3 buzzer |
| `tbl_tipo_mensaje` | 1 telemetria · 2 evento · 3 confirmacion_comando · 4 estado_configuracion |
| `tbl_estado_mensaje` | 1 PROCESADO · 2 DUPLICADO · 3 RECHAZADO |
| `tbl_tipo_error_calidad` | 1 FUERA_DE_RANGO · 2 SENSOR_FALLO · 3 ESQUEMA_INVALIDO · 4 DUPLICADO · 5 FUERA_DE_ORDEN · 6 DISPOSITIVO_NO_REGISTRADO · 7 RELOJ_NO_CONFIABLE |
| `tbl_tipo_accion_auditoria` | 1 command.request · 2 command.blocked · 3 config.update · 4 adapter.switch · 5 simulator.scenario · 6 simulator.fault |

No existen catálogos para valores booleanos (`es_simulado`, `es_bomba_activa`, …).

## 5. Tablas

Tipos PostgreSQL / SQLite: identificadores `bigint GENERATED ALWAYS AS IDENTITY` / `INTEGER`;
`id_comando` y `id_perfil` son `uuid` / `TEXT`; fechas `timestamptz` / `DATETIME` (siempre UTC);
payloads `jsonb` / `JSON`. Todas las FK de catálogo son `NOT NULL` salvo que se indique.

### 5.1 `raw_schema.tbl_mensaje_crudo` — mensajes originales (inmutable)

| Columna | Descripción |
|---|---|
| `id_mensaje_crudo` PK | |
| `id_dispositivo` FK NULL | `NULL` si el dispositivo declarado no está registrado |
| `cod_dispositivo_declarado` | identificador tal como llegó |
| `id_tipo_mensaje` FK | catálogo |
| `id_tipo_adaptador` FK | canal por el que llegó |
| `id_estado_mensaje` FK | resultado del procesamiento (fijado al insertar; la fila nunca se actualiza) |
| `es_simulado` | |
| `cod_sesion_arranque` NULL, `num_secuencia` NULL | tal como llegaron (si existían) |
| `payload` | JSON original sin transformar |
| `fecha_recepcion` | |
| `fecha_procesamiento` | |

`chk_mensaje_crudo_simulado` + FK compuesta `(id_dispositivo, es_simulado) → tbl_dispositivo`.
Índice `idx_mensaje_crudo_dispositivo_fecha`. Retención corta (`RAW_RETENTION_DAYS`, 3 por defecto).
Trigger `trg_mensaje_crudo_inmutable` impide `UPDATE`.
**Muestreo documentado:** sólo se conserva el crudo de los mensajes que se persisten (consolidación
1 fila/10 s o cambio de estado), de los rechazados y de los duplicados; los mensajes descartados por
consolidación no generan fila (volumen: ≤ 8 640 filas/día por dispositivo).

### 5.2 `core_schema.tbl_dispositivo`

`id_dispositivo` PK · `cod_dispositivo` UNIQUE (p. ej. `ESP32_Jardin_Nodo1`; es el `device_id` del
contrato) · `desc_nombre` · `desc_dispositivo` NULL · `id_tipo_adaptador` FK · `es_simulado` ·
`fecha_creacion` · `fecha_actualizacion`.
`uq_dispositivo_simulado (id_dispositivo, es_simulado)` permite la **FK compuesta** que obliga a
que todo hecho (telemetría, crudo, comando, evento) lleve la misma marca real/simulada que su
dispositivo. Un dispositivo simulado jamás comparte `id_dispositivo` con uno real.

### 5.3 `core_schema.tbl_sesion_arranque`

Una fila por arranque del dispositivo (o del adaptador, cuando éste debe sintetizarla).

`id_sesion_arranque` PK · `id_dispositivo` FK · `cod_sesion_arranque` (identificador del arranque
enviado por el firmware, p. ej. `boot_7f3a`) · `num_orden` (1, 2, 3 … por dispositivo, asignado en el
orden en que el backend ve las sesiones) · `es_sintetica` (la generó el adaptador porque el
dispositivo no envía sesión) · `fecha_primer_mensaje` · `fecha_ultimo_mensaje`.
`uq_sesion_dispositivo_cod (id_dispositivo, cod_sesion_arranque)`, `uq_sesion_dispositivo_orden (id_dispositivo, num_orden)`.

### 5.4 `core_schema.tbl_telemetria` — telemetría normalizada

| Columna | Notas |
|---|---|
| `id_telemetria` PK | |
| `id_dispositivo` FK, `id_sesion_arranque` FK, `num_secuencia` (≥ 0) | **`uq_telemetria_dedup (id_dispositivo, id_sesion_arranque, num_secuencia)`** = deduplicación |
| `id_mensaje_crudo` FK NULL | `ON DELETE SET NULL` (el crudo caduca antes) |
| `id_tipo_adaptador` FK, `es_simulado` | FK compuesta con `tbl_dispositivo` |
| `fecha_medicion` NULL, `fecha_recepcion`, `fecha_procesamiento` | `fecha_medicion` sólo con hora UTC fiable del dispositivo |
| `fecha_referencia`, `id_origen_fecha_medicion` FK | medición si existe, si no recepción; origen en `tbl_origen_fecha_medicion` (`chk_telemetria_origen_fecha`) |
| `humedad_suelo` (0–100), `adc_suelo`, `adc_suelo_crudo` (0–4095) | `NULL` = lectura inválida o ausente. **Nunca 0 artificial** |
| `distancia_tanque_cm` (2–400) | idem |
| `iluminacion_pct` (0–100), `adc_luz`, `adc_luz_crudo` | |
| `temperatura_ambiente` (−40–125), `humedad_ambiente` (0–100) | |
| `es_bomba_activa`, `es_iluminacion_activa`, `es_buzzer_activo`, `es_bloqueo_tiempo` | NOT NULL |
| `es_emergencia` | NULL = desconocido |
| `id_indicador_tanque` FK NULL, `id_modo_bomba` FK NULL, `id_modo_iluminacion` FK NULL | |
| `num_version_configuracion` NULL (≥ 0) | versión de configuración que el dispositivo declara aplicada |
| `id_calidad_suelo`, `id_calidad_distancia`, `id_calidad_luz`, `id_calidad_temperatura`, `id_calidad_humedad_aire` | FK → `tbl_calidad_lectura`, una por sensor físico |
| `num_version_esquema` | versión del contrato recibido |

`chk_telemetria_<medida>_rango` por cada medición; `chk_telemetria_calidad_<sensor>`: si la medición
no es `NULL`, su calidad es `OK` (id 1). Índice `idx_telemetria_dispositivo_fecha (id_dispositivo, fecha_referencia DESC)`.
Retención `RETENTION_DAYS` (30). Datos consolidados: 1 fila/10 s o ante cambio de estado.

### 5.5 `core_schema.tbl_estado_actual` — último estado conocido (1 fila por dispositivo)

Instantánea tipada del **último mensaje aceptado** (no un puntero a `tbl_telemetria`: la telemetría se
consolida a 1 fila/10 s, pero el estado actual debe reflejar siempre el mensaje más reciente).

`id_dispositivo` PK/FK · `id_sesion_arranque` FK NULL · `num_orden_sesion` NULL · `num_secuencia` NULL ·
`fecha_medicion` NULL · `fecha_recepcion` NULL · `fecha_procesamiento` NULL ·
**las mismas columnas de medición, actuadores, indicador, modos, versión de configuración y las cinco
`id_calidad_*` que `tbl_telemetria`** (todas NULL mientras no haya mensajes; mismos `chk_`) ·
`fecha_ultimo_mensaje` NULL · `id_estado_conexion` FK · `desc_motivo_conexion` NULL · `fecha_actualizacion`.
(En el modelo SQLAlchemy ambas tablas comparten un mixin de columnas de medición.)

**Orden y mensajes tardíos:** la instantánea sólo avanza cuando
`(num_orden_sesion, num_secuencia)` del mensaje es **estrictamente mayor** que el almacenado
(comparación de tupla, ejecutada en el propio `UPDATE … WHERE`, por lo que es atómica). Un mensaje
fuera de orden se persiste en `tbl_telemetria` (si corresponde), registra un `FUERA_DE_ORDEN` en
`tbl_error_calidad` y **no** reemplaza el estado más reciente; sí puede actualizar
`fecha_ultimo_mensaje`/conexión.

### 5.6 Configuración versionada

`core_schema.tbl_configuracion_version` (**inmutable**, `trg_configuracion_version_inmutable`):
`id_configuracion_version` PK · `id_dispositivo` FK · `num_version` (≥ 0; la versión 0 son los valores de fábrica que reporta el dispositivo antes de recibir configuración; las deseadas empiezan en 1) ·
`umbral_humedad_suelo_pct` (0–100) · `umbral_iluminacion_pct` (0–100) · `duracion_manual_s` (1–30) ·
`intervalo_telemetria_s` (2–300) · `desc_actor` · `id_origen_comando` FK · `fecha_creacion`.
`uq_configuracion_version (id_dispositivo, num_version)`.

`core_schema.tbl_configuracion_dispositivo` (1 fila/dispositivo; **deseada vs aplicada**):
`id_dispositivo` PK/FK · `num_version_deseada` · `num_version_aplicada` NULL ·
FK compuestas `(id_dispositivo, num_version_deseada)` y `(id_dispositivo, num_version_aplicada)` →
`tbl_configuracion_version` · `id_estado_configuracion` FK · `desc_motivo_rechazo` NULL ·
`fecha_aplicacion` NULL · `fecha_actualizacion`.
Los valores aplicados son los de la versión aplicada (no hay copia). Los límites críticos de
seguridad (30 s, 5 s de reposo, 2/4/5 cm, 400 cm) **no son columnas configurables**.

### 5.7 Comandos

`core_schema.tbl_comando`: `id_comando` PK (uuid/UUID-texto, **generado por el cliente → idempotencia**) ·
`id_dispositivo` FK · `id_tipo_comando` FK · `es_activar` NULL (ON/OFF) · `id_modo_operacion` FK NULL
(AUTO/MANUAL) · `duracion_s` NULL · `id_estado_comando` FK · `id_motivo_comando` FK NULL ·
`id_origen_comando` FK · `desc_solicitante` · `id_usuario` NULL (sólo cloud, FK a `tbl_perfil`) ·
`es_simulado` · `fecha_creacion` · `fecha_reclamo` NULL (cloud) · `fecha_envio` NULL · `fecha_expiracion` ·
`fecha_resolucion` NULL.
`chk_comando_valor`: tipos 1–2 ⇒ `es_activar` no nulo y `id_modo_operacion` nulo; tipos 3–4 ⇒ al revés.
`chk_comando_duracion`: `duracion_s` sólo en RIEGO_MANUAL con `es_activar = true` y 1–30 s.
`trg_comando_transicion` rechaza regresar desde un estado terminal (salvo EXPIRADO→CONFIRMADO, que
registra que el dispositivo es la fuente de verdad). Una orden **no es CONFIRMADA hasta que existe
una fila en `tbl_confirmacion_comando`** emitida por el dispositivo.

`core_schema.tbl_confirmacion_comando`: `id_confirmacion` PK · `id_comando` FK ON DELETE CASCADE ·
`id_estado_comando` FK · `id_motivo_comando` FK NULL · `desc_motivo_dispositivo` NULL (texto tal como lo envió el dispositivo; puede no estar en el catálogo) · `es_bomba_activa` NULL · `es_iluminacion_activa` NULL ·
`fecha_confirmacion` (dispositivo) · `fecha_recepcion` · `fecha_procesamiento`.
`uq_confirmacion_dedup (id_comando, id_estado_comando, fecha_confirmacion)` → ack idempotente.

### 5.8 Eventos de actuadores, alertas y eventos de sistema

Los tres comparten: `id_<x>` PK · `id_dispositivo` FK · `id_tipo_evento` FK (con
`chk`/trigger de categoría correcta) · `id_tipo_adaptador` FK · `es_simulado` (FK compuesta) ·
`cod_dedup` (UNIQUE junto con `id_dispositivo`) · `desc_mensaje` · `detalle` (JSON) ·
`fecha_evento` · `fecha_recepcion` · `fecha_procesamiento`.

* `tbl_evento_actuador` — añade `id_tipo_actuador` FK, `es_activo` NULL (estado resultante),
  `id_modo_operacion` FK NULL, `duracion_s` NULL, `es_duracion_estimada` (la duración de
  `PUMP_STOP` se deriva de marcas de tiempo, no de una medición directa), `id_comando` FK NULL.
* `tbl_alerta` — añade `id_severidad` FK, `fecha_resolucion` NULL. Un evento SISTEMA de recuperación
  (`TANK_NORMAL`, `SENSOR_RECOVERED`, `DEVICE_ONLINE`) cierra las alertas abiertas equivalentes
  (`TANK_*`, `SENSOR_FAILURE`, `DEVICE_OFFLINE`). `id_comando` FK NULL.
* `tbl_evento_sistema` — añade `id_severidad` FK.

`semantic_schema.view_evento_unificado` (UNION ALL) alimenta `GET /events` y las alertas de la UI.

### 5.9 `quality_schema.tbl_error_calidad`

`id_error_calidad` PK · `id_dispositivo` FK NULL · `id_mensaje_crudo` FK NULL (ON DELETE SET NULL) ·
`id_tipo_error_calidad` FK · `id_tipo_sensor` FK NULL · `desc_detalle` · `valor_original` NULL
(el valor descartado, para trazabilidad: p. ej. distancia 9999) · `cod_dedup` · `es_simulado` ·
`fecha_deteccion`. `UNIQUE (id_dispositivo, cod_dedup)`. Una lectura fuera de rango se guarda como
`NULL` en `tbl_telemetria` y su valor original queda **sólo aquí**.

### 5.10 Auditoría

`core_schema.tbl_auditoria`: `id_auditoria` PK · `fecha_evento` · `desc_actor` · `id_usuario` NULL (cloud) ·
`id_rol` FK NULL · `id_tipo_accion_auditoria` FK · `id_dispositivo` FK NULL (ON DELETE SET NULL) ·
`cod_objetivo` NULL (tipo:id) · `detalle` JSON. Sólo inserción (`trg_auditoria_inmutable`).

### 5.11 Sólo Supabase

`core_schema.tbl_perfil`: `id_perfil uuid PK → auth.users` · `desc_nombre` · `id_rol` FK (por defecto 3
viewer; nunca se asigna admin automáticamente: `trg_perfil_nuevo_usuario`) · `fecha_creacion`.
`core_schema.tbl_membresia_dispositivo`: PK `(id_perfil, id_dispositivo)` · `id_rol` FK · `fecha_creacion`.
RLS en todas las tablas de `core_schema`, `raw_schema` y `quality_schema`: `pol_<tabla>_<operacion>`.

### 5.11b Inventario físico (`core_schema`; en Supabase, migración 8)

Instancias por dispositivo; **reutilizan** los catálogos existentes (no hay catálogo duplicado de tipos):
* `tbl_sensor`: `id_sensor` PK · `id_dispositivo` FK · `id_tipo_sensor` FK → `tbl_tipo_sensor` (la unidad sale de
  `tbl_tipo_sensor.id_unidad_medida` → `tbl_unidad_medida`) · `cod_sensor` (único por dispositivo) · `desc_modelo` NULL.
* `tbl_actuador`: igual, con `id_tipo_actuador` FK → `tbl_tipo_actuador`.
* `tbl_asignacion_gpio`: `num_gpio` (0–48, único por dispositivo) · `id_modo_gpio` FK · exactamente uno de
  `id_sensor` / `id_actuador` (`chk_gpio_sensor_o_actuador`) con **FK compuesta** `(id_sensor, id_dispositivo)`
  que impide cablear el sensor de otro dispositivo · `desc_funcion` NULL (TRIG/ECHO/DATA…).
* Un dispositivo nuevo recibe un sensor por tipo de sensor y un actuador por tipo de actuador (idempotente; trigger
  `trg_dispositivo_inventario` en Supabase, `ensure_inventory` en SQLite). **Los GPIO no se siembran**: se desconoce
  el cableado real; se declaran explícitamente (`assign_gpio` / SQL). Vista `view_inventario_dispositivo`
  (`view_api_inventario` en Supabase); API local `GET /devices/{id}/inventory`.

### 5.11c Bitácora de mantenimiento (Supabase: migración 9 · SQLite: revisión Alembic 0002)

* `catalog_schema.tbl_tipo_mantenimiento` (ids estables 1–7: `CALIBRACION`, `LIMPIEZA`, `REVISION`, `REEMPLAZO`, `RECARGA_TANQUE`, `CABLEADO`, `OTRO`) y dos acciones de auditoría
  (`7 maintenance.create`, `8 maintenance.void`).
* `core_schema.tbl_mantenimiento`: `id_mantenimiento` PK · `id_dispositivo` FK (cascade) · `id_tipo_mantenimiento` FK · `cod_componente` NULL (sensor/actuador del inventario o
  `tanque|manguera|caja_circuitos|estructura|esp32`) · `desc_detalle` (1–1000) · `fecha_realizado` (≥ 2020, no futura > 5 min) · `fecha_registro` (la fija el servidor) ·
  `id_registrante`/`desc_registrante` (en SQLite sólo `desc_registrante`) · `es_anulado`, `fecha_anulacion`, anulador y `desc_motivo_anulacion` (obligatorio al anular, `chk_mantenimiento_anulacion`).
* **Append-only:** el trigger `trg_mantenimiento_inmutable` sólo permite pasar de vigente a anulado sin tocar otro dato. En Supabase no hay INSERT/UPDATE/DELETE directo para ningún rol:
  se escribe con `api_schema.fn_registrar_mantenimiento` / `fn_anular_mantenimiento` (SECURITY DEFINER, `search_path=''`) y se lee con `view_api_mantenimiento` / `view_api_tipo_mantenimiento` (`security_invoker`).
* Permisos: lectura nivel ≥ 1 sobre el dispositivo; alta nivel ≥ 2; anular administrador o quien lo registró. No contiene mediciones.

### 5.12 Sólo SQLite local

`tbl_cola_sincronizacion` (outbox): `id_cola` PK · `cod_tipo` (`telemetry|event|quality|command_result`, `chk`) ·
`cod_clave_dedup` UNIQUE · `payload` · `fecha_creacion` · `num_intentos` · `fecha_proximo_intento` ·
`desc_ultimo_error` · `cod_estado` (`pendiente|muerto`, `chk`). Es infraestructura, no dominio (por eso
`chk` y no catálogo).

## 6. Vistas (`semantic_schema` en PostgreSQL; mismas vistas en SQLite)

| Vista | Uso |
|---|---|
| `view_estado_dispositivo` | estado actual + dispositivo + conexión (códigos resueltos) |
| `view_telemetria_detalle` | telemetría con `cod_*` resueltos (la usan `GET /telemetry` y el CSV) |
| `view_evento_unificado` | UNION ALL de actuador/alerta/sistema, con `cod_categoria_evento` |
| `view_alerta_activa` | alertas con `fecha_resolucion IS NULL` |
| `view_comando_detalle` | comando + códigos + última confirmación (`es_bomba_activa`, …) |
| `view_configuracion_detalle` | deseada y aplicada con sus valores |
| `view_calidad_resumen` | errores de calidad por dispositivo/tipo/día |

Vistas materializadas (`mv_*`): **no se crean**. Con ≈ 8 640 filas/día/dispositivo las agregaciones
por rango se resuelven con el índice `(id_dispositivo, fecha_referencia)` bajo el presupuesto de latencia.
Si el volumen creciera, `mv_telemetria_hora` + `pg_cron` sería el primer paso (ver ADR-0009).

## 7. `api_schema` (Supabase)

Vistas `security_invoker = true` (respetan RLS del usuario): `view_api_dispositivo`, `view_api_telemetria`,
`view_api_estado_actual`, `view_api_evento`, `view_api_comando`, `view_api_configuracion`,
`view_api_alerta_activa`, `view_api_error_calidad`.

* `view_api_evento` unifica las tres tablas de eventos con identificador textual `ACT-<n>`, `ALE-<n>` o
  `SIS-<n>` (el id numérico de cada tabla no es único entre tablas).
* `view_api_configuracion` devuelve `valores_deseados` y `valores_aplicados` como `jsonb` (aplicados = fila de
  versión apuntada por `num_version_aplicada`).
* Las vistas son `security_invoker`: se ejecutan con los privilegios del usuario, por eso `authenticated`
  tiene `SELECT` (filtrado por RLS) sobre las tablas de `core_schema`, `catalog_schema` y `quality_schema`
  que consultan. `raw_schema` **no** tiene ningún privilegio para `authenticated` ni `anon`.
* Realtime sólo publica `tbl_estado_actual`, `tbl_comando` y `tbl_alerta`; el frontend lo usa como señal
  para volver a consultar las vistas de `api_schema`.
* Sólo `api_schema` está expuesto a PostgREST (`supabase/config.toml`).

Funciones para `authenticated` (todas validan membresía/rol y `search_path = ''`):
`fn_mis_dispositivos()`, `fn_solicitar_comando(p_cod_dispositivo, p_cod_tipo_comando, p_cod_valor, p_duracion_s, p_id_comando, p_ttl_s)`,
`fn_actualizar_configuracion_deseada(p_cod_dispositivo, p_valores jsonb, p_version_esperada)`,
`fn_restaurar_configuracion(p_cod_dispositivo)`,
`fn_agregar_telemetria(p_cod_dispositivo, p_variable, p_desde, p_hasta, p_segundos_intervalo)`,
`fn_uso_bomba(p_cod_dispositivo, p_desde, p_hasta)`.

Funciones sólo `service_role` (puente): `fn_puente_registrar_dispositivo`, `fn_puente_ingestar_telemetria(p_filas jsonb)`,
`fn_puente_ingestar_eventos(p_filas jsonb)`, `fn_puente_ingestar_errores_calidad(p_filas jsonb)`,
`fn_puente_actualizar_estado_actual(p_cod_dispositivo, p_telemetria jsonb, p_cod_estado_conexion, p_fecha_ultimo_mensaje)`, `fn_puente_reclamar_comandos`, `fn_puente_expirar_comandos`,
`fn_puente_reportar_comandos(p_filas jsonb)`, `fn_puente_sincronizar_configuracion(...)`, `fn_depurar_datos(...)`.
Todas idempotentes (`ON CONFLICT DO NOTHING` sobre las claves de deduplicación).

### Contrato de filas del puente (JSON → RPC)

El backend envía las filas con el **vocabulario del contrato de dispositivo** (no los nombres de columna);
la función SQL las traduce a columnas y resuelve catálogos por `cod_*`:

* telemetría: `Telemetry` JSON (`device_id`, `sesion_arranque`, `secuencia`, `recorded_at`, `received_at`,
  `processed_at`, mediciones, `bomba`, …, `calidad{sensor:cod}`, `source`, `simulated`) + `payload_crudo`.
* evento: `{device_id, categoria, type, severity, message, details, occurred_at, received_at, processed_at,
  cod_dedup, simulated, source, duracion_s?, duracion_estimada?, actuador?, activo?, modo?, id_comando?}`.
* error de calidad: `{device_id, tipo, sensor?, detalle, valor_original?, cod_dedup, detected_at, simulated}`.
* resultado de comando: `{id, state, reason?, bomba?, iluminacion?, acked_at?}`.

## 8. Reglas de integridad que verifican las pruebas

1. Deduplicación por `(dispositivo, sesión, secuencia)`; reinicio del dispositivo (nueva sesión, secuencia 0) **no** es duplicado.
2. Un mensaje fuera de orden no reemplaza `tbl_estado_actual`.
3. Lecturas fuera de rango → `NULL` + `FUERA_DE_RANGO` con `valor_original`; jamás 0.
4. Real vs. simulado: FK compuesta impide mezclar; dos dispositivos (real y simulado) nunca comparten fila.
5. Versiones de configuración inmutables; deseada ≠ aplicada hasta confirmación del dispositivo.
6. Comando no pasa a CONFIRMADO sin confirmación; los estados terminales no retroceden.
7. FK con `PRAGMA foreign_keys=ON` (SQLite) y catálogos sembrados coinciden con los enums de Python.
8. Crudo inmutable; `tbl_configuracion_version` inmutable; auditoría sólo inserción.

### Decisiones adicionales de la implementación en Supabase

* No se siembra la versión 0 de configuración en la nube: la crea el puente cuando el dispositivo reporta
  sus valores de fábrica (`fn_puente_sincronizar_configuracion`).
* Un trigger impide pasar un comando a `CONFIRMADO` sin una fila en `tbl_confirmacion_comando`.
* `fn_validar_categoria_evento` (trigger) asegura que cada tipo de evento caiga en la tabla de su categoría.
* Retención: `RAW_RETENTION_DAYS` (por defecto 3) en el backend local y `fn_depurar_datos` en Supabase
  borran el crudo caducado; `tbl_telemetria.id_mensaje_crudo` pasa a `NULL` (la telemetría normalizada no se pierde).

## 9. Compatibilidad hacia atrás y evolución

El modelo 2 sustituye al esquema inicial (`devices`, `telemetry`, `events`, …) que **nunca se desplegó**
ni se aplicó a una base remota; por eso se reescribe la migración base en lugar de migrar datos.
Una base SQLite creada con la versión previa (`data/jardin.db` de desarrollo) debe borrarse. En adelante
toda modificación es una migración nueva (Alembic `0002_…`, `supabase/migrations/<timestamp>_…`);
nunca se edita una migración ya aplicada. Los catálogos evolucionan **sólo añadiendo filas**.
