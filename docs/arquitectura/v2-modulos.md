# Versión 2.0 — módulos, métodos y límites

Este documento describe lo añadido en la evolución 2.0 sobre la capa de aplicación. Todo el análisis es **determinista**
(mismos datos ⇒ mismo resultado), corre en el navegador sobre la telemetría ya almacenada y **no usa servicios de pago ni IA externa**.
Regla transversal: datos **reales y simulados nunca se mezclan** (las funciones lanzan error o filtran por origen) y todo dato simulado se rotula.

## Mapa de módulos

```mermaid
flowchart TB
  subgraph Fuentes
    TEL[(Telemetría reciente<br/>≤ 500 filas · 2 h)]
    EVT[(Eventos)]
    CMD[(Órdenes)]
    MNT[(Bitácora de mantenimiento)]
  end
  TEL --> SAM[samples.ts]
  SAM --> CYC[cycles.ts] --> WAT[water.ts]
  SAM --> PRD[prediction.ts]
  CYC & PRD --> REC[recommendations.ts]
  TEL --> DIA[diagnostics.ts]
  EVT & CMD & MNT & CYC & SAM --> TLN[timeline.ts<br/>¿Por qué ocurrió esto?]
  EVT --> NOT[notifications.ts]
  CYC & WAT & REC & DIA & PRD --> RPT[report.ts<br/>JSON · CSV · impresión/PDF]
  FW[firmware.ts<br/>réplica TS del control] --> ENG[engine.ts<br/>laboratorio virtual]
  ST[estado reportado] --> TWN[twinModel.ts → DigitalTwin.tsx]
```

| Página | Ruta | Fuente de datos |
|---|---|---|
| Resumen (centro de operaciones) | `/` | estado + inteligencia en vivo + gemelo compacto |
| Gemelo digital | `/gemelo` | estado **reportado** por el dispositivo (tiempo real) |
| Centro de inteligencia | `/inteligencia` | ciclos, agua, predicción, recomendaciones |
| Línea de tiempo | `/linea-de-tiempo` | eventos + órdenes + ciclos + mantenimientos |
| Diagnóstico de datos | `/diagnostico` | calidad de la telemetría |
| Laboratorio virtual | `/laboratorio` | simulación local, sin escribir en el backend |
| Notificaciones | `/notificaciones` | eventos (abiertas / resueltas) |
| Mantenimiento | `/mantenimiento` | bitácora (SQLite local o Supabase) |
| Informes | `/informes` | todo lo anterior, imprimible |

## Gemelo digital

* La escena sigue las **fotografías del prototipo**: placa gris con bandeja y matera, caja de circuitos (3 LED y buzzer en la tapa), caja del tanque
  (HC-SR04 y salida de manguera en la tapa), columna con brazo e iluminación. Las cajas se dibujan cerradas. La planta/matera, la bomba (dentro del tanque)
  y la ESP32 (dentro de su caja) no se ven en las fotos y son conceptuales. La ubicación exacta de la fotorresistencia y de la iluminación está **pendiente de confirmar**.
* **No es una imagen:** cada elemento se deriva del estado reportado (`twinModel.ts`). Luz, flujo de la manguera, LED, buzzer, conexión y distancia cambian en vivo
  (WebSocket local / Realtime de Supabase) y sin recargar; se comprueba en `tests/e2e/gemelo-en-vivo.spec.ts`. Sin telemetría, datos desactualizados o dispositivo desconectado, todo
  es **desconocido** (atenuado), nunca «apagado». El tanque se muestra por zonas (2–4 / 4–5 / > 5 cm), sin porcentaje de llenado.
* El estado mostrado es lo que el dispositivo **reporta**, no lo que se pidió: una orden sólo se considera ejecutada cuando el dispositivo la confirma.

## Ciclos de riego, agua y predicción

* **Ciclo:** completo sólo si se observan arranque y parada contiguos (sin hueco > max(30 s, 4 × intervalo) ni cambio de sesión). Si no, *incompleto* (duración desconocida) o *activo*.
  Incertidumbre ± un intervalo de muestreo. Causa de arranque = modo reportado; causa de parada = **inferida**.
* **Agua nominal:** `L = s × 240 / 3600` (caudal nominal del fabricante; **no hay caudalímetro**). Se distinguen caudal nominal, volumen estimado y volumen medido (no disponible). No se afirma ahorro.
* **Predicción:** mínimos cuadrados sobre el tiempo real de la última sesión; ≥ 12 mediciones y ≥ 15 min; excluye riego + 120 s; rechaza datos de > 120 s;
  no informa cruces a > 6 h; R² es descriptivo (no es una probabilidad). Nunca emite órdenes. Si no hay evidencia suficiente, lo dice.
* **Recomendaciones:** reglas `R-DATOS-01`, `R-TANQUE-01..03`, `R-SENS-01`, `R-SUELO-01..03`, `R-RIEGO-01..02`, `R-LUZ-01`, con evidencia, acción y tipo (observación/hipótesis).

## Diagnóstico de datos

Opera sobre una ventana acotada y declara qué midió. Cadencia = mediana del intervalo por sesión; *hueco* = intervalo > max(30 s, 4 × cadencia);
*completitud* = recibidos / enviados según la secuencia (la medida más fiable de pérdida); *disponibilidad* = recibidos / esperados;
*validez* por sensor = lecturas con valor y calidad OK / mensajes. Detecta rachas planas y saltos bruscos (heurísticas documentadas, no normas del fabricante).
Hallazgos `D-*` (frescura, disponibilidad, huecos, reinicios, duplicados, secuencia, hora no fiable). Con < 10 mensajes el veredicto es «sin datos suficientes».

## Línea de tiempo y «¿Por qué ocurrió esto?»

Une eventos, órdenes, ciclos y mantenimientos. Cada frase de explicación declara su **base**:

| Base | Significado |
|---|---|
| Reportado | lo informó el dispositivo (telemetría, evento, confirmación) |
| Inferido | lo deduce la aplicación a partir de lo reportado; puede ser incorrecto |
| Regla del firmware | regla documentada, no una medición del momento |
| Registrado por una persona | texto de la bitácora; no es una medición |

El contexto de telemetría sólo se usa si hay una muestra a ≤ 30 s **antes** del instante; si no, se declara «sin telemetría cercana» en lugar de inventar.

## Notificaciones internas

Derivadas de eventos, sin mensajería externa. **Resolución ≠ reconocimiento:** una alerta se *resuelve* cuando el dispositivo informa la recuperación
(`TANK_NORMAL`, `SENSOR_RECOVERED` del mismo sensor, `DEVICE_ONLINE`); *reconocer* sólo indica que una persona la vio, se guarda en el navegador
(`localStorage`; no existe tabla de reconocimientos) y **no** la cierra.

## Laboratorio virtual

`firmware.ts` reimplementa `PumpController`/`LightController` del modelo de referencia Python (`backend/app/domain/firmware_model.py`). Doce escenarios
deterministas (operación normal, riego automático, tanque bajo, emergencia, fallo de ultrasónico, fallo de suelo, oscuridad, 30 s + reposo 5 s, tanque que se agota,
manual rechazado por seguridad, manual en automático, fallo y recuperación). **No envía nada al backend ni a ningún actuador** (lo verifica el E2E interceptando la red).
**Paridad demostrada:** `backend/tests/test_lab_parity_fixture.py` genera vectores dorados (5 guiones × 600 pasos) desde Python; `firmware.test.ts` los reproduce paso a paso;
si el modelo de referencia cambia, el test Python falla hasta regenerar con `REGENERATE_LAB_PARITY=1`. Esto demuestra paridad con el **modelo**, no con el firmware real.

## Informes

Imprimible (`window.print()` → «Guardar como PDF»), JSON y CSV de ciclos. Siempre rotula el origen (`SIMULADO_` en el nombre y en el documento), incluye notas de
limitaciones (agua nominal, indicadores relativos) y neutraliza fórmulas en el CSV. La vista de impresión oculta la interfaz.

## Bitácora de mantenimiento

Registro humano **append-only**: sólo puede *anularse* (con motivo), nunca editarse ni borrarse. Migración 9 de Supabase (`tbl_mantenimiento`, `tbl_tipo_mantenimiento`,
vistas `security_invoker`, RPC `fn_registrar_mantenimiento` / `fn_anular_mantenimiento`, RLS forzada, auditoría `maintenance.create|void`, 60 registros/hora/usuario) y su espejo local
(Alembic `0002`, trigger de sólo anulación, mismas validaciones en `maintenance_service.py`). Operador/administrador registran; anula el administrador o quien lo registró.
No contiene mediciones y **no se sincroniza** entre SQLite y Supabase (registros independientes).

## Evidencia de pruebas (ejecutadas el 3 dic 2026)

| Suite | Resultado |
|---|---|
| Backend (`pytest`) | 253 pasan |
| Frontend (`vitest`) | 250 pasan |
| E2E (Playwright, backend real con simulador, SQLite temporal) | 26 pasan (incluye mantenimiento, línea de tiempo, notificaciones, gemelo en vivo, laboratorio, informes) |
| Autorización contra PostgreSQL local (JWT reales, `test_supabase_local_authz.py`) | 24 pasan (PostgreSQL 15 local; Cloud usa 17) |

## Limitaciones

* Nada se ha probado contra el **hardware real**: todo lo que "sigue al dispositivo" se verificó con el simulador y el mismo canal de datos (adaptadores → tiempo real).
* Análisis limitado a ≤ 500 filas / 2 h de telemetría reciente.
* La migración 9 **no está aplicada en Supabase Cloud** (ver README, «Despliegue de la migración 9»).
* Humedad del suelo y luz son indicadores **relativos**; la distancia ultrasónica no equivale a porcentaje de llenado.
* No hay prueba automática de autorización contra Cloud; la local usa PostgreSQL 15.
* Pendiente (no implementado): históricos avanzados (mapa de calor, dispersión, correlaciones), visualizaciones de ciclos (distribución, frecuencia diaria), consumo nominal diario/semanal, mejoras de UX del control manual y clima opcional.
