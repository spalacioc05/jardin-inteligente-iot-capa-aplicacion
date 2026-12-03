# Contrato MQTT · Mosquitto sobre TLS

> Los tópicos de la sección «Existentes» son los de la infraestructura del compañero de la capa
> de red. Los de «Propuestos» son **extensiones sugeridas, no verificadas** con el firmware.

- Broker Mosquitto con **TLS (8883)**, CA personalizada y verificación del servidor
  (`MQTT_CA_CERT_PATH`). La aplicación nunca desactiva la validación TLS.
- Credenciales por variables de entorno (`MQTT_USERNAME`, `MQTT_PASSWORD`).
- **QoS 1** en todos los tópicos. **`retain = false` para órdenes y configuración** (una orden
  de activación retenida podría ejecutarse al reconectar).
- Mensajes JSON UTF-8 de máx. 16 KiB; se descartan los que no sean JSON válido.

## Tópicos

| Tópico | Estado | Dirección | Contenido |
|---|---|---|---|
| `jardin/telemetria` | Existente | dispositivo → app | [telemetría](telemetry.schema.json) |
| `jardin/eventos` | Existente | dispositivo → app | evento libre (`mensaje`/`evento`/`tipo`) |
| `jardin/riego` | Existente | dispositivo → app | eventos de riego (se registran como eventos informativos) |
| `jardin/comandos` | Existente | app → dispositivo | [orden](command.schema.json) |
| `jardin/comandos/ack` | **Propuesto** | dispositivo → app | [confirmación](command-ack.schema.json) |
| `jardin/configuracion/set` | **Propuesto** | app → dispositivo | [config](config.schema.json) `{version, values}` |
| `jardin/configuracion/state` | **Propuesto** | dispositivo → app | config aplicada `{version, values, ok, motivo}` |
| `jardin/estado` | **Propuesto** | dispositivo → app | disponibilidad `{"online":true}` (idealmente también LWT/`offline`) |

## Diferencias con los mensajes simplificados actuales

Los mensajes simplificados de la capa de red actual (p. ej. `{"humedad_suelo":35.2,…}`) **siguen
siendo aceptados**, pero con limitaciones:

| Campo del contrato v1 | Mensaje simplificado | Consecuencia en la aplicación |
|---|---|---|
| `sesion_arranque` + `secuencia` | ausentes | el adaptador sintetiza una sesión `adp-…` y una secuencia propia: **no hay deduplicación de reenvíos QoS 1 a nivel de dispositivo** (sólo se descartan los reenvíos del mismo `message_id` si el firmware lo envía) |
| `device_id` | ausente | se asume el nodo configurado (`DEVICE_ID`) |
| `recorded_at` | ausente (o sin zona / inverosímil, p. ej. 1970 sin NTP) | **no se usa como medición**: `fecha_medicion = NULL`, la recepción queda como `fecha_referencia` y el origen se guarda (`RECEPCION` / `RELOJ_NO_CONFIABLE`); la UI muestra «Recibido», no «Medido» |
| `schema_version` | ausente | se asume 1 |
| `config_version`, `modo_*`, `adc_*` | ausentes | sin confirmación por versión de configuración, sin modos ni ADC |
| `jardin/comandos/ack` | no existe | **las órdenes no pueden confirmarse**: terminan en `EXPIRADO` («sin confirmación») |
| `jardin/estado` | no existe | la conexión se infiere por recencia de telemetría (> 15 s = fuera de línea) |

Sin `jardin/comandos/ack` la aplicación nunca declara una orden como ejecutada.

## Identidad del mensaje y deduplicación

Cada mensaje de telemetría se identifica por **(`device_id`, `sesion_arranque`, `secuencia`)**:

* `sesion_arranque`: texto que el firmware genera en cada arranque (p. ej. `boot_` + 6 hex aleatorios).
* `secuencia`: entero que empieza en 0 (o 1) en cada arranque y crece de uno en uno.

Un reinicio del dispositivo cambia la sesión, de modo que `secuencia = 1` tras un reinicio **no** es
un duplicado. Un mensaje QoS 1 reenviado (misma sesión y secuencia) se descarta sin efectos y queda
registrado como incidencia `DUPLICADO` en `quality_schema`. Un mensaje con secuencia menor que el
último estado conocido se guarda pero **no reemplaza** el estado actual (`FUERA_DE_ORDEN`).
Las tres fechas (medición —sólo si el reloj del dispositivo es fiable—, recepción y procesamiento) se almacenan por separado.
