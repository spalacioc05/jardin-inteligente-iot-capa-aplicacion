import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Command, CommandRequest } from '@/types/api'
import { reasonLabel } from '@/lib/format'
import { service } from '@/services'
import { ApiError, errorMessage } from '@/services/http'
import { useToast } from './useToast'

export const isTerminal = (s: Command['state']) => ['CONFIRMADO', 'RECHAZADO', 'EXPIRADO', 'FALLIDO'].includes(s)

export interface Blocked { reasons: string[]; command: Command | null; message: string }

/** El identificador de orden es siempre un UUID (idempotencia extremo a extremo, también en cloud). */
const newId = (): string => crypto.randomUUID()

/** Envía órdenes y sigue su ciclo de vida. Jamás supone ejecución: sólo el dispositivo confirma. */
export function useCommandRunner(deviceId: string | undefined) {
  const qc = useQueryClient()
  const { toast } = useToast()
  const [lastId, setLastId] = useState<string | null>(null)
  const [blocked, setBlocked] = useState<Blocked | null>(null)
  const announced = useRef(new Set<string>())

  const mutation = useMutation({
    mutationFn: (req: CommandRequest) => service.sendCommand(deviceId!, { ...req, command_id: req.command_id ?? newId() }),
    onMutate: () => setBlocked(null),
    onSuccess: (cmd) => {
      qc.setQueryData(['command', cmd.id], cmd)
      setLastId(cmd.id)
      void qc.invalidateQueries({ queryKey: ['commands', deviceId] })
    },
    onError: (e) => {
      if (e instanceof ApiError && e.code === 'COMMAND_BLOCKED') {
        const d = e.details as { command?: Command; reasons?: string[] } | undefined
        setBlocked({ reasons: d?.reasons ?? [], command: d?.command ?? null, message: e.message })
        void qc.invalidateQueries({ queryKey: ['commands', deviceId] })
        toast({ tone: 'error', title: 'Orden bloqueada por seguridad', description: (d?.reasons ?? []).map(reasonLabel).join(' · ') || e.message })
      } else {
        toast({ tone: 'error', title: 'No se pudo enviar la orden', description: errorMessage(e) })
      }
    },
  })

  const last = useQuery({
    queryKey: ['command', lastId],
    queryFn: () => service.getCommand(lastId!),
    enabled: !!lastId,
    // el WebSocket actualiza la caché; este sondeo es sólo respaldo mientras la orden está abierta
    refetchInterval: (q) => (q.state.data && isTerminal(q.state.data.state) ? false : 1500),
  })

  useEffect(() => {
    const c = last.data
    if (!c || !isTerminal(c.state) || announced.current.has(c.id)) return
    announced.current.add(c.id)
    if (c.state === 'CONFIRMADO') toast({ tone: 'success', title: 'Orden confirmada por el dispositivo', description: `${c.comando} · ${c.estado_solicitado}` })
    else toast({ tone: 'error', title: `Orden ${c.state.toLowerCase()}`, description: reasonLabel(c.reason) || undefined })
    void qc.invalidateQueries({ queryKey: ['status', deviceId] })
  }, [last.data, toast, qc, deviceId])

  const run = useCallback((req: CommandRequest) => mutation.mutate(req), [mutation])
  return { run, sending: mutation.isPending, last: last.data ?? null, blocked, clearBlocked: () => setBlocked(null) }
}
