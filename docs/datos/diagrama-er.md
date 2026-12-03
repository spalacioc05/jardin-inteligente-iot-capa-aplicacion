# Diagrama entidad-relación — modelo de datos v2

Las tablas de catálogo (`catalog_schema`) se dibujan aparte para no saturar el núcleo: toda columna
`id_*` que no apunta a otra tabla del núcleo referencia a su catálogo (`id_estado_comando` →
`tbl_estado_comando`, etc.). Ver [diccionario-datos.md](diccionario-datos.md) para todas las columnas.

## Núcleo, crudo y calidad

```mermaid
erDiagram
    tbl_dispositivo ||--o{ tbl_sesion_arranque : "arranques"
    tbl_dispositivo ||--o{ tbl_telemetria : "mide"
    tbl_dispositivo ||--|| tbl_estado_actual : "último estado"
    tbl_dispositivo ||--o{ tbl_mensaje_crudo : "recibe"
    tbl_dispositivo ||--o{ tbl_configuracion_version : "versiones"
    tbl_dispositivo ||--|| tbl_configuracion_dispositivo : "deseada vs aplicada"
    tbl_dispositivo ||--o{ tbl_comando : "órdenes"
    tbl_dispositivo ||--o{ tbl_evento_actuador : "actuadores"
    tbl_dispositivo ||--o{ tbl_alerta : "alertas"
    tbl_dispositivo ||--o{ tbl_evento_sistema : "sistema"
    tbl_dispositivo ||--o{ tbl_error_calidad : "calidad"
    tbl_dispositivo ||--o{ tbl_auditoria : "auditoría"

    tbl_sesion_arranque ||--o{ tbl_telemetria : "identidad del mensaje"
    tbl_sesion_arranque ||--o{ tbl_estado_actual : "orden (num_orden_sesion)"
    tbl_mensaje_crudo ||--o| tbl_telemetria : "origen (SET NULL al caducar)"
    tbl_mensaje_crudo ||--o{ tbl_error_calidad : "evidencia"

    tbl_configuracion_version ||--o{ tbl_configuracion_dispositivo : "deseada / aplicada (FK compuesta)"

    tbl_comando ||--o{ tbl_confirmacion_comando : "confirma el dispositivo"
    tbl_comando |o--o{ tbl_evento_actuador : "origina"
    tbl_comando |o--o{ tbl_alerta : "origina"

    tbl_dispositivo ||--o{ tbl_sensor : "inventario"
    tbl_dispositivo ||--o{ tbl_actuador : "inventario"
    tbl_dispositivo ||--o{ tbl_asignacion_gpio : "cableado"
    tbl_sensor |o--o{ tbl_asignacion_gpio : "pin (mismo dispositivo)"
    tbl_actuador |o--o{ tbl_asignacion_gpio : "pin (mismo dispositivo)"

    tbl_perfil ||--o{ tbl_membresia_dispositivo : "acceso (sólo Supabase)"
    tbl_dispositivo ||--o{ tbl_membresia_dispositivo : "acceso (sólo Supabase)"
    tbl_perfil |o--o{ tbl_comando : "solicita (sólo Supabase)"

    tbl_dispositivo {
        bigint id_dispositivo PK
        text cod_dispositivo UK "ESP32_Jardin_Nodo1"
        text desc_nombre
        smallint id_tipo_adaptador FK
        boolean es_simulado "UK compuesto con id_dispositivo"
        timestamptz fecha_creacion
    }
    tbl_sesion_arranque {
        bigint id_sesion_arranque PK
        bigint id_dispositivo FK
        text cod_sesion_arranque "UK con id_dispositivo"
        int num_orden "UK con id_dispositivo"
        boolean es_sintetica
    }
    tbl_telemetria {
        bigint id_telemetria PK
        bigint id_dispositivo FK
        bigint id_sesion_arranque FK
        int num_secuencia "UK (dispositivo, sesion, secuencia)"
        bigint id_mensaje_crudo FK
        boolean es_simulado "FK compuesta con dispositivo"
        timestamptz fecha_medicion "NULL si el dispositivo no tiene reloj UTC fiable"
        timestamptz fecha_recepcion
        timestamptz fecha_procesamiento
        timestamptz fecha_referencia "medición o, si no, recepción"
        smallint id_origen_fecha_medicion FK "DISPOSITIVO_UTC / RECEPCION / RELOJ_NO_CONFIABLE"
        float humedad_suelo "NULL si inválida"
        float distancia_tanque_cm "2-400, NULL si inválida"
        smallint id_calidad_suelo FK
    }
    tbl_estado_actual {
        bigint id_dispositivo PK
        int num_orden_sesion "guard: sólo avanza"
        int num_secuencia
        smallint id_estado_conexion FK
        timestamptz fecha_ultimo_mensaje
    }
    tbl_mensaje_crudo {
        bigint id_mensaje_crudo PK
        bigint id_dispositivo FK "NULL si no registrado"
        smallint id_estado_mensaje FK
        jsonb payload "inmutable"
        timestamptz fecha_recepcion
    }
    tbl_configuracion_version {
        bigint id_configuracion_version PK
        bigint id_dispositivo FK
        int num_version "UK con id_dispositivo; inmutable"
        float umbral_humedad_suelo_pct
        int duracion_manual_s "1-30"
    }
    tbl_configuracion_dispositivo {
        bigint id_dispositivo PK
        int num_version_deseada FK
        int num_version_aplicada FK
        smallint id_estado_configuracion FK
    }
    tbl_comando {
        uuid id_comando PK "generado por el cliente: idempotencia"
        bigint id_dispositivo FK
        smallint id_tipo_comando FK
        boolean es_activar
        smallint id_modo_operacion FK
        smallint id_estado_comando FK
        timestamptz fecha_expiracion
    }
    tbl_confirmacion_comando {
        bigint id_confirmacion PK
        uuid id_comando FK
        smallint id_estado_comando FK
        timestamptz fecha_confirmacion "UK (comando, estado, fecha)"
    }
    tbl_evento_actuador {
        bigint id_evento_actuador PK
        smallint id_tipo_actuador FK
        int duracion_s
        boolean es_duracion_estimada
    }
    tbl_alerta {
        bigint id_alerta PK
        smallint id_severidad FK
        timestamptz fecha_resolucion "cierra un evento de recuperación"
    }
    tbl_evento_sistema {
        bigint id_evento_sistema PK
        smallint id_severidad FK
    }
    tbl_error_calidad {
        bigint id_error_calidad PK
        smallint id_tipo_error_calidad FK
        smallint id_tipo_sensor FK
        float valor_original "valor descartado, nunca 0"
    }
    tbl_sensor {
        bigint id_sensor PK
        bigint id_dispositivo FK
        smallint id_tipo_sensor FK "catálogo existente"
        text cod_sensor "UK con dispositivo"
    }
    tbl_actuador {
        bigint id_actuador PK
        bigint id_dispositivo FK
        smallint id_tipo_actuador FK "catálogo existente"
        text cod_actuador "UK con dispositivo"
    }
    tbl_asignacion_gpio {
        bigint id_asignacion_gpio PK
        bigint id_dispositivo FK
        smallint num_gpio "UK con dispositivo, 0-48"
        smallint id_modo_gpio FK
        bigint id_sensor "FK compuesta con dispositivo; exactamente uno"
        bigint id_actuador "FK compuesta con dispositivo; exactamente uno"
    }
    tbl_auditoria {
        bigint id_auditoria PK
        smallint id_tipo_accion_auditoria FK
        jsonb detalle "sólo inserción"
    }
```

## Catálogos (`catalog_schema`)

```mermaid
erDiagram
    tbl_categoria_evento ||--o{ tbl_tipo_evento : "clasifica"
    tbl_severidad ||--o{ tbl_tipo_evento : "severidad por defecto"
    tbl_tipo_evento ||--o{ tbl_evento_actuador : ""
    tbl_tipo_evento ||--o{ tbl_alerta : ""
    tbl_tipo_evento ||--o{ tbl_evento_sistema : ""
    tbl_tipo_adaptador ||--o{ tbl_dispositivo : ""
    tbl_estado_conexion ||--o{ tbl_estado_actual : ""
    tbl_calidad_lectura ||--o{ tbl_telemetria : "5 columnas, una por sensor"
    tbl_indicador_tanque ||--o{ tbl_telemetria : ""
    tbl_modo_operacion ||--o{ tbl_telemetria : "bomba / iluminación"
    tbl_tipo_comando ||--o{ tbl_comando : ""
    tbl_estado_comando ||--o{ tbl_comando : ""
    tbl_motivo_comando ||--o{ tbl_comando : ""
    tbl_origen_comando ||--o{ tbl_comando : "local / cloud"
    tbl_estado_configuracion ||--o{ tbl_configuracion_dispositivo : ""
    tbl_unidad_medida ||--o{ tbl_tipo_sensor : "unidad de cada tipo"
    tbl_tipo_sensor ||--o{ tbl_sensor : "instancias"
    tbl_tipo_actuador ||--o{ tbl_actuador : "instancias"
    tbl_modo_gpio ||--o{ tbl_asignacion_gpio : ""
    tbl_origen_fecha_medicion ||--o{ tbl_telemetria : "origen de la hora"
    tbl_tipo_sensor ||--o{ tbl_error_calidad : ""
    tbl_tipo_error_calidad ||--o{ tbl_error_calidad : ""
    tbl_tipo_actuador ||--o{ tbl_evento_actuador : ""
    tbl_tipo_mensaje ||--o{ tbl_mensaje_crudo : ""
    tbl_estado_mensaje ||--o{ tbl_mensaje_crudo : ""
    tbl_rol ||--o{ tbl_perfil : ""
    tbl_tipo_accion_auditoria ||--o{ tbl_auditoria : ""
```

## Flujo de ingesta (de un mensaje a las tablas)

```mermaid
flowchart LR
    A[Adaptador<br/>simulador · HTTP · MQTTS · RainMaker] -->|JSON + sesión/secuencia| B{Validar<br/>contrato}
    B -- inválido --> R1[(tbl_mensaje_crudo<br/>RECHAZADO)] --> Q1[(tbl_error_calidad<br/>ESQUEMA_INVALIDO)]
    B -- válido --> C{¿Duplicado?<br/>dispositivo+sesión+secuencia}
    C -- sí --> R2[(crudo DUPLICADO)] --> Q2[(error_calidad DUPLICADO)]
    C -- no --> D[Sanear lecturas<br/>fuera de rango → NULL]
    D --> Q3[(error_calidad<br/>FUERA_DE_RANGO + valor original)]
    D --> E{¿Consolidar?<br/>1 fila/10 s o cambio de estado}
    E -- persistir --> T[(tbl_mensaje_crudo)] --> F[(tbl_telemetria)]
    D --> G{¿(orden sesión, secuencia)<br/>mayor que el estado?}
    G -- sí --> H[(tbl_estado_actual<br/>UPDATE … WHERE tupla mayor)]
    G -- no --> Q4[(error_calidad FUERA_DE_ORDEN)]
    H --> EV[derivar eventos] --> X[(tbl_evento_actuador<br/>tbl_alerta · tbl_evento_sistema)]
    F -. outbox .-> S[Puente → Supabase<br/>fn_puente_*]
```
