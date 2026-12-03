# Jardín IoT — Capa de aplicación

Aplicación web y API para monitorizar y operar el **Jardín Inteligente IoT** (Universidad de Antioquia):
telemetría de suelo, tanque, luz y clima; control manual seguro de bomba e iluminación; configuración
versionada; históricos con exportación CSV; alertas y diagnóstico de dispositivos.

Este repositorio es la **capa de aplicación**. La capa de percepción (firmware/hardware ESP32) está en
[spalacioc05/jardin-inteligente-iot-capa-percepcion](https://github.com/spalacioc05/jardin-inteligente-iot-capa-percepcion).

> **Datos simulados:** el simulador de software permite desarrollar sin hardware. Sus datos se etiquetan
> `SIMULADO` en la interfaz, la API, el CSV y la base de datos, y **no son evidencia experimental**.

## Modos de operación

| | Local | Cloud |
|---|---|---|
| Backend | FastAPI + SQLite + WebSocket local | FastAPI sólo como **puente saliente** (HTTPS) |
| Datos | SQLite | Supabase PostgreSQL (RLS, RPC, Realtime) |
| Frontend | servido por FastAPI o Vite | Cloudflare Pages (estático) |
| Acceso | `127.0.0.1`; LAN sólo con `ALLOW_LAN=true` + `AUTH_MODE=token` | Supabase Auth (admin / operator / viewer) |

## Puesta en marcha local

Requisitos: Python ≥ 3.11 (probado con 3.14), Node ≥ 20 (probado con 24), npm.

```bash
./scripts/setup.sh      # venv + dependencias (PowerShell: scripts\setup.ps1)
./scripts/start.sh      # compila el frontend y sirve todo en http://127.0.0.1:8000
# o, para desarrollar con recarga en caliente:
./scripts/dev.sh        # API :8000 + Vite :5173
```

Arranca con el **simulador activo** y sin autenticación (modo demostración, sólo localhost). Un dispositivo
físico se habilita con `REAL_ADAPTER=http|mqtt|rainmaker` y su configuración (ver `.env.example`).
La documentación interactiva de la API está en `http://127.0.0.1:8000/docs`.

## Pruebas

```bash
./scripts/test.sh                # backend (ruff + pytest) y frontend (tsc, eslint, vitest, build)
E2E=1 ./scripts/test.sh          # además Playwright (levanta el backend real con SQLite temporal)
```

El servidor de Playwright se ejecuta **aislado**: fuerza `CLOUD_SYNC_ENABLED=false`, `REAL_ADAPTER=none` y credenciales
vacías aunque el `.env` del repositorio las tenga, de modo que las pruebas nunca sincronizan con Supabase Cloud ni hablan con hardware.

Con la pila local de Supabase levantada (`supabase start`), `pytest` ejecuta además `tests/test_supabase_local_authz.py`
(autorización con usuarios y JWT reales, contrato por fila del puente); sin ella esas pruebas se omiten.

Las pruebas del backend cubren dominio y reglas del firmware, ingesta (deduplicación, orden, reinicios),
modelo de datos (integridad, catálogos, restricciones, inmutabilidad), contratos JSON Schema, adaptadores,
puente cloud y paridad de catálogos entre Python, SQLite y las migraciones de Supabase.
Playwright instala su navegador con `npx playwright install chromium` (una vez).

## Configuración

Todas las variables están en [`.env.example`](.env.example) y [`frontend/.env.example`](frontend/.env.example)
(sólo marcadores de posición). **Nunca** se versionan secretos; las variables `VITE_*` son públicas.

| Variable | Uso |
|---|---|
| `HOST`, `PORT`, `ALLOW_LAN`, `AUTH_MODE`, `LOCAL_API_TOKENS` | servidor y autenticación local |
| `DATABASE_URL`, `RETENTION_DAYS`, `RAW_RETENTION_DAYS` | persistencia y retención |
| `REAL_ADAPTER`, `DEVICE_HTTP_*`, `MQTT_*`, `RAINMAKER_*` | adaptadores del dispositivo real |
| `SIMULATOR_*` | simulador |
| `CLOUD_SYNC_ENABLED`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY` | puente a Supabase |
| `VITE_DATA_SOURCE`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` | frontend |

Pasos externos para el modo cloud (Supabase, Cloudflare Pages): [`docs/arquitectura/nube.md`](docs/arquitectura/nube.md).

## Estructura

```
backend/     FastAPI · dominio · aplicación · adaptadores · persistencia (Alembic) · pruebas
frontend/    React + TypeScript + Vite + Tailwind · pruebas Vitest y Playwright
contracts/   JSON Schema y contratos HTTP / MQTT / puente
supabase/    migraciones SQL versionadas (modelo de datos v2) y configuración
docs/        arquitectura, modelo de datos (diccionario + ER), ADR, capturas
scripts/     instalación, desarrollo, arranque y pruebas
```

## Documentación

* [Arquitectura](docs/arquitectura/README.md): componentes, despliegue, secuencias, reglas de seguridad.
* [Versión 2.0: módulos, métodos y límites](docs/arquitectura/v2-modulos.md): gemelo, ciclos, predicción, diagnóstico, línea de tiempo, notificaciones, laboratorio, informes y mantenimiento (con diagramas Mermaid y evidencia de pruebas).
* [Diccionario de datos](docs/datos/diccionario-datos.md) y [diagrama ER](docs/datos/diagrama-er.md).
* [Decisiones de arquitectura (ADR)](docs/adr/) y [escenarios de calidad](docs/arquitectura/calidad.md).
* [Contratos](contracts/): [telemetría y eventos](contracts/telemetry.schema.json), [MQTT](contracts/mqtt.md), [HTTP](contracts/http-api.md), [puente](contracts/bridge.md).

## Modelo de datos (v2)

Capas `raw` → `catalog` → `core` → `quality` → `semantic` (+ `api_schema` en Supabase), catálogos relacionales con
identificadores estables, tres fechas separadas (medición, recepción, procesamiento), deduplicación por
`(dispositivo, sesión de arranque, secuencia)`, estado actual que no retrocede ante mensajes fuera de orden,
configuración versionada (deseada vs. aplicada) y órdenes confirmadas por el dispositivo. Los valores inválidos
se guardan como `NULL` con un error de calidad, **nunca como 0**. Detalle en el [diccionario](docs/datos/diccionario-datos.md).

Una base SQLite de desarrollo creada antes del modelo v2 debe borrarse (`backend/data/jardin.db`).

* **Fecha de medición:** si el dispositivo no informa una hora UTC fiable, la medición queda **sin fecha de medición**
  (nunca se rellena con la de recepción) y se guarda su origen; la UI rotula «Recibido» en vez de «Medido» ([ADR-0011](docs/adr/0011-procedencia-de-la-fecha-de-medicion.md)).
* **Inventario** de sensores, actuadores, unidades y GPIO sin duplicar catálogos ([ADR-0012](docs/adr/0012-inventario-sensores-actuadores-gpio.md)).
* **Puente a Supabase:** cada fila se confirma individualmente; las rechazadas se reintentan y quedan registradas ([contrato](contracts/bridge.md)).
* `DATABASE_URL` con ruta SQLite relativa se resuelve respecto de `backend/`, no del directorio de lanzamiento.

## Seguridad

* Escucha sólo en loopback por defecto; LAN exige token. Cabecera `Host` restringida, CORS explícito, límites de tasa en órdenes y configuración.
* Validación TLS siempre activa (MQTT 8883 con CA propia, HTTPS al puente). Sin retención de mensajes de actuación.
* Órdenes con identificador, caducidad e idempotencia; auditoría de acciones; las protecciones del ESP32 prevalecen.
* Supabase: RLS, `REVOKE`/`GRANT` explícitos, sólo `api_schema` expuesto; la clave secreta vive únicamente en el backend.

## Estado y limitaciones conocidas

| Elemento | Estado |
|---|---|
| Backend, simulador, ingesta, modelo SQLite, API, WebSocket | Implementado y probado (ver `scripts/test.sh`) |
| Frontend (18 páginas, claro/oscuro, responsivo) | Implementado; Vitest (364) y Playwright (49 pasan, 1 omitido) contra el backend real con el simulador. Nuevas en 2.0: análisis avanzado, riego, sostenibilidad, laboratorio, diagnóstico, línea de tiempo, notificaciones, mantenimiento, informes |
| Gemelo digital (`/gemelo`) | SVG propio, rehecho según las fotografías del montaje; sigue **en vivo** el estado **reportado** (luz, bomba/manguera, LED, buzzer); lo desconocido no se dibuja como apagado. Matera, bomba y ESP32 son conceptuales; posición de LDR e iluminación por confirmar |
| Centro de inteligencia (`/inteligencia`) | Ciclos de riego, agua **nominal** (240 L/h, no medida), predicción lineal explicable y recomendaciones por reglas. Calculado en el navegador sobre telemetría paginada con ventana de 2–48 h (tope declarado de 20 000 filas), igual en modo local y cloud |
| Análisis avanzado, riego y sostenibilidad (`/analisis`, `/riego`, `/sostenibilidad`) | Mapa de calor hora×día, dispersión, correlación, comparación de períodos y cobertura sobre series **agregadas** (≤ 5000 puntos; local y Supabase); ciclos de riego desde eventos de bomba; agua **nominal** diaria/semanal con cobertura y limitaciones. Sin ahorro afirmado |
| Control manual | Solicitado vs reportado, motivos de bloqueo, confirmación del riego y capacidad real del adaptador |
| Verificado sólo en simulación | Todas las reglas de actuación (4–5 cm, > 5 cm, sensor inválido, luz ≤ 3 %, 30 s / 5 s, suelo 50 %) se probaron contra el **simulador**; no contra el hardware |
| Migraciones de Supabase (9) | La **9 (mantenimiento) está validada sólo en PostgreSQL local; no aplicada en Cloud**. Las 8 anteriores: Aplicadas en PostgreSQL local y en Supabase Cloud (42 tablas, 18 vistas). `supabase db lint` sólo da avisos benignos. RLS, roles, RPC del puente y exposición de esquemas verificados con JWT reales en la pila **local** (`test_supabase_local_authz.py`, 16 pruebas). **No** se ha automatizado una prueba equivalente contra Cloud |
| Adaptador MQTT | Probado sólo con un cliente simulado; sin broker ni ESP32 reales |
| Adaptador HTTP | Contrato **propuesto**; el firmware actual podría no exponerlo |
| Adaptador RainMaker | Basado en el código del cliente oficial; **pendiente de validación física** |
| LoRaWAN | Sólo extensibilidad (sin implementación) |
| Firmware ESP32 / sensores / actuadores | **No probados** desde esta capa; el simulador replica las reglas documentadas |
| Mensajes MQTT «propuestos» (ack, configuración, estado) | Requieren soporte del firmware |

Capturas (escritorio, tableta, móvil; claro y oscuro): [`docs/capturas/`](docs/capturas/).

### Despliegue de la migración 9 (NO ejecutada en Cloud)

Sólo con autorización explícita, tras revisar `supabase/migrations/20261203000009_mantenimiento.sql`:

```bash
supabase link --project-ref mtfkuygabbgdjhlcmutw
supabase db push --dry-run     # muestra lo que se aplicaría
supabase db push               # aplica únicamente la migración pendiente (9)
```

Mientras no se aplique, la página «Mantenimiento» en la versión desplegada mostrará un aviso claro («falta aplicar la migración 9») y el resto de la aplicación no se ve afectado.
