# Contrato USB serial · ESP32 → aplicación (SÓLO LECTURA)

> **Firmware instalado:** controlador automático de texto unidireccional observado el 3 dic 2026.
> El adaptador conserva esa compatibilidad. La rama del firmware añade [protocolo v1](serial-bidireccional.md)
> y mantiene el mismo bloque de texto. Su validación se realizó en compilación y banco virtual.

## Enlace

| Parámetro | Valor |
|---|---|
| Puerto (macOS) | `/dev/cu.usbserial-0001` (`ls /dev/cu.*`; también `GET /api/v1/adapters/serial/ports`) |
| Velocidad | 115200 baudios, 8N1, sin control de flujo (consola UART0) |
| Dispositivo | `ESP32_Jardin_Nodo1` (identificador estable, `DEVICE_ID`); el simulador es otro dispositivo (`SIM_Jardin_Nodo1`) |
| Adaptador | `REAL_ADAPTER=serial_usb` → `SerialUsbAdapter` (PySerial, hilo lector y cola hacia asyncio) |
| Acceso | exclusivo (`SERIAL_EXCLUSIVE=true`, `TIOCEXCL`): ningún otro lector puede abrirlo mientras el backend lo usa |

## Formato observado

Un bloque por segundo, líneas terminadas en `\n`:

```
========== JARDIN INTELIGENTE ==========
[Tanque] 5.48 cm                                  (o)  [Tanque] Sin lectura valida
[Suelo] ADC=4095 | Media=3971.1 | 6.21 %          (o)  [Suelo] Lectura no disponible
[LDR] ADC=301 | Media=216.0 | 5.27 %               (o)  [LDR] Lectura no disponible
[DHT11] 22 C | Humedad aire 72 %                  (o)  [DHT11] Sin lectura valida
[Bomba] OFF | Bloqueo por tiempo: NO
[Iluminacion] OFF
[Indicadores] ROJO | Buzzer: ON | Emergencia: SI
=======================================
```

Derivado del `main.c` local (`tarea_monitor`) **y** confirmado con la salida real (captura en
`backend/tests/fixtures/esp32_serial_captura_real.txt`). El `main.c` publicado en el repositorio de percepción
puede ser una versión preliminar (servo); **no** se usó como evidencia.

## Mapeo a `telemetry.schema.json`

| Línea | Campo(s) del contrato | Notas |
|---|---|---|
| `[Tanque] x cm` | `distancia_tanque_cm` | distancia sensor→agua; **no** es % de llenado |
| `[Suelo] ADC=a \| Media=m \| p %` | `adc_suelo_crudo`=a, `adc_suelo`=round(m), `humedad_suelo`=p | % **relativo** calibrado (no volumétrico) |
| `[LDR] …` | `adc_luz_crudo`, `adc_luz`, `iluminacion_pct` | % **relativo** (no son lux) |
| `[DHT11] t C \| Humedad aire h %` | `temperatura_ambiente`, `humedad_ambiente` | |
| `[Bomba] ON/OFF \| Bloqueo por tiempo: SI/NO` | `bomba`, `bloqueo_tiempo` | estado REPORTADO |
| `[Iluminacion] ON/OFF` | `iluminacion` | |
| `[Indicadores] C \| Buzzer \| Emergencia` | `indicador` (VERDE/AMARILLO/ROJO), `buzzer`, `emergencia` | |
| (bloque completo) | `mensaje_serial` (texto original), `transporte_fisico="USB_SERIAL"` | se conserva en el crudo (`tbl_mensaje_crudo`, retención corta) |

Reglas (probadas en `backend/tests/test_serial_usb.py`):

* «Sin lectura válida» / «Lectura no disponible» → `null`. **Nunca 0.** Línea de sensor ausente o ilegible → `null` y el bloque se cuenta como *parcial*.
* Un bloque se acepta sólo si trae las tres líneas de actuadores (`Bomba`, `Iluminacion`, `Indicadores`): un actuador desconocido no puede declararse «apagado». Si falta o está ilegible, el bloque se **descarta** y se cuenta.
* Valores fuera del rango físico los anula `TelemetryIn` (calidad `INVALIDA`, registrados en `tbl_error_calidad`).
* Sin `modo_bomba`/`modo_iluminacion`/`config_version`: el firmware no los reporta, quedan `null` (no se asume «AUTO»).
* Límites: línea ≤ 512 B (`SERIAL_MAX_LINE_BYTES`), bloque ≤ 24 líneas, bloque abierto > 5 s sin cerrar → descartado.

## Identidad y fecha de medición

El firmware de texto emite lecturas sin sesión de arranque, secuencia ni hora UTC. El adaptador:

* sintetiza `sesion_arranque = adp-<10 hex>` (marcada `es_sintetica` en la base) y `secuencia` monótona;
* detecta un reinicio de la placa por el banner de la ROM (`rst:0x…`, `ets Jun  8 2016…`) y abre **otra** sesión (secuencia vuelve a 1);
* un reinicio del backend también crea otra sesión: jamás se confunde con duplicados;
* sin `recorded_at` aplica la política de procedencia ([ADR-0011](../docs/adr/0011-procedencia-de-la-fecha-de-medicion.md)): `fecha_medicion = NULL`, la hora de recepción es la referencia y la UI dice «Recibido».

## Resiliencia

Reconexión automática con *backoff* exponencial (1 s → 30 s, se restablece al recibir un bloque válido); detección
de desconexión USB (error de E/S) y de estancamiento (`SERIAL_STALL_TIMEOUT_S` sin bytes → cierra y reabre);
un único aviso de «fuera de línea» por caída; cierre limpio del puerto al detener el backend; la cola hacia el
bucle asyncio es acotada (descarta lo más antiguo).

## Seguridad al abrir el puerto

* Con firmware de texto, el adaptador permanece en modo de lectura. Con v1, primero recibe un `tel` y consulta `caps.get`. Una orden requiere `SERIAL_COMMANDS_ENABLED=true` y una capacidad vigente del mismo arranque.
* DTR y RTS se fijan en bajo antes de abrir y se reafirman al abrir. En placas con auto-reset esas señales gobiernan `EN` y `GPIO0`.
* El arranque inicializa bomba, luz, buzzer y LED apagados. La tarea de control exige dos muestras seguras para que arranque la bomba y aplica el reposo de 5 s después de una parada.
* Las pruebas de enlace usan puertos simulados y tramas grabadas.

## Capacidades

Con el firmware de texto, la API responde `409 DEVICE_READ_ONLY` a las órdenes. Con v1, la interfaz y el backend habilitan exclusivamente las órdenes declaradas. La configuración remota está bloqueada en ambas versiones. En cuanto el enlace deja de entregar telemetría v1 vigente, se suspenden las órdenes hasta volver a negociar.
