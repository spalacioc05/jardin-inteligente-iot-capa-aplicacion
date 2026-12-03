# Contrato HTTP propuesto · ESP32 ⇄ aplicación

> **ESTADO: PROPUESTO. No está verificado contra el firmware actual.** El firmware existente
> (ESP-IDF 5.3+, FreeRTOS) puede no implementar ninguno de estos *endpoints*. El adaptador
> `DirectHttpAdapter` del backend los consume sólo si el firmware los expone. Mientras tanto la
> aplicación funciona con el simulador. Un HTTP directo **no sustituye** el requisito académico
> de MQTTS: es una ruta alternativa de integración/depuración en la red local.

- Transporte: HTTP/1.1 en la LAN (la ESP32 no debe exponerse a Internet). Formato: JSON UTF-8.
- Autenticación opcional: `Authorization: Bearer <token>` o Basic (`DEVICE_HTTP_TOKEN` /
  `DEVICE_HTTP_USERNAME` + `DEVICE_HTTP_PASSWORD` en el `.env` del backend).
- Esquemas: [telemetry](telemetry.schema.json) · [command](command.schema.json) ·
  [command-ack](command-ack.schema.json) · [config](config.schema.json).
- Las lecturas inválidas se envían como `null`, nunca como `0`.
- La ESP32 conserva la autoridad final sobre GPIO y protecciones (4 cm, 5 cm, 30 s, 5 s).

| Método | Ruta | Descripción | Respuesta |
|---|---|---|---|
| GET | `/api/status` | Estado de salud: `{"device_id","uptime_s","firmware","wifi_rssi"}` | 200 JSON |
| GET | `/api/telemetry` | Última telemetría (contrato v1). Debe incluir `sesion_arranque`, `secuencia` y `recorded_at` (UTC con zona) sólo si el reloj está sincronizado; si no, el adaptador sintetiza la identidad (`adp-…`) | 200 [telemetry] |
| GET | `/api/config` | Configuración aplicada: `{"version":n,"values":{…}}` | 200 [config] |
| PUT | `/api/config` | Aplica configuración. Eco `{"version","values"}` = confirmación real | 200 / 409·422 si la rechaza |
| POST | `/api/commands` | Entrega una orden. Responde con la confirmación (o 202 sin cuerpo si confirmará por otra vía) | 200 [command-ack] · 202 |

Las rutas son configurables (`DEVICE_HTTP_PATH_*`). Timeouts de HTTPX: 3 s (conexión 2 s).
Tras 3 fallos consecutivos el adaptador marca el dispositivo **fuera de línea** y reintenta con
*backoff* exponencial (máx. 30 s).

## Ejemplos

```bash
curl -s http://192.168.1.50/api/telemetry
curl -s http://192.168.1.50/api/config

curl -s -X PUT http://192.168.1.50/api/config -H 'content-type: application/json' -d '{
  "version": 4,
  "values": {"umbral_humedad_suelo_pct": 45, "umbral_iluminacion_pct": 3,
             "duracion_manual_s": 10, "intervalo_telemetria_s": 5}}'

curl -s -X POST http://192.168.1.50/api/commands -H 'content-type: application/json' -d '{
  "schema_version": 1, "command_id": "7c0d3a52-5e1b-4f0e-9a64-3b1f6d2e8c11", "device_id": "ESP32_Jardin_Nodo1",
  "comando": "RIEGO_MANUAL", "estado": "ON", "duracion_s": 10,
  "expires_at": "2026-12-03T15:00:20Z"}'
# → {"command_id":"7c0d3a52-5e1b-4f0e-9a64-3b1f6d2e8c11","estado":"RECHAZADO","motivo":"NIVEL_TANQUE_INSUFICIENTE","bomba":false}
```

## Reglas que el firmware debería cumplir

1. Ignorar (responder `EXPIRADO`) toda orden cuyo `expires_at` ya pasó.
2. No ejecutar dos veces un `command_id` repetido: reenviar la confirmación original.
3. Rechazar `RIEGO_MANUAL ON` si el tanque (≥ 4 cm / sensor inválido), el suelo (≥ umbral) o el
   reposo lo impiden, y detener la bomba si esas condiciones aparecen durante la operación.
4. `duracion_s` ∈ [1, 30]; la bomba nunca queda activa indefinidamente.
5. La pérdida de comunicación no detiene el control autónomo.
