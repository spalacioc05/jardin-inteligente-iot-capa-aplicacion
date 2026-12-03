# ADR-0004 — Adaptadores por protocolo y contratos versionados
**Estado:** aceptada. Simulador, HTTP directo, MQTT (TLS 8883) y RainMaker implementan el mismo puerto.
LoRaWAN queda sólo como punto de extensión. Los contratos JSON Schema viven en `contracts/` y tienen pruebas.
**Honestidad:** el contrato HTTP y los tópicos «propuestos» de MQTT no están verificados con el firmware; RainMaker
se basó en el código del cliente oficial y está *pendiente de validación física*.
