import { useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useDevices } from '@/hooks/useDevices'
import { useStatus } from '@/hooks/queries'
import { deriveNotifications, loadAcknowledged, saveAcknowledged, unacknowledgedOpen } from '@/lib/notifications'
import { service } from '@/services'

/** Notificaciones del dispositivo seleccionado. Se refrescan con el tiempo real (clave ['events', …]) y cada 30 s. */
export function useNotifications() {
  const { selected } = useDevices()
  const id = selected?.id
  const status = useStatus(id)
  const simulated = status.data?.simulated ?? selected?.simulated ?? false
  const events = useQuery({
    queryKey: ['events', 'notifications', id],
    queryFn: () => service.listEvents({ deviceId: id, categoria: undefined, page: 1, pageSize: 100 }),
    enabled: !!id, refetchInterval: 30_000, staleTime: 10_000,
  })
  const [ack, setAck] = useState<Set<string>>(() => new Set())
  useEffect(() => { setAck(id ? loadAcknowledged(id) : new Set()) }, [id])

  const list = useMemo(() => (events.data ? deriveNotifications(events.data.items, simulated) : []), [events.data, simulated])
  const pending = useMemo(() => unacknowledgedOpen(list, ack), [list, ack])

  const persist = useCallback((next: Set<string>) => {
    setAck(next)
    if (id) saveAcknowledged(id, next, new Set(list.map((n) => n.id)))
  }, [id, list])
  const acknowledge = useCallback((nid: string) => persist(new Set(ack).add(nid)), [ack, persist])
  const acknowledgeAll = useCallback(() => persist(new Set([...ack, ...list.filter((n) => n.state === 'abierta').map((n) => n.id)])), [ack, list, persist])

  return { selected, simulated, events, list, pending, acknowledged: ack, acknowledge, acknowledgeAll }
}
