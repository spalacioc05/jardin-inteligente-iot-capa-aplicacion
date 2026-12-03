import { DEFAULT_PLANT_FAMILY, type PlantFamily } from './plantFamily'
import type { KeyboardEvent, ReactNode } from 'react'
import type { TwinComponentId, TwinModel } from './twinModel'

/** Escena SVG del montaje (proyección oblicua propia, sin imágenes ni dependencias 3D).
 *
 *  La disposición sigue las FOTOGRAFÍAS del prototipo (3 dic 2026): placa base gris con bandeja abierta al frente
 *  (sustrato, sonda de humedad y DHT11 en su borde), dos cajas impresas al fondo —la de circuitos, con los tres LED y el
 *  buzzer en la tapa, y la del tanque, con el HC-SR04 y el orificio de la manguera en la tapa—, y una columna con un
 *  brazo superior que sostiene la iluminación. Es esquemática: la matera con la planta (aún no está en las fotos), la bomba (dentro del tanque) y la ESP32
 *  (dentro de la caja) no se ven en las fotos y se dibujan de forma conceptual.
 *  Todo estado visual procede del estado REPORTADO por el dispositivo; lo desconocido se atenúa y no se dibuja «apagado». */
const GRAY = 'color-mix(in srgb, var(--jd-ink-2) 38%, var(--jd-surface))'
const GRAY_D = 'color-mix(in srgb, var(--jd-ink-2) 58%, var(--jd-surface))'
const GRAY_L = 'color-mix(in srgb, var(--jd-ink-2) 20%, var(--jd-surface))'
const BLACK = 'color-mix(in srgb, var(--jd-ink) 80%, var(--jd-surface))'
const SOIL = 'color-mix(in srgb, var(--jd-warn) 28%, var(--jd-ink-2))'
const POT_X = 190
const BLUE = 'color-mix(in srgb, var(--jd-water) 75%, var(--jd-ink))'
const LINE = 'var(--jd-border)'

const LED_COLOR = { VERDE: 'var(--jd-green-500)', AMARILLO: 'var(--jd-warn)', ROJO: 'var(--jd-danger)' } as const

// proyección oblicua: x → derecha, d → profundidad (hacia el fondo, arriba-derecha), z → altura
const OX = 70
const OY = 380
type Pt = [number, number]
const P = (x: number, d: number, z: number): Pt => [OX + x + d * 0.35, OY - d * 0.55 - z]
const pts = (...a: Pt[]) => a.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')

interface BoxProps { x: number; d: number; z: number; w: number; dd: number; h: number; front?: string; top?: string; right?: string; stroke?: string; inert?: boolean }
/** Caja con tres caras visibles (frente, tapa y lateral derecho). `d` es la distancia del frente al borde delantero de la placa. */
function Box({ x, d, z, w, dd, h, front = GRAY, top = GRAY_L, right = GRAY_D, stroke = LINE, inert }: BoxProps) {
  return (
    <g pointerEvents={inert ? 'none' : undefined}>
      <polygon points={pts(P(x, d, z + h), P(x + w, d, z + h), P(x + w, d, z), P(x, d, z))} fill={front} stroke={stroke} />
      <polygon points={pts(P(x + w, d, z + h), P(x + w, d + dd, z + h), P(x + w, d + dd, z), P(x + w, d, z))} fill={right} stroke={stroke} />
      <polygon points={pts(P(x, d, z + h), P(x + w, d, z + h), P(x + w, d + dd, z + h), P(x, d + dd, z + h))} fill={top} stroke={stroke} />
    </g>
  )
}
/** Polígono sobre un plano horizontal (para piezas que están sobre una tapa). */
const flat = (x: number, d: number, z: number, w: number, dd: number) => pts(P(x, d, z), P(x + w, d, z), P(x + w, d + dd, z), P(x, d + dd, z))

interface Props {
  model: TwinModel
  selected: TwinComponentId | null
  onSelect: (id: TwinComponentId) => void
  plantFamily?: PlantFamily
}

function Part({ id, label, model, selected, onSelect, children }: { id: TwinComponentId; label: string; model: TwinModel; selected: TwinComponentId | null; onSelect: (id: TwinComponentId) => void; children: ReactNode }) {
  const state = model.components[id].state
  const key = (e: KeyboardEvent<SVGGElement>) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(id) } }
  return (
    <g className="twin-part" role="button" tabIndex={0} aria-label={`${label}: ${model.components[id].summary}`} aria-pressed={selected === id}
      data-selected={selected === id} data-state={state} data-testid={`twin-${id}`} onClick={() => onSelect(id)} onKeyDown={key}>
      {children}
    </g>
  )
}

// geometría de la escena
const TRAY = { x: 110, d: 4, w: 250, dd: 70, h: 30 }
const OPEN = { x0: TRAY.x + 10, x1: TRAY.x + TRAY.w - 10, d0: TRAY.d + 10, d1: TRAY.d + TRAY.dd - 8, rim: TRAY.h, floor: 8 }
const LID_Z = 66
const CIRC = { x: 235, d: 84, w: 130, dd: 52, h: 60 }
const TANK = { x: 385, d: 84, w: 160, dd: 52, h: 60 }
const RULER_X = 692
const RULER_Y0 = 232

export function DigitalTwin({ model, selected, onSelect, plantFamily = DEFAULT_PLANT_FAMILY }: Props) {
  const p = { model, selected, onSelect }
  const zone = model.tank.zone
  const d = model.tank.distanceCm
  // marcador en la regla cualitativa (2–4 verde, 4–5 amarillo, >5 rojo); sin lectura vigente: sin marcador
  const markerY = d === null || !model.live ? null : d < 2 ? RULER_Y0 + 104 : d < 4 ? RULER_Y0 + ((d - 2) / 2) * 44 : d <= 5 ? RULER_Y0 + 44 + (d - 4) * 20 : RULER_Y0 + 64 + Math.min(d - 5, 5) * 8
  const unknown = !model.live
  const tubeStart = P(TANK.x + 135, TANK.d + 16, LID_Z)
  const tubeEnd = P(POT_X, 40, 150)
  const tubeD = `M${tubeStart[0].toFixed(1)} ${tubeStart[1].toFixed(1)} C${P(TANK.x + 135, TANK.d + 16, 200).join(' ')} ${P(POT_X + 20, 60, 215).join(' ')} ${tubeEnd.join(' ')}`
  const openPoly = pts(P(OPEN.x0, OPEN.d0, OPEN.rim), P(OPEN.x1, OPEN.d0, OPEN.rim), P(OPEN.x1, OPEN.d1, OPEN.rim), P(OPEN.x0, OPEN.d1, OPEN.rim))
  const waveC = P(CIRC.x + 65, CIRC.d + 26, LID_Z + 8)
  const probe = P(POT_X + 24, 38, OPEN.floor) // la sonda va clavada en la matera
  const ledPos = { ROJO: CIRC.d + 40, AMARILLO: CIRC.d + 28, VERDE: CIRC.d + 16 } as const // el rojo queda al fondo, el verde al frente

  return (
    <svg viewBox="30 60 740 345" role="group" aria-label="Gemelo digital del montaje del jardín" className="h-auto w-full" data-testid="twin-svg" data-live={model.live}>
      <defs>
        <linearGradient id="twin-lightcone" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#19ff3c" stopOpacity="0.6" />
          <stop offset="100%" stopColor="#19ff3c" stopOpacity="0" />
        </linearGradient>
        <clipPath id="twin-tray-open"><polygon points={openPoly} /></clipPath>
      </defs>

      {/* sombra, placa base gris y placa negra bajo las cajas */}
      <ellipse cx="400" cy="372" rx="330" ry="30" fill="var(--jd-ink)" opacity="0.07" />
      <Box x={0} d={0} z={-14} w={560} dd={140} h={14} front={GRAY_D} top={GRAY_L} right={GRAY_D} inert />
      <Box x={222} d={70} z={0} w={340} dd={68} h={4} front={BLACK} top={BLACK} right={BLACK} stroke="none" inert />

      {/* columna y brazo superior; el soporte con orificio redondo aloja la fotorresistencia */}
      <Box x={8} d={80} z={0} w={48} dd={34} h={236} inert />
      <Box x={8} d={62} z={236} w={270} dd={68} h={12} top={GRAY_L} inert />
      <polygon points={pts(P(34, 92, 248), P(250, 92, 248), P(250, 100, 248), P(34, 100, 248))} fill={GRAY_D} pointerEvents="none" />
      <Part id="ldr" label="Fotorresistencia LDR" {...p}>
        <rect x={P(18, 80, 170)[0]} y={P(18, 80, 215)[1]} width="30" height="45" rx="4" fill={GRAY_L} stroke={LINE} />
        <circle cx={P(33, 80, 192)[0]} cy={P(33, 80, 192)[1]} r="8" fill="var(--jd-surface)" stroke="var(--jd-ink-2)" strokeWidth="2" />
        <path d={`M${P(33, 80, 192)[0] - 4} ${P(33, 80, 192)[1]}h8M${P(33, 80, 192)[0]} ${P(33, 80, 192)[1] - 4}v8`} stroke="var(--jd-ink-2)" strokeWidth="1.2" />
      </Part>

      {/* iluminación colgada bajo el borde delantero del brazo y su cono de luz (sólo si se reporta encendida) */}
      {model.lightOn && <polygon points={pts(P(40, 68, 226), P(230, 68, 226), P(300, 48, OPEN.floor), P(120, 48, OPEN.floor))} fill="url(#twin-lightcone)" pointerEvents="none" data-testid="twin-lightcone" />}
      <Part id="iluminacion" label="Iluminación de apoyo" {...p}>
        <polygon points={pts(P(40, 64, 236), P(230, 64, 236), P(230, 64, 227), P(40, 64, 227))} fill={model.lightOn ? '#19ff3c' : 'var(--jd-surface)'} stroke="var(--jd-ink-2)" strokeWidth="1.5" />
        {model.lightOn && <polygon points={pts(P(40, 64, 236), P(230, 64, 236), P(230, 64, 227), P(40, 64, 227))} fill="#19ff3c" opacity="0.5" className="twin-glow" />}
      </Part>

      {/* caja de circuitos: tapa con LED y buzzer; ESP32 «dentro» (ventana punteada) */}
      <Part id="caja" label="Caja de circuitos" {...p}>
        <Box x={CIRC.x} d={CIRC.d} z={0} w={CIRC.w} dd={CIRC.dd} h={CIRC.h} />
        <Box x={CIRC.x - 2} d={CIRC.d - 2} z={CIRC.h} w={CIRC.w + 4} dd={CIRC.dd + 4} h={LID_Z - CIRC.h} front={GRAY_L} top={GRAY_L} />
      </Part>
      <Part id="esp32" label="ESP32 DevKit" {...p}>
        <rect x={P(CIRC.x + 14, CIRC.d, 0)[0]} y={P(0, CIRC.d, 44)[1]} width="102" height="32" rx="3" fill="color-mix(in srgb, var(--jd-surface) 70%, transparent)" stroke="var(--jd-ink-2)" strokeDasharray="4 3" />
        <rect x={P(CIRC.x + 24, CIRC.d, 0)[0]} y={P(0, CIRC.d, 40)[1]} width="50" height="24" rx="2" fill="color-mix(in srgb, var(--jd-green-500) 55%, var(--jd-surface))" stroke="var(--jd-ink-2)" />
        <rect x={P(CIRC.x + 32, CIRC.d, 0)[0]} y={P(0, CIRC.d, 36)[1]} width="18" height="12" fill="var(--jd-ink-2)" />
        <text x={P(CIRC.x + 49, CIRC.d, 0)[0]} y={P(0, CIRC.d, 18)[1]} textAnchor="middle" fontSize="6.5" fill="var(--jd-ink)">ESP32</text>
      </Part>
      <Part id="leds" label="Indicadores LED" {...p}>
        {(['ROJO', 'AMARILLO', 'VERDE'] as const).map((k) => {
          const [cx, cy] = P(CIRC.x + 22, ledPos[k], LID_Z + 1)
          return (
            <g key={k}>
              {model.led === k && <circle cx={cx} cy={cy} r="9" fill={LED_COLOR[k]} opacity="0.35" className="twin-glow" />}
              <circle cx={cx} cy={cy} r="4.5" fill={model.led === k ? LED_COLOR[k] : 'var(--jd-surface)'} stroke={LED_COLOR[k]} strokeWidth="1.5" strokeDasharray={unknown ? '2 2' : undefined} data-testid={`twin-led-${k}`} data-lit={model.led === k} />
            </g>
          )
        })}
      </Part>
      <Part id="buzzer" label="Buzzer" {...p}>
        {/* área de impacto: las ondas amplían el grupo y su centro no debe caer sobre la tapa */}
        <rect x={P(CIRC.x + 92, CIRC.d + 36, LID_Z)[0] - 16} y={P(CIRC.x + 92, CIRC.d + 36, LID_Z)[1] - 14} width="32" height="26" fill="transparent" />
        <circle cx={P(CIRC.x + 92, CIRC.d + 36, LID_Z + 2)[0]} cy={P(CIRC.x + 92, CIRC.d + 36, LID_Z + 2)[1]} r="7" fill={model.buzzerOn ? 'var(--jd-danger)' : BLACK} stroke="var(--jd-danger)" strokeWidth="1.5" strokeDasharray={model.components.buzzer.state === 'desconocido' ? '2 2' : undefined} />
        {model.buzzerOn && <>
          <path d={`M${P(CIRC.x + 92, CIRC.d + 36, LID_Z)[0] + 10} ${P(CIRC.x + 92, CIRC.d + 36, LID_Z)[1] - 8} q6 6 0 12`} fill="none" stroke="var(--jd-danger)" strokeWidth="1.5" className="twin-wave" />
          <path d={`M${P(CIRC.x + 92, CIRC.d + 36, LID_Z)[0] + 15} ${P(CIRC.x + 92, CIRC.d + 36, LID_Z)[1] - 11} q9 9 0 18`} fill="none" stroke="var(--jd-danger)" strokeWidth="1.5" className="twin-wave twin-wave-2" />
        </>}
      </Part>

      {/* caja del tanque: HC-SR04 y orificio de la manguera en la tapa; la bomba va dentro */}
      <Part id="tanque" label="Tanque de agua" {...p}>
        <Box x={TANK.x} d={TANK.d} z={0} w={TANK.w} dd={TANK.dd} h={TANK.h} front={GRAY_L} />
        <Box x={TANK.x - 2} d={TANK.d - 2} z={TANK.h} w={TANK.w + 4} dd={TANK.dd + 4} h={LID_Z - TANK.h} front={GRAY_L} top={GRAY_L} />
        <polygon points={pts(P(TANK.x, TANK.d, 0), P(TANK.x + TANK.w, TANK.d, 0), P(TANK.x + TANK.w, TANK.d, 12), P(TANK.x, TANK.d, 12))} fill="none" stroke="var(--jd-water)" strokeWidth="1.5" strokeOpacity="0.6" />
        <text x={P(TANK.x + 22, TANK.d, 0)[0]} y={P(0, TANK.d, 34)[1]} fontSize="11" fill="var(--jd-ink-2)">Tanque</text>
        <ellipse cx={P(TANK.x + 135, TANK.d + 16, LID_Z)[0]} cy={P(TANK.x + 135, TANK.d + 16, LID_Z)[1]} rx="7" ry="4" fill={BLACK} />
      </Part>
      <Part id="bomba" label="Bomba sumergible (dentro del tanque)" {...p}>
        <rect x={P(TANK.x + 96, TANK.d, 0)[0]} y={P(0, TANK.d, 30)[1]} width="40" height="20" rx="7" fill={model.pumpOn ? 'var(--jd-water)' : 'var(--jd-surface)'} stroke="var(--jd-water)" strokeWidth="2" strokeDasharray={model.components.bomba.state === 'desconocido' ? '3 3' : '5 3'} />
        <circle cx={P(TANK.x + 116, TANK.d, 0)[0]} cy={P(0, TANK.d, 20)[1]} r="4.5" fill="none" stroke={model.pumpOn ? 'var(--jd-surface)' : 'var(--jd-water)'} strokeWidth="1.5" className={model.pumpOn ? 'twin-spin' : undefined} />
      </Part>
      <Part id="ultrasonico" label="Sensor ultrasónico HC-SR04" {...p}>
        <polygon points={flat(TANK.x + 14, TANK.d + 12, LID_Z + 1, 84, 24)} fill={BLUE} stroke="var(--jd-ink-2)" strokeWidth="1.2" />
        {[TANK.x + 34, TANK.x + 76].map((cx) => {
          const [ex, ey] = P(cx, TANK.d + 24, LID_Z + 3)
          return <ellipse key={cx} cx={ex} cy={ey} rx="9" ry="7" fill={GRAY} stroke="var(--jd-ink-2)" strokeWidth="1.5" />
        })}
      </Part>

      {/* cableado entre el sensor y la caja de circuitos (rojo, blanco y verde, como en el montaje) */}
      <g fill="none" strokeWidth="1.6" strokeLinecap="round" pointerEvents="none" opacity={unknown ? 0.4 : 1}>
        {[['#d33', 8], ['#fafafa', 14], ['#2a9d4a', 20]].map(([c, o]) => (
          <path key={String(c)} d={`M${P(TANK.x + 14, TANK.d + Number(o), LID_Z + 1).join(' ')} Q${P(CIRC.x + CIRC.w + 10, CIRC.d + 34, LID_Z + 14).join(' ')} ${P(CIRC.x + CIRC.w - 8, CIRC.d + Number(o) + 10, LID_Z + 1).join(' ')}`} stroke={String(c)} />
        ))}
      </g>

      {/* bandeja abierta con sustrato; sonda de humedad, planta conceptual y DHT11 en el borde */}
      <Box x={TRAY.x} d={TRAY.d} z={0} w={TRAY.w} dd={TRAY.dd} h={TRAY.h} front={GRAY} top={GRAY_L} right={GRAY_D} />
      <g clipPath="url(#twin-tray-open)" pointerEvents="none">
        <polygon points={openPoly} fill={GRAY_D} />
        <polygon points={pts(P(OPEN.x0, OPEN.d1, OPEN.rim), P(OPEN.x1, OPEN.d1, OPEN.rim), P(OPEN.x1, OPEN.d1, OPEN.floor), P(OPEN.x0, OPEN.d1, OPEN.floor))} fill={GRAY_L} />
        <polygon points={pts(P(OPEN.x0, OPEN.d0, OPEN.rim), P(OPEN.x0, OPEN.d1, OPEN.rim), P(OPEN.x0, OPEN.d1, OPEN.floor), P(OPEN.x0, OPEN.d0, OPEN.floor))} fill={GRAY_D} />
        <polygon points={pts(P(OPEN.x0, OPEN.d0, OPEN.floor), P(OPEN.x1, OPEN.d0, OPEN.floor), P(OPEN.x1, OPEN.d1, OPEN.floor), P(OPEN.x0, OPEN.d1, OPEN.floor))} fill={SOIL} />
      </g>
      <Part id="planta" label="Matera y planta (representación conceptual)" {...p}>
        {(() => {
          const [bx, by] = P(POT_X, 38, OPEN.floor)
          const top = by - 44
          return (
            <g>
              <ellipse cx={bx} cy={by} rx="22" ry="5" fill={GRAY} stroke="var(--jd-ink-2)" strokeWidth="1.2" />
              <path d={`M${bx - 22} ${by} L${bx + 22} ${by} L${bx + 33} ${top} L${bx - 33} ${top}Z`} fill={GRAY} stroke="var(--jd-ink-2)" strokeWidth="1.2" />
              <ellipse cx={bx} cy={top} rx="35" ry="8" fill={`color-mix(in srgb, ${GRAY} 80%, var(--jd-ink))`} stroke="var(--jd-ink-2)" strokeWidth="1.2" />
              <ellipse cx={bx} cy={top} rx="29" ry="6" fill={SOIL} />
              {plantFamily !== 'desconocida' && (
                <g transform={`translate(${bx},${top})`} fill="color-mix(in srgb, var(--jd-green-500) 70%, var(--jd-surface))" stroke="var(--jd-green-500)" strokeWidth="1.5">
                  {plantFamily === 'suculenta_roseta' ? [-50, -25, 0, 25, 50].map((angle) =>
                    <ellipse key={angle} cy={-18} rx={6} ry={17} transform={`rotate(${angle})`} />,
                  ) : (
                    <g transform={plantFamily === 'rastrera' ? 'scale(1.1 0.65)' : plantFamily === 'suculenta_hoja_gruesa' ? 'scale(0.8 0.8)' : undefined}>
                      <path d="M0 0 C-14 -26 -26 -34 -34 -58 C-14 -54 -2 -38 0 -16 C2 -40 16 -58 38 -66 C30 -38 14 -24 0 0Z" />
                      <path d="M0 0 C-4 -34 -4 -50 4 -74" fill="none" strokeWidth="2" strokeLinecap="round" />
                    </g>
                  )}
                </g>
              )}
            </g>
          )
        })()}
      </Part>
      <Part id="sustrato" label="Sensor de humedad del suelo" {...p}>
        <rect x={probe[0] - 7} y={probe[1] - 84} width="14" height="40" rx="2" fill="#e8c547" stroke="var(--jd-ink-2)" />
        <path d={`M${probe[0] - 3} ${probe[1] - 80}v32M${probe[0] + 3} ${probe[1] - 80}v32`} stroke="var(--jd-ink)" strokeWidth="1.5" opacity="0.7" />
        <rect x={probe[0] - 8} y={probe[1] - 92} width="16" height="9" rx="2" fill={BLUE} stroke="var(--jd-ink-2)" />
        <path d={`M${probe[0] + 8} ${probe[1] - 88} q70 -4 96 -30`} fill="none" stroke="#fafafa" strokeWidth="1.4" opacity="0.9" />
      </Part>
      <Part id="dht11" label="Sensor DHT11" {...p}>
        <polygon points={pts(P(TRAY.x + TRAY.w + 4, 20, 10), P(TRAY.x + TRAY.w + 18, 20, 10), P(TRAY.x + TRAY.w + 18, 20, 40), P(TRAY.x + TRAY.w + 4, 20, 40))} fill="var(--jd-water)" fillOpacity="0.85" stroke="var(--jd-ink-2)" strokeWidth="1.2" />
        <path d={`M${P(TRAY.x + TRAY.w + 7, 20, 34).join(' ')}h8M${P(TRAY.x + TRAY.w + 7, 20, 29).join(' ')}h8M${P(TRAY.x + TRAY.w + 7, 20, 24).join(' ')}h8`} stroke="var(--jd-surface)" strokeWidth="1" />
      </Part>

      {/* manguera: sale de la tapa del tanque, sube hasta el brazo y cae sobre la bandeja */}
      <Part id="manguera" label="Manguera de riego" {...p}>
        <path d={tubeD} fill="none" stroke="transparent" strokeWidth="16" strokeLinecap="round" />
        <path d={tubeD} fill="none" stroke="var(--jd-water)" strokeWidth="7" opacity="0.28" strokeLinecap="round" />
        {/* sólo el estado reportado de la bomba: contorno verde estático, sin agua en movimiento ni caudal */}
        {model.pumpOn && <path d={tubeD} fill="none" stroke="var(--jd-green-500)" strokeWidth="9" strokeLinecap="round" opacity="0.45" data-testid="twin-hose-active" />}
        <path d={tubeD} fill="none" stroke="var(--jd-water)" strokeWidth="2.5" strokeLinecap="round" opacity={model.components.manguera.state === 'desconocido' ? 0.35 : 1} />
      </Part>

      {/* regla cualitativa de nivel (sin porcentaje de llenado) */}
      <g aria-hidden>
        <rect x={RULER_X} y={RULER_Y0} width="14" height="44" fill="var(--jd-green-500)" opacity={unknown ? 0.25 : 0.7} />
        <rect x={RULER_X} y={RULER_Y0 + 44} width="14" height="20" fill="var(--jd-warn)" opacity={unknown ? 0.25 : 0.7} />
        <rect x={RULER_X} y={RULER_Y0 + 64} width="14" height="40" fill="var(--jd-danger)" opacity={unknown ? 0.25 : 0.7} />
        {markerY !== null && <polygon points={`${RULER_X - 4},${markerY} ${RULER_X - 14},${markerY - 5} ${RULER_X - 14},${markerY + 5}`} fill="var(--jd-ink)" data-testid="twin-marker" data-zone={zone} />}
        <text x={RULER_X + 20} y={RULER_Y0 + 26} fontSize="10" fill="var(--jd-ink-2)">2–4 cm</text>
        <text x={RULER_X + 20} y={RULER_Y0 + 58} fontSize="10" fill="var(--jd-ink-2)">4–5 cm</text>
        <text x={RULER_X + 20} y={RULER_Y0 + 88} fontSize="10" fill="var(--jd-ink-2)">&gt; 5 cm</text>
      </g>

      {/* conectividad (sólo si hay datos vigentes) */}
      {model.online && (
        <g aria-hidden fill="none" stroke="var(--jd-green-500)" strokeWidth="2" strokeLinecap="round">
          <path d={`M${waveC[0] - 16} ${waveC[1] - 14} q16 -14 32 0`} className="twin-wave" />
          <path d={`M${waveC[0] - 24} ${waveC[1] - 24} q24 -22 48 0`} className="twin-wave twin-wave-2" />
          <path d={`M${waveC[0] - 32} ${waveC[1] - 34} q32 -30 64 0`} className="twin-wave twin-wave-3" />
        </g>
      )}
    </svg>
  )
}
