import type { KeyboardEvent, ReactNode } from 'react'
import type { TwinComponentId, TwinModel } from './twinModel'

/** Escena SVG pseudoisométrica del montaje (concepto propio, sin imágenes ni dependencias 3D).
 *  Todo estado visual procede del estado REPORTADO por el dispositivo; lo desconocido se atenúa y no se
 *  dibuja como «apagado». */
const GRAY = 'color-mix(in srgb, var(--jd-ink-2) 45%, var(--jd-surface))'
const GRAY_D = 'color-mix(in srgb, var(--jd-ink-2) 65%, var(--jd-surface))'
const GRAY_L = 'color-mix(in srgb, var(--jd-ink-2) 25%, var(--jd-surface))'
const LINE = 'var(--jd-border)'

const LED_COLOR = { VERDE: 'var(--jd-green-500)', AMARILLO: 'var(--jd-warn)', ROJO: 'var(--jd-danger)' } as const

interface Props {
  model: TwinModel
  selected: TwinComponentId | null
  onSelect: (id: TwinComponentId) => void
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

export function DigitalTwin({ model, selected, onSelect }: Props) {
  const p = { model, selected, onSelect }
  const zone = model.tank.zone
  const d = model.tank.distanceCm
  // posición del marcador en la regla cualitativa (2–4 verde, 4–5 amarillo, >5 rojo); sin lectura: sin marcador
  const markerY = d === null || !model.live ? null : d < 2 ? 262 : d < 4 ? 222 + ((d - 2) / 2) * 44 : d <= 5 ? 266 + (d - 4) * 20 : 286 + Math.min(d - 5, 5) * 7.5
  const unknown = !model.live

  return (
    <svg viewBox="40 78 690 340" role="group" aria-label="Gemelo digital del montaje del jardín" className="h-auto w-full" data-testid="twin-svg" data-live={model.live}>
      <defs>
        <linearGradient id="twin-lightcone" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--jd-warn)" stopOpacity="0.55" />
          <stop offset="100%" stopColor="var(--jd-warn)" stopOpacity="0" />
        </linearGradient>
      </defs>

      {/* sombra y base */}
      <ellipse cx="380" cy="392" rx="330" ry="40" fill="var(--jd-ink)" opacity="0.07" />
      <polygon points="60,300 380,390 380,412 60,322" fill={GRAY_D} stroke={LINE} />
      <polygon points="380,390 700,300 700,322 380,412" fill={GRAY} stroke={LINE} />
      <polygon points="60,300 380,210 700,300 380,390" fill={GRAY_L} stroke={LINE} />

      {/* estructura vertical curva con cubierta superior */}
      <Part id="ldr" label="Fotorresistencia LDR" {...p}>
        <path d="M150 300 L150 140 Q150 104 190 104 L340 104" fill="none" stroke={GRAY_D} strokeWidth="16" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M150 300 L150 140 Q150 104 190 104 L340 104" fill="none" stroke={GRAY} strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="150" cy="190" r="7" fill="var(--jd-surface)" stroke="var(--jd-ink-2)" strokeWidth="2" />
        <path d="M146 190h8M150 186v8" stroke="var(--jd-ink-2)" strokeWidth="1.2" />
      </Part>
      <polygon points="168,92 352,92 372,108 188,108" fill={GRAY_L} stroke={LINE} pointerEvents="none" />

      {/* iluminación y cono de luz (sólo si se reporta encendida) */}
      {model.lightOn && <polygon points="205,122 315,122 300,296 220,296" fill="url(#twin-lightcone)" pointerEvents="none" data-testid="twin-lightcone" />}
      <Part id="iluminacion" label="Iluminación de apoyo" {...p}>
        <rect x="200" y="112" width="120" height="10" rx="4" fill={model.lightOn ? 'var(--jd-warn)' : 'var(--jd-surface)'} stroke="var(--jd-ink-2)" strokeWidth="1.5" />
        {model.lightOn && <rect x="200" y="112" width="120" height="10" rx="4" fill="var(--jd-warn)" opacity="0.5" className="twin-glow" />}
      </Part>

      {/* bandeja, maceta y planta (conceptual) */}
      <polygon points="150,330 240,355 330,330 240,305" fill={GRAY} stroke={LINE} />
      <Part id="planta" label="Planta (representación conceptual)" {...p}>
        <path d="M240 296 C226 270 214 262 206 238 C226 242 238 258 240 280 C242 256 256 238 278 230 C270 258 254 272 240 296Z" fill="color-mix(in srgb, var(--jd-green-500) 70%, var(--jd-surface))" stroke="var(--jd-green-500)" strokeWidth="1.5" />
        <path d="M240 296 C236 262 236 246 244 222" fill="none" stroke="var(--jd-green-500)" strokeWidth="2" strokeLinecap="round" />
        <path d="M244 258 C258 250 268 252 274 246 C268 262 256 266 244 258Z" fill="color-mix(in srgb, var(--jd-green-500) 55%, var(--jd-surface))" stroke="var(--jd-green-500)" strokeWidth="1" />
      </Part>
      <Part id="sustrato" label="Sensor de humedad del suelo" {...p}>
        <path d="M214 304 L218 334 Q240 342 262 334 L266 304 Z" fill="color-mix(in srgb, var(--jd-warn) 30%, var(--jd-ink-2))" stroke={LINE} />
        <ellipse cx="240" cy="304" rx="26" ry="8" fill="color-mix(in srgb, var(--jd-ink) 55%, var(--jd-warn))" stroke={LINE} />
        <rect x="254" y="298" width="4" height="26" rx="1" fill="var(--jd-ink-2)" />
        <rect x="251" y="292" width="10" height="8" rx="2" fill="var(--jd-orange, var(--jd-warn))" />
      </Part>
      <Part id="dht11" label="Sensor DHT11" {...p}>
        <rect x="156" y="320" width="16" height="20" rx="2" fill="var(--jd-surface)" stroke="var(--jd-water)" strokeWidth="2" />
        <path d="M159 326h10M159 330h10M159 334h10" stroke="var(--jd-water)" strokeWidth="1" />
      </Part>

      {/* tanque con sensor ultrasónico y bomba */}
      <Part id="tanque" label="Tanque de agua" {...p}>
        <polygon points="500,218 590,218 590,296 500,296" fill={GRAY_L} stroke="var(--jd-water)" strokeWidth="1.5" />
        <polygon points="590,218 622,200 622,278 590,296" fill={GRAY} stroke={LINE} />
        <polygon points="500,218 532,200 622,200 590,218" fill={GRAY_D} stroke={LINE} />
        <text x="545" y="254" textAnchor="middle" fontSize="11" fill="var(--jd-ink-2)">Tanque</text>
      </Part>
      <Part id="bomba" label="Bomba sumergible" {...p}>
        <rect x="512" y="270" width="34" height="18" rx="6" fill={model.pumpOn ? 'var(--jd-water)' : 'var(--jd-surface)'} stroke="var(--jd-water)" strokeWidth="2" strokeDasharray={model.components.bomba.state === 'desconocido' ? '3 3' : undefined} />
        <circle cx="529" cy="279" r="4" fill="none" stroke={model.pumpOn ? 'var(--jd-surface)' : 'var(--jd-water)'} strokeWidth="1.5" className={model.pumpOn ? 'twin-spin' : undefined} />
      </Part>
      <Part id="ultrasonico" label="Sensor ultrasónico HC-SR04" {...p}>
        <rect x="528" y="192" width="52" height="16" rx="3" fill="var(--jd-surface)" stroke="var(--jd-ink-2)" strokeWidth="1.5" />
        <circle cx="540" cy="200" r="5" fill={GRAY_D} stroke="var(--jd-ink-2)" />
        <circle cx="568" cy="200" r="5" fill={GRAY_D} stroke="var(--jd-ink-2)" />
      </Part>

      {/* regla cualitativa de nivel (sin porcentaje de llenado) */}
      <g aria-hidden>
        <rect x="654" y="222" width="14" height="44" fill="var(--jd-green-500)" opacity={unknown ? 0.25 : 0.7} />
        <rect x="654" y="266" width="14" height="20" fill="var(--jd-warn)" opacity={unknown ? 0.25 : 0.7} />
        <rect x="654" y="286" width="14" height="40" fill="var(--jd-danger)" opacity={unknown ? 0.25 : 0.7} />
        {markerY !== null && <polygon points={`650,${markerY} 640,${markerY - 5} 640,${markerY + 5}`} fill="var(--jd-ink)" data-testid="twin-marker" data-zone={zone} />}
        <text x="674" y="246" fontSize="10" fill="var(--jd-ink-2)">2–4 cm</text>
        <text x="674" y="279" fontSize="10" fill="var(--jd-ink-2)">4–5 cm</text>
        <text x="674" y="310" fontSize="10" fill="var(--jd-ink-2)">&gt; 5 cm</text>
      </g>

      {/* manguera: de la bomba a la maceta */}
      <Part id="manguera" label="Manguera de riego" {...p}>
        <path d="M512 280 C430 250 330 250 262 292" fill="none" stroke="var(--jd-water)" strokeWidth="6" opacity="0.28" strokeLinecap="round" />
        <path d="M512 280 C430 250 330 250 262 292" fill="none" stroke="var(--jd-water)" strokeWidth="2.5" strokeLinecap="round" strokeDasharray={model.pumpOn ? '8 8' : undefined} className={model.pumpOn ? 'twin-flow' : undefined} opacity={model.components.manguera.state === 'desconocido' ? 0.35 : 1} />
      </Part>

      {/* caja electrónica con ESP32, LEDs y buzzer */}
      <Part id="caja" label="Caja de circuitos" {...p}>
        <polygon points="405,330 475,330 475,368 405,368" fill={GRAY_L} stroke={LINE} />
        <polygon points="475,330 497,318 497,356 475,368" fill={GRAY} stroke={LINE} />
        <polygon points="405,330 427,318 497,318 475,330" fill={GRAY_D} stroke={LINE} />
      </Part>
      <Part id="esp32" label="ESP32 DevKit" {...p}>
        <rect x="412" y="338" width="40" height="24" rx="2" fill="color-mix(in srgb, var(--jd-green-500) 55%, var(--jd-surface))" stroke="var(--jd-ink-2)" />
        <rect x="420" y="342" width="16" height="12" fill="var(--jd-ink-2)" />
        <text x="432" y="360" textAnchor="middle" fontSize="6" fill="var(--jd-ink)">ESP32</text>
      </Part>
      <Part id="leds" label="Indicadores LED" {...p}>
        {(['VERDE', 'AMARILLO', 'ROJO'] as const).map((k, i) => (
          <g key={k}>
            {model.led === k && <circle cx={438 + i * 14} cy="324" r="8" fill={LED_COLOR[k]} opacity="0.35" className="twin-glow" />}
            <circle cx={438 + i * 14} cy="324" r="4.5" fill={model.led === k ? LED_COLOR[k] : 'var(--jd-surface)'} stroke={LED_COLOR[k]} strokeWidth="1.5" strokeDasharray={unknown ? '2 2' : undefined} data-testid={`twin-led-${k}`} data-lit={model.led === k} />
          </g>
        ))}
      </Part>
      <Part id="buzzer" label="Buzzer" {...p}>
        {/* área de impacto: las ondas amplían el grupo y su centro no debe caer sobre la caja */}
        <rect x="476" y="311" width="32" height="22" fill="transparent" />
        <circle cx="484" cy="322" r="6" fill={model.buzzerOn ? 'var(--jd-danger)' : 'var(--jd-surface)'} stroke="var(--jd-danger)" strokeWidth="1.5" strokeDasharray={model.components.buzzer.state === 'desconocido' ? '2 2' : undefined} />
        {model.buzzerOn && <><path d="M493 316 q6 6 0 12" fill="none" stroke="var(--jd-danger)" strokeWidth="1.5" className="twin-wave" /><path d="M497 313 q9 9 0 18" fill="none" stroke="var(--jd-danger)" strokeWidth="1.5" className="twin-wave twin-wave-2" /></>}
      </Part>

      {/* conectividad (sólo si hay datos vigentes) */}
      {model.online && (
        <g aria-hidden fill="none" stroke="var(--jd-green-500)" strokeWidth="2" strokeLinecap="round">
          <path d="M424 300 q16 -14 32 0" className="twin-wave" />
          <path d="M416 290 q24 -22 48 0" className="twin-wave twin-wave-2" />
          <path d="M408 280 q32 -30 64 0" className="twin-wave twin-wave-3" />
        </g>
      )}
    </svg>
  )
}
