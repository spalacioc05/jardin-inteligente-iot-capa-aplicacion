/** Fuente ÚNICA de datos del gemelo: usa los mismos hooks/queries que el resto de la app (`useStatus`, `useInventory`).
 *  React Query comparte una sola entrada de caché por dispositivo (clave `['status', id]`), que el proveedor de tiempo real
 *  (WebSocket local o Supabase Realtime) mantiene viva: el Resumen y la página del gemelo ven el MISMO estado, sin consultas
 *  duplicadas ni valores inconsistentes. El modelo se memoriza por el contenido del estado: cambia sólo cuando llega un dato nuevo. */
import { useMemo } from 'react'
import { useInventory, useStatus } from '@/hooks/queries'
import { buildTwinModel } from './twinModel'

export function useTwinModel(deviceId: string | undefined) {
  const status = useStatus(deviceId)
  const inventory = useInventory(deviceId)
  const model = useMemo(() => buildTwinModel(status.data, inventory.data), [status.data, inventory.data])
  return { model, status, inventory, ready: !!status.data }
}
