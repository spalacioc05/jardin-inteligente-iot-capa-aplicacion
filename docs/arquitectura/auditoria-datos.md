# Auditoría de datos quemados (3 dic 2026)

**Criterio de aceptación:** toda función productiva consume datos reales (APIs, telemetría, base de datos o configuración
persistida). Sin información suficiente se muestra «N/D» / «Sin datos». Se conservan sólo constantes técnicas justificadas,
elementos visuales y datos de prueba aislados.

Método: revisión manual del código no-test (frontend y backend) buscando valores de reserva (`?? 50`), series o estados
generados, contadores fijos, textos de resultados estáticos y mocks en rutas productivas; clasificación
CORREGIR / JUSTIFICADO / DUDOSO. Resultado general: **sin series ni estados sintéticos en rutas reales**; `services/index.ts` sólo elige entre `localService` y `cloudService`; las analíticas devuelven `null`/«N/D»
sin datos. Hallazgos puntuales corregidos en el commit «fix(datos)»:

| # | Hallazgo | Corrección |
|---|---|---|
| 1 | `Control`: el modo `null` se mostraba como «Automático» | Ningún modo seleccionado + «Modo no reportado por el dispositivo»; la luz sólo se bloquea con modo `AUTO` explícito |
| 2 | `useSoilThreshold` devolvía `50` si la configuración no había cargado | Devuelve `null`; Dashboard, Control, Monitorización, Riego, Línea de tiempo, Inteligencia e Informes muestran «Umbral no disponible» y no calculan con valores supuestos (`useThresholds` indica además si el valor está *confirmado* por el dispositivo) |
| 3 | Umbral de luz `?? 3` en Inteligencia/Informes | Igual que el anterior: sin configuración no hay recomendaciones ni informe |
| 4 | Duración manual `?? 10` precargada | Campo vacío y aviso «Configuración no disponible» |
| 5 | Modo nube: contadores del adaptador en 0, retención 30 d y persistencia 10 s fijos | `null` y mensajes «no disponible desde la nube» |
| 6 | Histórico: «0 ciclos / 0 s» si el resumen fallaba | «N/D» |
| 7 | Dashboard: «0 alertas» si la consulta fallaba | «N/D» |
| 8 | Nube: calidad de datos «sin incidencias» ante error de la vista | Lanza «no disponible con esta fuente» (la UI lo muestra como tal) |
| 11 | «Configuración activa» mostraba valores sólo deseados como activos | Rótulo «deseados (sin confirmar por el dispositivo)» |
| 12 | `50.0` duplicado en `ingest.py` | Usa `DEFAULT_SOIL_THRESHOLD_PCT` |
| 13 | MQTT: `ok` ausente se tomaba como configuración confirmada | Sólo `ok: true` explícito confirma |
| 14 | El simulador (siempre en línea) se autoseleccionaba antes que el dispositivo real | Se prefiere el dispositivo REAL (en línea → configurado) |

## Resultados de la revisión final

* La ingesta exige booleanos explícitos de bomba, iluminación, buzzer y bloqueo de tiempo. Una trama parcial se conserva localmente como error de calidad y queda fuera de la telemetría consolidada. El puente valida la misma condición en histórico y estado actual. Configure el mapa de RainMaker con las salidas realmente publicadas por el nodo.
* El simulador sigue activo por defecto en desarrollo (`SIMULATOR_ENABLED=true`): es un dispositivo propio, etiquetado `SIMULADO` en UI, API, CSV y BD, y no se sincroniza con la nube por defecto.
* `DEFAULT_PARAM_MAP` de RainMaker es un mapeo supuesto documentado («pendiente de validación»).
* El reconocimiento de notificaciones vive en `localStorage` y la propia UI lo dice («sólo en este navegador»).
* Los resúmenes cloud leen el número exacto de muestras, las fechas de la primera y última y los recuentos de emergencia, fallo de sensor, rechazo y bloqueo de seguridad. Las medias ponderan cada intervalo por sus lecturas válidas.
* El resumen en vivo deja las salidas en N/D al desconectarse. El histórico conserva las últimas muestras con sus fechas y procedencia.
* El gemelo usa el perfil botánico vigente. Una hipótesis de identificación sólo aparece como sugerencia para el montaje físico correspondiente. El indicador del tanque usa distancia y zonas de seguridad. El trazo de manguera refleja el estado de la bomba como inferencia.
* En USB los umbrales visibles provienen de `caps.limits` cuando están disponibles. El firmware evalúa las protecciones físicas. Los datos botánicos documentan cuidados y quedan fuera de esa lógica.

**Constantes justificadas (no son datos):** reglas del firmware (4 y 5 cm, 2–400 cm, 30 s, 5 s, umbral de luz 3 %, suelo 50 %),
calibración ADC provisional del suelo (rotulada), caudal nominal 240 L/h («nominal, no medido»), heurísticas documentadas de
diagnóstico/predicción/recomendaciones, catálogos y etiquetas, modelos 3D (apariencia) y el laboratorio virtual (rotulado
«SIMULADO · LABORATORIO», identificador propio). Datos de prueba: sólo en `*.test.*`, `backend/tests`, `frontend/src/test`.
