# Versión 2.0 — módulos, métodos y límites

Este documento describe lo añadido en la evolución 2.0 sobre la capa de aplicación. Todo el análisis es **determinista**
(mismos datos ⇒ mismo resultado), corre en el navegador sobre la telemetría ya almacenada y **no usa servicios de pago ni IA externa**.
Regla transversal: datos **reales y simulados nunca se mezclan** (las funciones lanzan error o filtran por origen) y todo dato simulado se rotula.

## Mapa de módulos

```mermaid
flowchart TB
  subgraph Fuentes
    TEL[(Telemetría cruda<br/>paginada · ventana 2–48 h · tope declarado)]
    AGG[(Series agregadas<br/>≤ 5000 puntos · SQLite y Supabase)]
    EVT[(Eventos)]
    CMD[(Órdenes)]
    MNT[(Bitácora de mantenimiento)]
  end
  TEL --> SAM[samples.ts]
  SAM --> CYC[cycles.ts] --> WAT[water.ts]
  SAM --> PRD[prediction.ts]
  CYC & PRD --> REC[recommendations.ts]
  TEL --> DIA[diagnostics.ts]
  AGG --> HIS[history.ts<br/>calor · dispersión · correlación · períodos · cobertura]
  EVT --> IRR[irrigation.ts<br/>ciclos desde PUMP_START/STOP]
  IRR & AGG --> SUS[sustainability.ts<br/>agua nominal diaria y semanal]
  CMD & TEL --> CTL[controlState.ts<br/>solicitado vs reportado · capacidad del adaptador]
  ENG --> EXP[experiments.ts<br/>comparar y exportar]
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
| Análisis avanzado | `/analisis` | series agregadas (mapa de calor, dispersión, correlación, períodos, cobertura) |
| Análisis de riego | `/riego` | eventos de bomba (paginados) + humedad agregada |
| Sostenibilidad | `/sostenibilidad` | ciclos nominales diarios/semanales + cobertura |
| Línea de tiempo | `/linea-de-tiempo` | eventos + órdenes + ciclos + mantenimientos |
| Diagnóstico de datos | `/diagnostico` | calidad de la telemetría |
| Laboratorio virtual | `/laboratorio` | simulación local, sin escribir en el backend |
| Notificaciones | `/notificaciones` | eventos (abiertas / resueltas) |
| Mantenimiento | `/mantenimiento` | bitácora (SQLite local o Supabase) |
| Informes | `/informes` | todo lo anterior, imprimible |

## Gemelo digital

* La escena sigue las **fotografías del prototipo**: placa gris con una placa negra bajo las dos cajas traseras, bandeja abierta con listón y matera, caja de circuitos
  (3 LED en fila —rojo al fondo, amarillo, verde al frente— y buzzer en la tapa), caja del tanque (HC-SR04 y orificio de la manguera en la tapa), columna curva con brazo
  ranurado e iluminación, DHT11 en el borde derecho de la bandeja y un módulo azul con potenciómetro suelto. Las cajas se dibujan cerradas. La matera con la planta, la bomba
  (dentro del tanque) y la ESP32 (dentro de su caja) no se ven en las fotos y son conceptuales. La ubicación exacta de la fotorresistencia y de la iluminación está
  **pendiente de confirmar** (se rotulan «aprox.»). Las proporciones del modelo 3D son plausibles, **no dimensiones medidas**.
* **No es una imagen:** cada elemento se deriva del estado reportado (`twinModel.ts` → `twinVisuals.ts`). Luz, flujo de la manguera, LED, buzzer, conexión y distancia cambian en vivo
  (WebSocket local / Realtime de Supabase) y sin recargar. Sin telemetría, datos desactualizados o dispositivo desconectado, todo
  es **desconocido** (atenuado con trama), nunca «apagado». El tanque se muestra por zonas (2–4 / 4–5 / > 5 cm), sin porcentaje de llenado ni volumen. El flujo animado de la manguera
  solo indica que la bomba **reporta** estar encendida: no es una medición de caudal. La humedad del suelo (tono de la tierra), la luz y la temperatura son indicadores **relativos**.
* El estado mostrado es lo que el dispositivo **reporta**, no lo que se pidió: una orden sólo se considera ejecutada cuando el dispositivo la confirma.

### Vista 3D interactiva (`/gemelo`, selector «3D interactivo / Esquema 2D»)

* Tecnologías (versiones exactas): `three` 0.187.0, `@react-three/fiber` 9.8.2, `@react-three/drei` 10.7.9, `@types/three` 0.187.0 (peer deps de React 19 verificadas con `npm ls`).
  Sin servicios externos: iluminación y entorno **procedurales** (PMREM sobre paneles emisivos; no se usa `Environment preset`, que descarga HDRI de un CDN), texturas generadas en canvas.
* Interacción: órbita 360°, zoom, desplazamiento, clic/toque con resaltado y marco de selección, enfoque automático de la cámara, vistas isométrica/frontal/superior/lateral,
  restablecer, pantalla completa (API nativa con alternativa CSS), vista **explosionada** animada, **carcasas transparentes** (ESP32, relé y bomba seleccionables por dentro), etiquetas
  accesibles (botones HTML) y alternancia con el SVG. Teclado: botones de vista y lista accesible de componentes (17 piezas).
* Panel de inspección (`ComponentInspector`): nombre, función, estado, medición, unidad, última actualización, calidad, GPIO (solo del inventario), umbrales vigentes,
  eventos relacionados (`listEvents`), histórico de 2 h (`getSeries`) e información técnica. Lo que no existe se dice «Sin dato».
* El visor lleva el rótulo permanente **SIMULADO** dentro del propio lienzo cuando el origen es simulado.

**Arquitectura de archivos** (`frontend/src/features/twin/`)

| Archivo | Papel |
| --- | --- |
| `twinModel.ts` | modelo de estados (amplía con `rele`, `base`, `bandeja`, `columna` y `readings` numéricas; compatible con el SVG) |
| `twinVisuals.ts` | derivación **pura** de estados visuales (on/off/desconocido), color de la tierra, marcador del tanque y atributos `data-*` |
| `DigitalTwin3D.tsx` | punto de entrada público: `React.lazy` + `Suspense`, detección de WebGL, `ErrorBoundary`, alternativa SVG con aviso y «Reintentar 3D» |
| `three/TwinViewer3D.tsx` | visor (chunk `three`): barra de controles, lienzo, rótulos y superposiciones HTML |
| `three/Scene.tsx` · `GardenModel.tsx` · `TwinPart.tsx` | luces, sombras, controles; ensamblaje; contenedor de cada pieza (id estable, interacción, trama de «desconocido») |
| `three/StructureModel`, `WaterTank`, `ElectronicsBox`, `ESP32Model`, `RelayModule`, `IndicatorModels`, `SensorModels`, `PlantModel`, `LightingSystem`, `IrrigationPump`, `IrrigationTube` | geometrías programáticas por pieza |
| `three/registry.ts` · `layout.ts` · `cameraViews.ts` | datos: etiquetas, anclas, enfoque, desplazamientos de la vista explosionada, vía GLB, vistas de cámara |
| `three/CameraController`, `ExplodedView`, `SensorMarker`, `LabelLayer`, `ProceduralEnvironment` | animaciones suaves (damp), marco de selección, etiquetas proyectadas, entorno |
| `ComponentInspector.tsx` · `inspectorData.ts` | panel de inspección y su lógica pura |
| `labAdapter.ts` | `labFrameToTwinModel(sample)`: laboratorio → mismo `TwinModel` |

**Sustituir una pieza por un GLB.** Hoy no hay modelos externos. Para usar uno: copiar el archivo a `frontend/public/models/` y declararlo en `GLB_MODELS` de `three/registry.ts`
(`{ esp32: 'models/esp32.glb' }`). `GlbOrProcedural` (`three/GlbModel.tsx`) prefiere el GLB —cargado con `useGLTF` sin Draco, desde un chunk aparte— y, si la carga falla, mantiene
la geometría procedural. El modelo debe estar en las mismas unidades y origen de escena (`three/layout.ts`); el id de la pieza y su interacción no cambian.

**Rendimiento.** `dpr` limitado a [1, 1.75], bucle `frameloop="demand"` (solo renderiza al cambiar el estado o durante animaciones), pausa con la pestaña oculta o el visor fuera de pantalla, sombras
de contacto de un solo fotograma, materiales y texturas compartidos. `three`, `@react-three/*` y sus dependencias van en el chunk `three`, que solo se descarga al abrir la vista 3D
(el Resumen y el resto de páginas no lo cargan; se comprueba en E2E).

**Límites.** Geometrías y proporciones conceptuales; matera y planta no están en las fotos; LDR e iluminación aproximados; el cableado del relé no está confirmado; sin hardware real (solo simulador);
sin calibración del tanque (zonas cualitativas); el flujo animado no mide caudal; WebGL por software (SwiftShader) en las pruebas, por lo que no se midieron fotogramas por segundo en GPU real.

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

## Históricos largos sin el tope de 500 filas / 2 h

El tope anterior se retiró con **consultas acotadas**, no descargando todo:

* **Series agregadas**: `GET /devices/{id}/telemetry/series` acepta `bucket_s` (≥ 10 s, ≤ 5000 puntos; si no, `422 TOO_MANY_POINTS` con el intervalo mínimo). Es el mismo contrato que
  `fn_agregar_telemetria` de Supabase (sin migración nueva): el frontend pide `bucketS` y `chooseBucketS` elige el menor intervalo estándar con ≤ 2500 puntos (≤ 1 h de resolución hasta 90 días).
* **Telemetría cruda paginada** (`rangeFetch.ts`): páginas de 1000 filas (límite del backend local y de PostgREST), páginas en paralelo (≤ 4) y **tope declarado de 20 000 filas**; si se alcanza,
  la pantalla y el informe lo dicen (`truncated`). Inteligencia, Diagnóstico e Informes ofrecen ventana de 2, 6, 24 o 48 h.
* **Eventos de bomba paginados** (200 por página, tope 5000) para los ciclos de rangos largos.
* Para períodos mayores se usan las páginas de Análisis (agregados), no filas crudas: los E2E comprueban que **no** se piden filas crudas.

## Análisis avanzado (`/analisis`)

Mapa de calor por **hora local de Bogotá (UTC−5) × día de la semana o fecha** (promedio ponderado por muestras; las celdas sin datos van rayadas, no a cero), dispersión con recta de ajuste y R²,
matriz de correlación de Pearson (N/D con < 3 pares o variable constante; «no implica causalidad»), comparación contra el período anterior o la misma ventana de la semana anterior
(diferencias en pp para indicadores relativos) y **cobertura temporal por presencia** (sin suponer una cadencia fija; huecos mayores y mapa de presencia por hora).

## Análisis de riego (`/riego`) y sostenibilidad (`/sostenibilidad`)

Los ciclos se arman con eventos `PUMP_START`/`PUMP_STOP`; la duración sale de `details.duration_s` del `PUMP_STOP` (derivada de marcas de tiempo, ± un intervalo de muestreo). Arranques sin parada y
paradas sin duración se cuentan aparte y **no suman litros**. Se muestran frecuencia diaria (con días en cero), distribución de duraciones (mín., mediana, P90, máx.), comparación con el período anterior, duración de cada
ciclo y la **variación de humedad** antes/después de cada ciclo con la resolución del intervalo declarada (con intervalos largos es tendencia, no efecto de un ciclo).
Sostenibilidad suma litros **nominales** (240 L/h, no medidos) por día y por semana (lunes–domingo, semanas parciales marcadas), con **cobertura** (telemetría presente, ciclos con duración, huecos) y una lista fija de **limitaciones**;
no afirma ahorro porque no hay línea base comparable.

## Control manual

Cada actuador separa lo **solicitado** (última orden) de lo **reportado** por el dispositivo, con la fase (esperando confirmación, confirmada, rechazada, expirada, estado distinto); sin telemetría es «Desconocido».
Cada botón deshabilitado explica sus motivos (permiso, conexión, tanque, suelo, modo, reposo). El riego exige un diálogo de confirmación (dispositivo, duración, agua nominal, rótulo SIMULADO).
El panel de **capacidad del adaptador** sale del código de cada adaptador: RainMaker no cambia el modo ni confirma ejecución (sólo por coincidencia del parámetro reportado); HTTP y MQTT esperan el acuse de la ESP32; ninguno tiene validación con hardware real.

## Laboratorio: experimentos

Hasta 6 ejecuciones guardadas **sólo en memoria** (se pierden al cerrar la pestaña), comparables aunque cambie el escenario, con superposición de trazas, parámetros distintos explicados y exportación CSV/JSON
(`origen=laboratorio_virtual`, `simulado=true` en cada fila). El módulo sigue sin importar servicios ni hooks de datos (lo verifica un test estático).

## Evidencia de pruebas (ejecutadas el 3 dic 2026)

| Suite | Resultado |
|---|---|
| Backend (`pytest`, sin la suite de autorización) | 229 pasan |
| Frontend (`vitest`) | 364 pasan (42 archivos) |
| E2E (Playwright, backend real con simulador, SQLite temporal, puerto y compilación aislados) | 49 pasan, 1 omitido (capturas del gemelo 3D, sólo con `E2E_CAPTURAS=1`); incluye análisis avanzado, riego, sostenibilidad, control, experimentos del laboratorio y gemelo 3D con WebGL por software |
| Autorización contra PostgreSQL local (JWT reales, `test_supabase_local_authz.py`) | 24 pasaron el 3 dic 2026 antes de esta ampliación; no se volvieron a ejecutar tras ella (PostgreSQL 15 local; Cloud usa 17) |

## Limitaciones

* Nada se ha probado contra el **hardware real**: todo lo que "sigue al dispositivo" se verificó con el simulador y el mismo canal de datos (adaptadores → tiempo real).
* Las analíticas sobre telemetría cruda cubren 2–48 h con tope de 20 000 filas (declarado en pantalla); los períodos largos usan agregados (promedios por intervalo) y no permiten re-muestrear por debajo del intervalo elegido.
* La paginación por desplazamiento puede repetir u omitir filas si llegan datos nuevos mientras se pagina (el análisis de ventanas se vuelve a calcular cada 30–120 s).
* La variación de humedad por ciclo tiene la resolución del intervalo agregado (≥ 30 s): no es una medición instantánea.
* La migración 9 **no está aplicada en Supabase Cloud** (ver README, «Despliegue de la migración 9»).
* Humedad del suelo y luz son indicadores **relativos**; la distancia ultrasónica no equivale a porcentaje de llenado.
* No hay prueba automática de autorización contra Cloud; la local usa PostgreSQL 15.
* Pendiente: integración de clima (opcional, no implementada).
