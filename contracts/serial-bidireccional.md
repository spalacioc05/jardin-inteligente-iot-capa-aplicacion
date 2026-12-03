# Protocolo serial bidireccional v1 (firmware ⇄ aplicación)

> Implementado en `feature/serial-bidireccional` y en el adaptador de aplicación.
> Validado con PlatformIO y pseudoterminales. El ESP32 del montaje conserva el firmware automático
> de texto y se usa en modo de lectura. Consulte el [contrato de texto](serial-usb.md) para ese enlace.

## Principios (no negociables)

1. **El firmware es la autoridad final** sobre bomba, iluminación y buzzer. Una orden es una *solicitud*: la tarea de
   control del firmware (única propietaria de los GPIO) la acepta o rechaza con SUS protecciones (2 ≤ d < 4 cm para regar,
   emergencia > 5 cm, suelo válido y < 50 %, 30 s máx., reposo 5 s, datos recientes ≤ 800 ms).
2. **Ninguna orden elimina ni modifica una protección ni un umbral crítico.** El protocolo no permite configurar umbrales
   (`cfg: []`); cualquier `cfg.set` se rechaza con `COMANDO_NO_SOPORTADO`.
3. **Pérdida de comunicación = comportamiento autónomo seguro.** Sin `hb` (latido) durante 5 s, los modos manuales
   vuelven a AUTO y una bomba manual en marcha se detiene.
4. **La confirmación la emite el firmware** tras leer los GPIO de los relés. Es una lectura eléctrica de los pines. El contacto del relé, el caudal y la corriente requieren observación externa.
5. **Retrocompatible:** el bloque de texto actual se sigue emitiendo, idéntico. Las líneas JSON empiezan por `{`.
6. **Arranque seguro:** todo arranca en AUTO, bomba y luz apagadas, sin órdenes manuales pendientes (el estado manual vive sólo en RAM).

## Transporte

JSON de una línea (NDJSON) UTF-8, terminado en `\n`, ≤ 512 bytes por línea (`tel` ≈ 470 B; las órdenes de la aplicación < 200 B), 115200 baudios 8N1, por el USB existente
(UART0). Entrada del firmware: búfer de línea de 256 B; si se desborda descarta hasta `\n` y responde `nack` `LINEA_LARGA`.
**CRC opcional:** campo `crc` = CRC-32 (IEEE 802.3, polinomio 0xEDB88320, inicial 0xFFFFFFFF, XOR final) en 8 hex
minúsculas, calculado sobre la línea JSON **sin** el campo `crc` (ver «Cálculo del CRC»). Si está y no coincide →
`nack` `CRC_INVALIDO` y la orden se descarta. La aplicación siempre lo envía.

## Envoltorio común

```json
{"v":1,"t":"<tipo>","dev":"ESP32_Jardin_Nodo1","boot":"a1b2c3d4","seq":123}
```

| Campo | Significado |
|---|---|
| `v` | versión (entero). Si llega `v` ≠ 1 → `nack` `VERSION_NO_SOPORTADA` |
| `t` | tipo (tabla siguiente) |
| `dev` | identidad (`ESP32_Jardin_Nodo1`). En mensajes APP→FW es opcional; si viene y no coincide, se ignora |
| `boot` | sesión de arranque REAL: 8 hex de `esp_random()` generados en cada arranque (sustituye al `adp-…` sintetizado) |
| `seq` | contador monótono del firmware por arranque (empieza en 1); lo comparten `tel`, `ack`, `nack`, `hello`, `caps` |

## Mensajes

| `t` | Sentido | Descripción |
|---|---|---|
| `hello` | FW→APP | al arrancar y cada 10 s: `proto:1`, `fw`, `caps:true` |
| `tel` | FW→APP | telemetría completa, 1 por segundo, tras el bloque de texto |
| `caps.get` / `caps` | APP→FW / FW→APP | consulta y respuesta de capacidades |
| `cmd` | APP→FW | solicitud de orden |
| `ack` | FW→APP | resultado de una orden |
| `hb` | APP→FW | latido (cada 2 s mientras haya un modo manual) |
| `nack` | FW→APP | línea inválida (no llegó a ser orden) |

### Telemetría (`tel`)

Usa los **mismos nombres** que [telemetry.schema.json](telemetry.schema.json). Lecturas no disponibles = `null` (nunca 0):

```json
{"v":1,"t":"tel","dev":"ESP32_Jardin_Nodo1","boot":"a1b2c3d4","seq":57,"up_ms":57012,
 "distancia_tanque_cm":3.2,"adc_suelo_crudo":3000,"adc_suelo":2999,"humedad_suelo":45.2,
 "adc_luz_crudo":1000,"adc_luz":1010,"iluminacion_pct":24.66,"temperatura_ambiente":24,"humedad_ambiente":60,
 "bomba":false,"bloqueo_tiempo":false,"iluminacion":false,"indicador":"VERDE","buzzer":false,"emergencia":false,
 "modo_bomba":"AUTO","modo_iluminacion":"AUTO","manual_bomba_restante_s":0,"latido_ok":false}
```

`modo_bomba`/`modo_iluminacion` son los modos **efectivamente aplicados** (los que decide la tarea de control).
`manual_bomba_restante_s`: segundos que faltan de una orden de riego manual en curso (0 si no hay). `latido_ok`:
hay un latido vigente (< 5 s). La aplicación usa `boot`→`sesion_arranque` y `seq`→`secuencia` (identidad REAL, no sintetizada).

### Capacidades (`caps`)

```json
{"v":1,"t":"caps","dev":"…","boot":"…","seq":2,"proto":1,"fw":"jardin-1.1-serial",
 "cmds":["RIEGO_MANUAL","ILUMINACION_MANUAL","MODO_BOMBA","MODO_ILUMINACION"],"cfg":[],
 "limits":{"bomba_max_s":30,"reposo_s":5,"nivel_corte_cm":4.0,"emergencia_cm":5.0,"humedad_riego_pct":50.0,"luz_pct":3.0,"latido_s":5,"ttl_max_ms":20000},
 "ack_exec":true,"clock":false,"persist":false}
```

La aplicación habilita en la interfaz **únicamente** las órdenes de `cmds`. `limits` es informativo (sólo lectura): la
aplicación los muestra, no los edita. `clock:false`: sin hora UTC → no hay `recorded_at`.

### Orden (`cmd`)

```json
{"v":1,"t":"cmd","id":"7f3c9e2a-1b4d-4c8e-9a10-5d2f6e7b8c90","k":"RIEGO_MANUAL","estado":"ON","dur_s":10,"ttl_ms":15000,"crc":"1a2b3c4d"}
```

| Campo | Regla |
|---|---|
| `id` | UUID textual (8-4-4-4-12 hex, 36 car.) — **clave de correlación e idempotencia** |
| `k` | `RIEGO_MANUAL` · `ILUMINACION_MANUAL` · `MODO_BOMBA` · `MODO_ILUMINACION` (catálogo `tbl_tipo_comando`) |
| `estado` | `ON`/`OFF` (manuales) · `AUTO`/`MANUAL` (modos) |
| `dur_s` | sólo `RIEGO_MANUAL`+`ON`: entero 1…30; fuera de rango → `REJECTED` `DURACION_INVALIDA` (nunca se amplía ni recorta en silencio). Obligatorio |
| `ttl_ms` | caducidad **relativa a la recepción**, 1…20000 ms (el firmware no tiene reloj UTC). Si la orden espera en cola más que su TTL → `EXPIRED` |

**Idempotencia:** el firmware guarda los últimos 16 `id` con su resultado final. Repetir un `id` devuelve el **mismo**
`ack` final con `"dup":true` y **no** reejecuta. Un `id` aún en curso responde `ACCEPTED` con `"dup":true`.

**Reglas de aceptación** (evaluadas por la tarea de control, que es la autoridad; la recepción sólo valida forma):

| Orden | Se acepta si… | Si no → `why` |
|---|---|---|
| `MODO_BOMBA`/`MODO_ILUMINACION` `AUTO` | siempre. Pasar bomba a AUTO cancela el manual y, si la bomba estaba en marcha, la detiene con reposo de 5 s | — |
| `MODO_BOMBA`/`MODO_ILUMINACION` `MANUAL` | siempre. La bomba queda OFF hasta una orden `RIEGO_MANUAL ON`; la luz conserva su estado actual hasta `ILUMINACION_MANUAL` | — |
| `RIEGO_MANUAL OFF` | siempre (nunca se bloquea). En AUTO con la bomba en marcha: termina el ciclo y aplica reposo 5 s | — |
| `RIEGO_MANUAL ON` | `modo_bomba=MANUAL` y nivel válido con 2 ≤ d < 4 cm y no emergencia y suelo válido con humedad < 50 % y sin bloqueo por tiempo/reposo y bomba apagada y `dur_s` 1…30 | `MODO_AUTOMATICO_ACTIVO`, `SENSOR_DISTANCIA_INVALIDO`, `NIVEL_TANQUE_INSUFICIENTE`, `EMERGENCIA_TANQUE`, `SENSOR_SUELO_INVALIDO`, `SUELO_HUMEDO`, `REPOSO_OBLIGATORIO`, `BOMBA_YA_ACTIVA`, `DURACION_INVALIDA` |
| `ILUMINACION_MANUAL ON/OFF` | `modo_iluminacion=MANUAL`. Encender además exige una lectura reciente y válida del LDR | `MODO_AUTOMATICO_ACTIVO`, `ESTADO_DESCONOCIDO` |

Durante un riego manual la tarea de control **revalida cada 50 ms** las mismas condiciones: si dejan de cumplirse
(nivel, suelo, sensor viejo), apaga la bomba y aplica el reposo, igual que en automático. El tope de 30 s y el reposo de 5 s
son los del firmware (`TIEMPO_MAX_BOMBA_US`, `REPOSO_BOMBA_US`). El arranque de la bomba conserva las dos muestras consecutivas seguras. La iluminación manual se apaga si el LDR pierde vigencia.

### Confirmación (`ack`)

```json
{"v":1,"t":"ack","dev":"…","boot":"…","seq":58,"id":"7f3c9e2a-…","r":"ACCEPTED"}
{"v":1,"t":"ack","dev":"…","boot":"…","seq":59,"id":"7f3c9e2a-…","r":"EXECUTED","obs":{"bomba":true,"modo_bomba":"MANUAL"}}
{"v":1,"t":"ack","dev":"…","boot":"…","seq":60,"id":"…","r":"REJECTED","why":"EMERGENCIA_TANQUE"}
```

`r`: `ACCEPTED` (forma válida, en cola; **aún no ejecutada**) → `EXECUTED` (la tarea de control aplicó la orden y el
firmware LEYÓ el estado resultante; `obs` trae lo observado) · `REJECTED` (con `why`, catálogo `tbl_motivo_comando` + los
técnicos `VERSION_NO_SOPORTADA`, `CRC_INVALIDO`, `LINEA_LARGA`, `ID_INVALIDO`, `COMANDO_NO_SOPORTADO`) · `EXPIRED`.
Mapeo en la aplicación: `ACCEPTED`→`ENVIADO`, `EXECUTED`→`CONFIRMADO`, `REJECTED`→`RECHAZADO`, `EXPIRED`→`EXPIRADO`. Sin `ack`
antes de `ttl_ms` la aplicación marca `EXPIRADO`/`SIN_CONFIRMACION`; **nunca** inventa una confirmación. Una orden
`EXECUTED` no implica que el estado se mantenga: el `tel` siguiente manda (p. ej. una protección puede apagar la bomba).

### Latido y modos

Mientras algún modo sea `MANUAL`, la aplicación envía `{"v":1,"t":"hb"}` cada 2 s. Cuando pasan 5 s desde el último `hb` o desde la recepción de una orden válida nueva: modos → AUTO, bomba manual detenida con reposo, y lo refleja el `tel`. `hb` no se
confirma (se ve en `latido_ok`).

### Cálculo del CRC

Se serializa el objeto sin `crc` (mismo orden de claves, sin espacios) y se calcula el CRC-32 de esos bytes; luego se
añade `,"crc":"xxxxxxxx"` antes de `}`. El firmware localiza `,"crc":"` al final de la línea, calcula el CRC del
resto (la línea hasta ese punto + `}`) y compara. Vector de prueba:
`{"v":1,"t":"hb"}` → `crc` `34493d02`.

## Plan de adopción (sin cargar nada sin autorización)

1. Revisar la rama `feature/serial-bidireccional` del firmware (diff contra el código instalado).
2. Pruebas de computador (host) y compilación con PlatformIO: `docs/` del repositorio del firmware.
3. Pruebas en banco **sin carga** (relés sin bomba/lámpara), luego con carga y supervisión humana.
4. Sólo entonces cargar; la aplicación detecta `hello`/`caps` y habilita únicamente las órdenes declaradas.
5. Recuperación: volver al firmware anterior con la etiqueta `firmware-instalado-2026-12-03` (instrucciones en el repositorio del firmware).
