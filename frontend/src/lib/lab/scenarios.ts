/** Los 12 escenarios del laboratorio virtual. Cada uno declara qué debería observarse. */
import type { LabScenario } from './engine'

const base = { soil: 62, dist: 2.8, light: 55 }

export const SCENARIOS: LabScenario[] = [
  {
    id: 'operacion-normal', title: 'Operación normal', description: 'Suelo húmedo, tanque seguro y luz diurna durante 3 min (el suelo se seca despacio: 0,05 pp/s).',
    expectation: 'La bomba no arranca, el LED permanece verde, sin buzzer y la iluminación apagada.',
    initial: base, params: { durationS: 180 }, events: [],
  },
  {
    id: 'riego-automatico', title: 'Riego automático por suelo seco', description: 'La humedad parte en 32 %, por debajo del umbral de 50 %.',
    expectation: 'La bomba arranca sola, riega hasta alcanzar el umbral y se detiene por «suelo húmedo». Sin paradas por tiempo máximo si basta con una pasada.',
    initial: { ...base, soil: 32 }, params: { durationS: 300 }, events: [],
  },
  {
    id: 'tanque-bajo', title: 'Tanque con nivel bajo (4–5 cm)', description: 'Distancia de 4,5 cm con suelo seco.',
    expectation: 'LED amarillo, sin buzzer y la bomba permanece bloqueada aunque el suelo esté seco.',
    initial: { ...base, soil: 34, dist: 4.5 }, params: { durationS: 180 }, events: [],
  },
  {
    id: 'emergencia-tanque', title: 'Emergencia del tanque (> 5 cm)', description: 'Distancia de 7,5 cm con suelo seco y modo automático.',
    expectation: 'LED rojo y buzzer; la bomba no arranca bajo ninguna condición del suelo.',
    initial: { ...base, soil: 34, dist: 7.5 }, params: { durationS: 180 }, events: [],
  },
  {
    id: 'fallo-ultrasonico', title: 'Fallo del ultrasónico', description: 'El HC-SR04 deja de entregar lectura válida.',
    expectation: 'La ausencia de lectura se trata como emergencia: LED rojo, buzzer y bomba bloqueada. Nunca se interpreta como 0 cm.',
    initial: { ...base, soil: 40, faults: { distancia: true } }, params: { durationS: 180 }, events: [],
  },
  {
    id: 'fallo-suelo', title: 'Fallo del sensor de humedad', description: 'El sensor resistivo no entrega lectura válida con el tanque seguro.',
    expectation: 'La bomba no arranca (sin lectura de suelo no se riega); el indicador del tanque sigue verde.',
    initial: { ...base, soil: 30, faults: { suelo: true } }, params: { durationS: 180 }, events: [],
  },
  {
    id: 'oscuridad', title: 'Oscuridad: iluminación automática', description: 'Luz relativa de 1 % (≤ umbral de 3 %).',
    expectation: 'La lámpara se enciende sola. El indicador del tanque sigue verde: la fotorresistencia no interviene en él.',
    initial: { ...base, light: 1 }, params: { durationS: 120 }, events: [],
  },
  {
    id: 'bomba-30s-y-reposo', title: 'Máximo de 30 s y reposo de 5 s', description: 'Umbral al 100 % y suelo al 20 %: el suelo no alcanza el umbral en 30 s.',
    expectation: 'Ciclos de 30 s encendida, 5 s de reposo obligatorio y nuevo arranque; ninguna activación supera 30 s. El modelo vacía el tanque 0,02 cm/s con la bomba activa, así que tras ~100 s de bomba el nivel llega a 4 cm y el firmware la bloquea.',
    initial: { ...base, soil: 20, dist: 2 }, params: { soilThreshold: 100, durationS: 150 }, events: [],
  },
  {
    id: 'tanque-se-agota', title: 'El tanque se agota durante el riego', description: 'Distancia inicial de 3,8 cm; la bomba la aumenta 0,02 cm/s.',
    expectation: 'Riega unos 10 s y se detiene por seguridad al llegar a 4 cm (nivel insuficiente); el LED pasa a amarillo.',
    initial: { ...base, soil: 20, dist: 3.8 }, params: { durationS: 120 }, events: [],
  },
  {
    id: 'manual-bloqueado-por-seguridad', title: 'Riego manual rechazado por el tanque', description: 'Modo manual; se pide riego con el tanque en 4,5 cm y de nuevo con 2,8 cm.',
    expectation: 'La primera orden se rechaza con NIVEL_TANQUE_INSUFICIENTE; tras recargar, la segunda se acepta y la bomba funciona su duración.',
    initial: { ...base, soil: 30, dist: 4.5, pumpMode: 'MANUAL' }, params: { durationS: 150 },
    events: [
      { t: 10, label: 'Orden manual de riego (10 s) con el tanque bajo.', manualPump: { on: true, durationS: 10 } },
      { t: 40, label: 'Se recarga el tanque: distancia 2,8 cm.', set: { dist: 2.8 } },
      { t: 50, label: 'Nueva orden manual de riego (10 s).', manualPump: { on: true, durationS: 10 } },
    ],
  },
  {
    id: 'manual-en-automatico', title: 'Orden manual con la bomba en automático', description: 'El modo AUTO ignora las órdenes manuales.',
    expectation: 'La orden se rechaza con MODO_AUTOMATICO_ACTIVO; al pasar a manual con suelo húmedo, se rechaza con SUELO_HUMEDO (las protecciones no se saltan).',
    initial: base, params: { durationS: 120 },
    events: [
      { t: 10, label: 'Orden manual de riego estando en modo automático.', manualPump: { on: true, durationS: 10 } },
      { t: 30, label: 'Se cambia la bomba a modo manual.', pumpMode: 'MANUAL' },
      { t: 40, label: 'Orden manual de riego con el suelo ya húmedo.', manualPump: { on: true, durationS: 10 } },
    ],
  },
  {
    id: 'fallo-y-recuperacion', title: 'Fallo y recuperación del ultrasónico durante el riego', description: 'El sensor falla a los 20 s y se recupera a los 60 s.',
    expectation: 'La bomba se detiene por SENSOR_DISTANCIA_INVALIDO con buzzer; tras la recuperación y el reposo, el riego automático se reanuda.',
    initial: { ...base, soil: 20 }, params: { durationS: 200 },
    events: [
      { t: 20, label: 'Falla el sensor ultrasónico.', faults: { distancia: true } },
      { t: 60, label: 'El sensor ultrasónico se recupera.', faults: { distancia: false } },
    ],
  },
]

export const scenarioById = (id: string): LabScenario | undefined => SCENARIOS.find((s) => s.id === id)
