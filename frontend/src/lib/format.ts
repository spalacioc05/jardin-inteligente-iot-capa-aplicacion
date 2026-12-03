import type { Quality, SensorKey, VariableKey } from '@/types/api'

export const ND = 'N/D'
const LOCALE = 'es-CO'
const TZ = 'America/Bogota'

export function fmtNumber(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || Number.isNaN(v)) return ND
  return new Intl.NumberFormat(LOCALE, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v)
}

export function fmtTime(iso: string | null | undefined, withSeconds = true): string {
  if (!iso) return '—'
  return new Intl.DateTimeFormat(LOCALE, {
    hour: '2-digit', minute: '2-digit', ...(withSeconds ? { second: '2-digit' } : {}), hour12: false, timeZone: TZ,
  }).format(new Date(iso))
}

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Intl.DateTimeFormat(LOCALE, {
    day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone: TZ,
  }).format(new Date(iso))
}

export function fmtDuration(seconds: number): string {
  const s = Math.round(seconds)
  if (s < 60) return `${s} s`
  const m = Math.floor(s / 60)
  const r = s % 60
  if (m < 60) return r ? `${m} min ${r} s` : `${m} min`
  const h = Math.floor(m / 60)
  return `${h} h ${m % 60} min`
}

export function fmtAgo(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return 'nunca'
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000))
  if (s < 5) return 'ahora mismo'
  if (s < 60) return `hace ${s} s`
  if (s < 3600) return `hace ${Math.floor(s / 60)} min`
  if (s < 86400) return `hace ${Math.floor(s / 3600)} h`
  return `hace ${Math.floor(s / 86400)} d`
}

export function greeting(date = new Date()): string {
  const h = Number(new Intl.DateTimeFormat('en', { hour: 'numeric', hour12: false, timeZone: TZ }).format(date))
  if (h < 12) return 'Buenos días'
  if (h < 19) return 'Buenas tardes'
  return 'Buenas noches'
}

export const VARIABLES: Record<
  VariableKey,
  { label: string; short: string; unit: string; digits: number; sensor: SensorKey; color: string; hint: string }
> = {
  humedad_suelo: {
    label: 'Humedad del suelo', short: 'Suelo', unit: '%', digits: 1, sensor: 'suelo',
    color: 'var(--jd-green-700)', hint: 'Indicador relativo calibrado, no humedad volumétrica.',
  },
  distancia_tanque_cm: {
    label: 'Distancia al agua del tanque', short: 'Tanque', unit: 'cm', digits: 1, sensor: 'distancia',
    color: 'var(--jd-water)', hint: 'Distancia del sensor al agua. No es porcentaje de llenado.',
  },
  temperatura_ambiente: {
    label: 'Temperatura ambiental', short: 'Temperatura', unit: '°C', digits: 0, sensor: 'temperatura',
    color: 'var(--jd-temp)', hint: 'DHT11: resolución de 1 °C.',
  },
  humedad_ambiente: {
    label: 'Humedad relativa del aire', short: 'Aire', unit: '%', digits: 0, sensor: 'humedad_aire',
    color: 'var(--jd-air)', hint: 'DHT11: resolución de 1 %.',
  },
  iluminacion_pct: {
    label: 'Intensidad luminosa relativa', short: 'Luz', unit: '%', digits: 1, sensor: 'luz',
    color: 'var(--jd-light)', hint: 'Indicador relativo del LDR, no lux.',
  },
}

export const VARIABLE_KEYS = Object.keys(VARIABLES) as VariableKey[]

export const QUALITY_LABEL: Record<Quality, string> = {
  OK: 'Lectura válida',
  INVALIDA: 'Lectura inválida',
  SIN_DATO: 'Sin dato',
}

export const ADAPTER_LABEL: Record<string, string> = {
  simulator: 'Simulador',
  http: 'HTTP directo',
  mqtt: 'MQTTS',
  rainmaker: 'ESP RainMaker',
  serial_usb: 'USB serial (sólo lectura)',
  none: 'Sin configurar',
}

export const REASON_LABEL: Record<string, string> = {
  NIVEL_TANQUE_INSUFICIENTE: 'Nivel del tanque insuficiente (≥ 4 cm)',
  EMERGENCIA_TANQUE: 'Emergencia del tanque (> 5 cm)',
  SENSOR_DISTANCIA_INVALIDO: 'Ultrasónico sin lectura válida',
  SENSOR_SUELO_INVALIDO: 'Sensor de suelo sin lectura válida',
  SUELO_HUMEDO: 'El suelo ya alcanzó el umbral de humedad',
  REPOSO_OBLIGATORIO: 'Reposo obligatorio de la bomba (5 s)',
  BOMBA_YA_ACTIVA: 'La bomba ya está en marcha',
  MODO_AUTOMATICO_ACTIVO: 'Actuador en modo automático',
  DURACION_INVALIDA: 'Duración fuera de los límites',
  COMANDO_EXPIRADO: 'La orden caducó',
  COMANDO_DUPLICADO: 'Orden duplicada',
  DISPOSITIVO_DESCONECTADO: 'Dispositivo desconectado',
  ESTADO_DESCONOCIDO: 'Aún no hay estado del dispositivo',
  COMANDO_NO_SOPORTADO: 'Orden no soportada',
  CONFIGURACION_INVALIDA: 'Configuración rechazada',
  ERROR_DE_ENVIO: 'No se pudo entregar la orden',
  SIN_CONFIRMACION: 'Sin confirmación del dispositivo',
}

export const reasonLabel = (r: string | null | undefined) => (r ? (REASON_LABEL[r] ?? r) : '')
