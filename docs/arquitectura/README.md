# Arquitectura — Jardín IoT, capa de aplicación

Monolito modular de inspiración hexagonal. El **dominio** (reglas espejo del firmware) no conoce ni la base
de datos ni los protocolos; los **adaptadores** traducen cada origen (simulador, HTTP, MQTT, RainMaker) al
mismo contrato interno y los **puertos** (`Publisher`, repositorio) aíslan la persistencia y la difusión.

Documentos relacionados: [modelo de datos](../datos/diccionario-datos.md) · [diagrama ER](../datos/diagrama-er.md) ·
[contratos](../../contracts/) · [ADR](../adr/) · [calidad](calidad.md) · [puesta en marcha en la nube](nube.md).

## Componentes

```mermaid
flowchart TB
  subgraph Dispositivos
    ESP[ESP32 físico<br/>autoridad final]
    SIM[Simulador de software<br/>datos SIMULADOS]
  end
  subgraph Backend["Backend FastAPI (local)"]
    AD[Adaptadores<br/>simulator · http · mqtt · rainmaker]
    ING[Pipeline de ingesta<br/>validar · deduplicar · ordenar · sanear]
    DOM[Dominio<br/>reglas de seguridad · catálogos]
    CMD[Servicio de comandos<br/>y configuración]
    API[REST /api/v1 + WS /ws/v1/telemetry]
    SYNC[Puente cloud<br/>outbox · claim · backoff]
    DB[(SQLite<br/>mismo modelo v2)]
  end
  subgraph Nube
    SB[(Supabase PostgreSQL<br/>api_schema + RLS + Realtime)]
    CF[Cloudflare Pages<br/>frontend estático]
  end
  UI[Frontend React]
  ESP <--> AD
  SIM <--> AD
  AD --> ING --> DB
  ING --> DOM
  CMD --> DOM
  CMD --> AD
  API --> DB
  API <--> UI
  SYNC --> DB
  SYNC -- "HTTPS saliente (secret key)" --> SB
  CF --> UI
  UI -- "clave pública + RLS" --> SB
```

## Despliegue

```mermaid
flowchart LR
  subgraph LAN["Red local / equipo del jardín"]
    ESP32[ESP32]
    BE["Backend FastAPI<br/>127.0.0.1:8000<br/>(sirve el frontend compilado)"]
    ESP32 -- "HTTP / MQTTS 8883" --> BE
  end
  subgraph Internet
    SBX[(Supabase)]
    CFP[Cloudflare Pages]
    USR[Navegador remoto]
  end
  BE -- "sólo salientes HTTPS" --> SBX
  USR --> CFP
  USR -- "Auth + RLS + RPC" --> SBX
```

* **Modo local:** `http://127.0.0.1:8000`; fuera de loopback exige `ALLOW_LAN=true` + `AUTH_MODE=token`.
* **Modo cloud:** el navegador habla con Supabase (sólo `api_schema`); el backend local no abre puertos
  hacia Internet: empuja datos y *reclama* comandos por consultas salientes.

## Secuencia: orden manual de iluminación

```mermaid
sequenceDiagram
  actor U as Operador
  participant UI as Frontend
  participant API as API / CommandService
  participant R as Reglas (dominio)
  participant AD as Adaptador
  participant D as Dispositivo
  U->>UI: Encender luz (id UUID generado en el cliente)
  UI->>API: POST /devices/{id}/commands
  API->>R: validar (modo manual, conexión, caducidad)
  alt bloqueada
    R-->>API: motivo (p. ej. MODO_AUTOMATICO_ACTIVO)
    API-->>UI: 409 COMMAND_BLOCKED · estado RECHAZADO (auditado)
  else permitida
    API->>AD: enviar (estado ENVIADO, caduca en TTL)
    AD->>D: orden
    D-->>AD: ack (aplicó / rechazó + motivo)
    AD->>API: confirmación
    API-->>UI: CONFIRMADO (sólo ahora cambia el actuador)
  end
  Note over API,D: Sin ack antes de la caducidad → EXPIRADO.<br/>Reenviar el mismo id no duplica la orden.
```

## Secuencia: ingesta de telemetría y sincronización

```mermaid
sequenceDiagram
  participant D as Dispositivo
  participant AD as Adaptador
  participant ING as Ingesta
  participant DB as SQLite
  participant S as Puente
  participant SB as Supabase
  D->>AD: telemetría {sesion_arranque, secuencia, …}
  AD->>ING: Telemetry (identidad sellada si falta)
  ING->>DB: ¿existe (dispositivo, sesión, secuencia)?
  alt duplicado
    ING->>DB: crudo DUPLICADO + error_calidad
  else nuevo
    ING->>DB: sanear (inválido→NULL + error_calidad), persistir según intervalo
    ING->>DB: UPDATE estado_actual WHERE (orden, secuencia) mayor
  end
  loop cada SYNC_INTERVAL_S
    S->>DB: reclamar lote del outbox
    S->>SB: RPC fn_puente_* (idempotente, ON CONFLICT DO NOTHING)
    SB-->>S: ok → borrar · error → backoff exponencial
  end
```

## Reglas de seguridad reflejadas del firmware

Implementadas en `backend/app/domain/rules.py` y verificadas contra un modelo de referencia
(`firmware_model.py`) en `tests/test_firmware_model.py`. **El ESP32 sigue siendo la autoridad final**: la app
sólo evita enviar órdenes que sabe que serán rechazadas y nunca anula una protección.

| Condición | Comportamiento |
|---|---|
| Riego automático | suelo < umbral **y** distancia 2 – < 4 cm |
| Distancia ≥ 4 cm | bomba apagada |
| 4 – 5 cm | indicador amarillo |
| > 5 cm o fallo del sensor | rojo + buzzer, bomba bloqueada |
| < 2 cm o > 400 cm | lectura inválida (se guarda `NULL`, nunca 0) |
| Bomba | máx. 30 s encendida, 5 s de reposo |
| Iluminación automática | independiente del tanque |
| Nivel del tanque | sin calibración no se muestra % de llenado |
| Volumen de agua | sólo como **estimación** a 240 L/h × tiempo encendida |

## Inteligencia y gemelo digital (frontend, TypeScript puro)

```mermaid
flowchart LR
  T[(telemetría reciente<br/>≤ 500 filas · 2 h)] --> S[samples.ts<br/>orden por tiempo real · dedupe · un solo origen]
  S --> C[cycles.ts<br/>ciclos completo / incompleto / activo]
  S --> P[prediction.ts<br/>regresión lineal · horizonte 6 h]
  C --> W[water.ts<br/>L = s × 240 L/h ÷ 3600]
  C --> R[recommendations.ts<br/>reglas + evidencia]
  P --> R
  ST[estado del dispositivo] --> TW[twinModel.ts → DigitalTwin.tsx]
  INV[inventario / GPIO] --> TW
```

* Los análisis usan `getTelemetryPage` (consulta acotada que ya sirven el backend local y las vistas de Supabase),
  por lo que modo local y cloud comparten **el mismo código** y no necesitan una API nueva ni migraciones.
* Datos reales y simulados nunca se mezclan (las funciones lanzan error si reciben ambos).
* **Ciclos:** completo sólo si se observan arranque y parada contiguos (sin hueco > max(30 s, 4 × intervalo) ni cambio de sesión).
  La duración tiene incertidumbre de ± un intervalo; la causa de arranque es el modo reportado; la de parada es inferida.
* **Agua:** volumen nominal = duración × caudal nominal / 3600 (240 L/h, dato del fabricante). Los ciclos de duración desconocida
  se excluyen y se informa la cobertura. No existe volumen medido ni se afirma ahorro.
* **Predicción:** mínimos cuadrados sobre el tiempo real de la última sesión; ≥ 12 mediciones y ≥ 15 min; excluye riego + 120 s;
  rechaza datos de > 120 s; no informa cruces a > 6 h; R² es descriptivo (no es una probabilidad). Incluye backtesting walk-forward.
  Nunca emite órdenes a la bomba.
* **Recomendaciones:** reglas `R-DATOS-01`, `R-TANQUE-01..03`, `R-SENS-01`, `R-SUELO-01..03`, `R-RIEGO-01..02`, `R-LUZ-01`; cada una con
  evidencia, acción sugerida y tipo (observación / hipótesis). Id estable por regla ⇒ sin duplicados; desaparecen al dejar de cumplirse
  (no hay estado persistente de resolución).
* **Gemelo digital:** `twinModel.ts` traduce el estado reportado; sin telemetría, con datos desactualizados o desconectado todo es
  `desconocido` (atenuado). El tanque se muestra por zonas cualitativas (2–4 / 4–5 / > 5 cm) y distancia, sin porcentaje de llenado.
