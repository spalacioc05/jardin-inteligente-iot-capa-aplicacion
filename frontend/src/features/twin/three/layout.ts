/** Disposición CONCEPTUAL del montaje (unidades de escena ≈ decímetros; NO son dimensiones medidas).
 *
 *  Eje x → derecha, y → arriba, z → hacia el observador. La cara superior de la base está en y = 0.
 *  Deriva de las fotografías del prototipo: dos cajas traseras sobre una placa negra, la bandeja al frente,
 *  la columna con su brazo a la izquierda y el DHT11 en el borde derecho de la bandeja.
 *  Todas las piezas se modelan directamente en coordenadas de mundo: así la vista explosionada
 *  solo necesita un desplazamiento por pieza.
 */
export type V3 = readonly [number, number, number]

export const BASE = { w: 15.2, h: 0.7, d: 10.8 } as const
export const PLATE = { x: 0.4, z: -3.1, w: 11.6, h: 0.14, d: 4.0 } as const
export const GROUND_Y = -BASE.h - 0.02

const PLATE_TOP = PLATE.h
export const CIRC = { x: -2.8, z: -3.1, w: 4.4, d: 3.4, bodyH: 2.4, lidH: 0.4, y0: PLATE_TOP } as const
export const CIRC_LID_TOP = CIRC.y0 + CIRC.bodyH + CIRC.lidH
export const TANK = { x: 3.0, z: -3.1, w: 5.2, d: 3.4, bodyH: 3.0, lidH: 0.4, y0: PLATE_TOP } as const
export const TANK_LID_TOP = TANK.y0 + TANK.bodyH + TANK.lidH

export const TRAY = { x: 0, z: 2.7, w: 9.2, d: 4.4, wallH: 1.0, floor: 0.25, wall: 0.22 } as const
export const POT = { x: -0.9, z: 2.7, h: 1.65, rBottom: 0.85, rTop: 1.15, y0: TRAY.floor } as const
export const SOIL_Y = POT.y0 + POT.h - 0.14

/** Columna (a la izquierda de la bandeja) y brazo horizontal que se proyecta sobre ella. */
export const COLUMN = { x: -6.2, z: TRAY.z, w: 1.4, depth: 2.4, h: 8.2 } as const
export const ARM = { x0: -3.9, x1: 2.6, t: 0.5, top: COLUMN.h, depth: 2.4, z: TRAY.z } as const
export const ARM_BOTTOM = ARM.top - ARM.t

/** Tira de iluminación bajo el brazo (posición APROXIMADA: no confirmada en las fotos). */
export const STRIP = { x0: -3.3, x1: -0.5, y: ARM_BOTTOM - 0.1, z: TRAY.z, w: 1.0 } as const
/** Soporte de la fotorresistencia en la cara interior de la columna (posición APROXIMADA). */
export const LDR_POS: V3 = [COLUMN.x + COLUMN.w / 2 + 0.25, 4.6, TRAY.z]

export const LED_POS: Record<'ROJO' | 'AMARILLO' | 'VERDE', V3> = {
  ROJO: [-4.0, CIRC_LID_TOP, -3.9], AMARILLO: [-4.0, CIRC_LID_TOP, -3.1], VERDE: [-4.0, CIRC_LID_TOP, -2.3],
}
export const BUZZER_POS: V3 = [-1.8, CIRC_LID_TOP, -3.1]
export const HC_POS: V3 = [1.9, TANK_LID_TOP, -3.3]
export const HOSE_HOLE: V3 = [4.6, TANK_LID_TOP, -2.6]
export const PUMP_POS: V3 = [3.4, 1.5, -3.1]
export const ESP_POS: V3 = [CIRC.x, CIRC.y0 + 0.55, CIRC.z]
export const RELAY_POS: V3 = [-2.8, 0.0, -0.4]
export const DHT_POS: V3 = [5.05, 1.35, TRAY.z]
export const PROBE_POS: V3 = [-1.7, SOIL_Y, 3.35]
export const LDR_MODULE_POS: V3 = [-6.3, 0.0, 4.7]
