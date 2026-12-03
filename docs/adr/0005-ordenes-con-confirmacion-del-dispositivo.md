# ADR-0005 — Órdenes con caducidad, idempotencia y confirmación del dispositivo
**Estado:** aceptada. Una orden sólo es `CONFIRMADO` cuando el dispositivo lo confirma (ack). Identificador UUID
generado por el cliente (idempotencia), `fecha_expiracion`, estados terminales que no retroceden. Sin ack → `EXPIRADO`.
Los mensajes de actuación **no se retienen** en MQTT. Las protecciones del firmware prevalecen sobre cualquier orden remota.
