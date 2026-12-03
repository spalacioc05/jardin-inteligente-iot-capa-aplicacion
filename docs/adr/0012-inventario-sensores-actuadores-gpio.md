# ADR-0012 — Inventario relacional de sensores, actuadores, unidades y GPIO

**Estado:** aceptada

## Revisión previa
Ya existían `tbl_tipo_sensor` y `tbl_tipo_actuador`. La unidad de cada sensor era **texto libre**
(`desc_unidad`) en `tbl_tipo_sensor`: una lista finita de dominio sin catálogo. No existía el concepto de
instancia por dispositivo ni de cableado.

## Decisión (sin duplicar catálogos)
* **Unidades:** nuevo catálogo `tbl_unidad_medida`; `tbl_tipo_sensor.desc_unidad` se sustituye por la FK
  `id_unidad_medida` (no se añade una segunda columna de unidad en otra tabla).
* **GPIO:** catálogo `tbl_modo_gpio` (modo eléctrico) — lista finita; el número de pin es un dato, no un catálogo.
* **Instancias:** `tbl_sensor` y `tbl_actuador` referencian los catálogos de tipo **existentes**; no se crea otro
  catálogo de tipos. `tbl_asignacion_gpio` une un pin con exactamente un sensor o actuador **del mismo
  dispositivo** (FK compuesta) y un pin sólo se usa una vez por dispositivo.
* **Siembra:** un sensor por tipo y un actuador por tipo al registrar el dispositivo. **No se inventan GPIO**:
  se desconoce el cableado real y se declaran explícitamente.
* Se mantiene la telemetría ancha (una columna por medida) con su calidad por sensor: normalizarla a
  «una fila por lectura» multiplicaría 5× las filas (≈ 43 000/día/dispositivo) sin beneficio medido.

## Consecuencias
(+) unidades y cableado con integridad referencial, consultables por vista/API; sin duplicación.
(−) el vínculo medida → instancia de sensor es por tipo (un dispositivo con dos sensores del mismo tipo requeriría
extender la telemetría); no se pretende hoy.
