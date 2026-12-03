import { useQueryClient } from '@tanstack/react-query'
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { telemetryKey, type Command, type DeviceStatus, type Page, type RealtimeMessage, type Telemetry } from '@/types/api'
import { service } from '@/services'
import { useDevices } from './useDevices'

type State = 'connecting' | 'open' | 'closed'
const Ctx = createContext<State>('connecting')
export const useRealtimeState = () => useContext(Ctx)

export const LIVE_MAX = 400

/** Mantiene vivas las cachés de TanStack Query con los mensajes en tiempo real (sin refrescar la página). */
export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { selected } = useDevices()
  const qc = useQueryClient()
  const [state, setState] = useState<State>('connecting')
  const id = selected?.id

  useEffect(() => {
    if (!id) return
    const apply = (m: RealtimeMessage) => {
      switch (m.type) {
        case 'status':
          qc.setQueryData<DeviceStatus>(['status', id], m.data)
          qc.setQueryData(['devices'], (old: unknown) =>
            Array.isArray(old)
              ? old.map((d) => (d.id === id ? { ...d, connection: m.data.connection, last_seen_at: m.data.last_seen_at } : d))
              : old,
          )
          break
        case 'telemetry':
          qc.setQueryData<Telemetry[]>(['live', id], (old) => {
            if (!old) return old
            if (old.some((t) => telemetryKey(t) === telemetryKey(m.data))) return old
            return [...old, m.data].slice(-LIVE_MAX)
          })
          break
        case 'event':
          void qc.invalidateQueries({ queryKey: ['events'] })
          break
        case 'command':
          qc.setQueryData<Command>(['command', m.data.id], m.data)
          qc.setQueriesData<Page<Command>>({ queryKey: ['commands', id] }, (old) =>
            old
              ? old.items.some((c) => c.id === m.data.id)
                ? { ...old, items: old.items.map((c) => (c.id === m.data.id ? m.data : c)) }
                : { ...old, items: [m.data, ...old.items].slice(0, old.page_size), total: old.total + 1 }
              : old,
          )
          break
        case 'config':
          qc.setQueryData(['config', id], m.data)
          break
        case 'resync':
          void qc.invalidateQueries({ queryKey: ['status', id] })
          void qc.invalidateQueries({ queryKey: ['live', id] })
          void qc.invalidateQueries({ queryKey: ['commands', id] })
          void qc.invalidateQueries({ queryKey: ['config', id] })
          void qc.invalidateQueries({ queryKey: ['events'] })
          break
      }
    }
    return service.subscribe(id, apply, setState)
  }, [id, qc])

  return <Ctx.Provider value={state}>{children}</Ctx.Provider>
}
