# Protocolo serial bidireccional (extensión OPCIONAL del firmware) · PROPUESTO

> **ESTADO: DISEÑO. No implementado en el firmware, no flasheado, no validado.** Requiere autorización
> explícita y validación sobre el firmware real antes de cargarlo. No altera GPIO ni conexiones físicas.
> El firmware actual sólo transmite (ver [serial-usb.md](serial-usb.md)); el adaptador `serial_usb` seguirá
> siendo de sólo lectura hasta que esta extensión exista, se pruebe en banco y se habilite por configuración.

## Principios (no negociables)

1. **El firmware es la autoridad final** sobre bomba, iluminación y buzzer. Una orden es una *solicitud*; el firmware la acepta o la rechaza con motivo según SUS protecciones (distancia 2 ≤ d < 4 cm para regar, emergencia > 5 cm, humedad < umbral, 30 s máx., reposo 5 s, confirmaciones de muestras, luz ≤ umbral).
2. **Ninguna orden elimina una protección.** Los límites críticos no son configurables por el protocolo.
3. **Pérdida de comunicación = comportamiento autónomo seguro.** Un manual activo caduca solo (ver *heartbeat*) y el control vuelve a AUTO; el firmware sigue funcionando sin la aplicación.
4. **La confirmación la emite el firmware** y refleja el estado leído de sus salidas, no el simple recibo de la orden.
5. **Retrocompatible:** el bloque de texto actual se sigue emitiendo; las líneas JSON se distinguen porque empiezan por `{`. El monitor serie y el adaptador de sólo lectura siguen funcionando.

## Transporte

JSON de una línea (NDJSON) UTF-8, terminado en `\n`, ≤ 512 bytes, 115200 baudios. Una sola entrada de línea en el firmware (búfer de 512 B; si se desborda descarta hasta `\n` y emite `nack` con `LINEA_LARGA`). Opcional `crc`: CRC-32 (IEEE) en hex del cuerpo sin ese campo; si está y no coincide → `nack` `CRC_INVALIDO`.

## Envoltorio común

```json
{"v":1,"t":"<tipo>","dev":"ESP32_Jardin_Nodo1","boot":"a1b2c3d4","seq":123}
```

| Campo | Significado |
|---|---|
| `v` | versión del protocolo (entero). Mensajes con `v` mayor se rechazan con `VERSION_NO_SOPORTADA` |
| `t` | tipo (tabla siguiente) |
| `dev` | identidad del dispositivo (debe coincidir con la configurada; si no, se ignora) |
| `boot` | sesión de arranque REAL: 32 bits aleatorios generados en cada arranque (`esp_random()`); sustituye al `adp-…` sintetizado. El adaptador distingue ambos por prefijo |
| `seq` | contador monótono del emisor dentro de la sesión (telemetría y respuestas). La aplicación usa su propio contador en `cmd` |

## Mensajes

| `t` | Sentido | Descripción |
|---|---|---|
| `hello` | FW→APP | tras arrancar: `fw`, `proto`, `caps` resumidas |
| `tel` | FW→APP | telemetría (equivale al bloque de texto), campos del [contrato v1](telemetry.schema.json); lecturas inválidas = `null`; añade `modo_bomba`, `modo_iluminacion`, `cfg_ver`, `uptime_ms` |
| `caps.get` / `caps` | APP→FW / FW→APP | consulta y respuesta de capacidades |
| `cmd` | APP→FW | solicitud de orden |
| `ack` | FW→APP | resultado de una orden (aceptada / ejecutada / rechazada / caducada) |
| `cfg.set` / `cfg.state` | APP→FW / FW→APP | cambio de parámetros configurables y configuración aplicada |
| `hb` | APP→FW | latido de la aplicación (cada 2 s mientras haya un manual activo) |
| `nack` | FW→APP | mensaje inválido (no llegó a ser orden) |

### Capacidades (`caps`)

```json
{"v":1,"t":"caps","dev":"…","boot":"…","seq":2,
 "proto":1,"fw":"jardin-1.x",
 "cmds":["RIEGO_MANUAL","ILUMINACION_MANUAL","MODO_BOMBA","MODO_ILUMINACION"],
 "cfg":["umbral_humedad_suelo_pct","umbral_iluminacion_pct","duracion_manual_s","intervalo_telemetria_s"],
 "limits":{"bomba_max_s":30,"reposo_s":5,"nivel_corte_cm":4.0,"emergencia_cm":5.0},
 "ack_exec":true,"clock":false}
```

`cmds` sólo lista lo que el firmware soporta de verdad; la aplicación habilita en la interfaz únicamente esas órdenes (hoy: ninguna). `limits` es informativo (sólo lectura): la aplicación **muestra** los límites del firmware, no los edita. `clock:false` = sin hora UTC fiable → `recorded_at` ausente.

### Orden (`cmd`)

```json
{"v":1,"t":"cmd","dev":"…","id":"7f3c9e2a-…","k":"RIEGO_MANUAL","estado":"ON","dur_s":10,"ttl_ms":15000,"seq":41}
```

| Campo | Regla |
|---|---|
| `id` | identificador único (UUID/ULID ≤ 36 car.), **clave de idempotencia** |
| `k` | `RIEGO_MANUAL` · `ILUMINACION_MANUAL` · `MODO_BOMBA` · `MODO_ILUMINACION` (valor del catálogo `tbl_tipo_comando`) |
| `estado` | `ON`/`OFF` (manuales) o `AUTO`/`MANUAL` (modos) |
| `dur_s` | sólo riego: 1 ≤ `dur_s` ≤ 30 (el firmware recorta/rechaza fuera del límite: nunca lo amplía) |
| `ttl_ms` | **caducidad relativa** (≤ 20000 ms) contada desde la recepción: el firmware no tiene reloj UTC. Si al evaluarla ya pasó el TTL → `ack` `EXPIRADO` |

**Idempotencia:** el firmware conserva los últimos 16 `id` con su resultado. Repetir un `id` devuelve el mismo `ack` con `"dup":true` y **no** vuelve a ejecutar. `DETENER` (`RIEGO_MANUAL` + `OFF`) nunca se bloquea.

### Confirmación (`ack`)

```json
{"v":1,"t":"ack","dev":"…","boot":"…","seq":57,"id":"7f3c9e2a-…","r":"EXECUTED","obs":{"bomba":true},"dup":false}
{"v":1,"t":"ack","dev":"…","boot":"…","seq":58,"id":"…","r":"REJECTED","why":"EMERGENCIA_TANQUE"}
```

`r`: `ACCEPTED` (recibida y en curso; aún no ejecutada) → `EXECUTED` (el firmware **leyó** la salida y coincide con lo pedido; `obs` trae lo observado) · `REJECTED` (con `why`) · `EXPIRED`. `why` usa los códigos del catálogo `tbl_motivo_comando`: `NIVEL_TANQUE_INSUFICIENTE`, `EMERGENCIA_TANQUE`, `SENSOR_DISTANCIA_INVALIDO`, `SENSOR_SUELO_INVALIDO`, `SUELO_HUMEDO`, `REPOSO_OBLIGATORIO`, `BOMBA_YA_ACTIVA`, `MODO_AUTOMATICO_ACTIVO`, `DURACION_INVALIDA`, `COMANDO_EXPIRADO`, `COMANDO_DUPLICADO`, `COMANDO_NO_SOPORTADO`, `CONFIGURACION_INVALIDA`, más `VERSION_NO_SOPORTADA`, `CRC_INVALIDO`, `LINEA_LARGA`. En la aplicación: `ACCEPTED` → `ENVIADO`, `EXECUTED` → `CONFIRMADO`, `REJECTED` → `RECHAZADO` (con motivo), `EXPIRED` → `EXPIRADO`. Sin `ack` antes de `ttl` la aplicación marca `EXPIRADO`/`SIN_CONFIRMACION`; **nunca** inventa una confirmación.

Además de cada `ack`, el bloque `tel` siguiente refleja el estado real de las salidas: la aplicación contrasta «solicitado vs reportado» como hoy.

### Modo y latido

* `MODO_BOMBA`/`MODO_ILUMINACION`: `AUTO` es el modo por defecto al arrancar. `MANUAL` habilita las órdenes `*_MANUAL` correspondientes; las protecciones siguen vigentes en manual (la bomba manual respeta nivel, emergencia y 30 s).
* **Latido (`hb`)**: mientras haya un modo manual activo la aplicación envía `{"t":"hb"}` cada 2 s. Si el firmware no ve `hb` durante 5 s (cable retirado, aplicación detenida) **cancela el manual y vuelve a AUTO** sin intervención. Un cambio manual de hardware, si existiera, tiene prioridad y se reporta en `tel`.

### Configuración (`cfg.set` / `cfg.state`)

```json
{"v":1,"t":"cfg.set","dev":"…","id":"…","ver":7,"vals":{"umbral_humedad_suelo_pct":50,"duracion_manual_s":10}}
{"v":1,"t":"cfg.state","dev":"…","boot":"…","seq":60,"ver":7,"ok":true,"vals":{"umbral_humedad_suelo_pct":50,"umbral_iluminacion_pct":3,"duracion_manual_s":10,"intervalo_telemetria_s":2}}
```

El firmware valida rangos contra `ConfigValues` (humedad 0–100, luz 0–100, duración 1–30, intervalo 2–300), **ignora** cualquier clave crítica (`limits`) y devuelve el **eco de lo realmente aplicado**; sólo ese eco convierte «deseada» en «aplicada» (`tbl_configuracion_dispositivo`). Persistir en NVS es decisión del firmware (declarar `persist:true|false` en `caps`). No existe configuración de umbrales botánicos: la planta seleccionada **no** genera `cfg.set` automáticamente.

## Plan de adopción (nada de esto se ejecuta sin autorización)

1. Revisión del diseño con el responsable del firmware y comparación con el `main.c` realmente instalado.
2. Implementación en una rama del repositorio de percepción (la aplicación **no** modifica esa capa).
3. Pruebas en banco **sin carga** (relés sin bomba conectada): idempotencia, caducidad, latido, TTL, rechazo por cada protección, desbordamiento de línea, CRC.
4. Pruebas con la bomba con agua y supervisión humana, nivel de tanque seguro.
5. Sólo entonces: el adaptador consulta `caps`, y habilita únicamente las órdenes que el firmware declare. Las pruebas automatizadas seguirán usando puertos falsos.
