import { useQuery } from '@tanstack/react-query'
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { DeviceSummary } from '@/types/api'
import { service } from '@/services'

interface Ctx {
  devices: DeviceSummary[]
  selected: DeviceSummary | null
  select: (id: string) => void
  isLoading: boolean
  error: unknown
  refetch: () => void
}

const DeviceCtx = createContext<Ctx | null>(null)
export const useDevices = () => {
  const c = useContext(DeviceCtx)
  if (!c) throw new Error('useDevices fuera de DeviceProvider')
  return c
}

const KEY = 'jardin.device'

export function DeviceProvider({ children }: { children: ReactNode }) {
  const q = useQuery({ queryKey: ['devices'], queryFn: () => service.listDevices(), refetchInterval: 30_000 })
  const [selectedId, setSelectedId] = useState<string | null>(() => localStorage.getItem(KEY))
  const devices = useMemo(() => q.data ?? [], [q.data])

  useEffect(() => {
    if (!devices.length) return
    if (selectedId && devices.some((d) => d.id === selectedId)) return
    // por defecto: primero el dispositivo REAL en línea, luego cualquier real configurado, luego el simulado
    const real = devices.filter((d) => !d.simulated)
    const pick = real.find((d) => d.connection === 'ONLINE') ?? real.find((d) => d.configured) ?? devices.find((d) => d.connection === 'ONLINE') ?? devices.find((d) => d.configured) ?? devices[0]!
    setSelectedId(pick.id)
  }, [devices, selectedId])

  const value = useMemo<Ctx>(
    () => ({
      devices,
      selected: devices.find((d) => d.id === selectedId) ?? null,
      select: (id) => { localStorage.setItem(KEY, id); setSelectedId(id) },
      isLoading: q.isLoading,
      error: q.error,
      refetch: () => void q.refetch(),
    }),
    [devices, selectedId, q],
  )
  return <DeviceCtx.Provider value={value}>{children}</DeviceCtx.Provider>
}
