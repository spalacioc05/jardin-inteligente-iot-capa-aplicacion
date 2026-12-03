import { useEffect, useMemo, useState } from 'react'

export type Preset = '1h' | '6h' | '24h' | '7d' | '30d' | 'custom'
export const PRESETS: { value: Exclude<Preset, 'custom'>; label: string; ms: number }[] = [
  { value: '1h', label: '1 h', ms: 3600_000 },
  { value: '6h', label: '6 h', ms: 6 * 3600_000 },
  { value: '24h', label: '24 h', ms: 24 * 3600_000 },
  { value: '7d', label: '7 días', ms: 7 * 24 * 3600_000 },
  { value: '30d', label: '30 días', ms: 30 * 24 * 3600_000 },
]

/** Rango relativo estable: se recalcula una vez por minuto (evita claves de caché que cambian en cada render). */
export function usePresetRange(preset: Exclude<Preset, 'custom'>) {
  const [tick, setTick] = useState(() => Math.floor(Date.now() / 60_000))
  useEffect(() => {
    const id = setInterval(() => setTick(Math.floor(Date.now() / 60_000)), 60_000)
    return () => clearInterval(id)
  }, [])
  return useMemo(() => {
    const to = tick * 60_000 + 60_000
    const ms = PRESETS.find((p) => p.value === preset)!.ms
    return { from: new Date(to - ms).toISOString(), to: new Date(to).toISOString() }
  }, [preset, tick])
}

export function useDebounced<T>(value: T, ms = 400): T {
  const [v, setV] = useState(value)
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms)
    return () => clearTimeout(id)
  }, [value, ms])
  return v
}

/** Ventana deslizante de `ms` milisegundos hasta «ahora»; se recalcula una vez por minuto (clave de caché estable). */
export function useWindowRange(ms: number) {
  const [tick, setTick] = useState(() => Math.floor(Date.now() / 60_000))
  useEffect(() => {
    const id = setInterval(() => setTick(Math.floor(Date.now() / 60_000)), 60_000)
    return () => clearInterval(id)
  }, [])
  return useMemo(() => {
    const to = tick * 60_000 + 60_000
    return { from: new Date(to - ms).toISOString(), to: new Date(to).toISOString() }
  }, [ms, tick])
}
