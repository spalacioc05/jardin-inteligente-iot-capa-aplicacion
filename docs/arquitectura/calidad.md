# Escenarios de calidad

| Atributo | Escenario | Respuesta del diseño | Verificación |
|---|---|---|---|
| Seguridad | Una orden manual intenta regar con el tanque ≥ 4 cm | Bloqueada con motivo; auditada; el firmware decide en última instancia | `test_rules.py`, E2E de órdenes |
| Seguridad | Acceso desde la LAN sin credenciales | El arranque falla si `HOST` no es loopback sin `ALLOW_LAN` + `AUTH_MODE=token` | `test_api.py` |
| Seguridad | Un usuario cloud lee datos de otro jardín | RLS + membresías; sólo `api_schema` expuesto | `test_supabase_local_authz.py` (JWT reales, PostgreSQL/PostgREST/GoTrue locales) |
| Integridad | Reintento del mismo mensaje | Rechazado por `uq_telemetria_dedup`; queda un error `DUPLICADO` | `test_data_model.py` |
| Integridad | Mensajes desordenados | `tbl_estado_actual` sólo avanza con `(orden, secuencia)` mayor | `test_data_model.py` |
| Integridad | Reinicio del ESP32 (secuencia vuelve a 0) | Nueva sesión de arranque ≠ duplicado | `test_data_model.py` |
| Fiabilidad | Pérdida de Internet | Outbox con backoff; el modo local sigue funcionando | `test_sync.py` |
| Fiabilidad | Dispositivo desconectado | Estado OFFLINE tras `OFFLINE_AFTER_S`; alerta; órdenes bloqueadas | `test_simulator_flow.py` |
| Veracidad | Sensor en fallo | Se guarda `NULL` + calidad INVALIDA; nunca 0 | `test_data_model.py` |
| Veracidad | Datos del simulador | Etiqueta `SIMULADO` permanente en UI, CSV, API y BD (FK compuesta) | `test_data_model.py`, E2E |
| Mantenibilidad | Añadir un estado de catálogo | Sólo se agregan filas (migración nueva); paridad Python/SQLite/Supabase verificada | `test_supabase_parity.py` |
| Usabilidad | Móvil, tableta, escritorio; claro/oscuro | Diseño responsivo con tokens; contraste AA | Capturas en [`docs/capturas`](../capturas/) |
