/** WebSocket con reconexión exponencial (con jitter) y keep-alive. */
export interface SocketOptions {
  url: () => string
  protocols?: () => string[] | undefined
  onMessage: (data: unknown) => void
  onState: (s: 'connecting' | 'open' | 'closed') => void
  onReopen?: () => void
}

export function openSocket(opts: SocketOptions): () => void {
  let ws: WebSocket | null = null
  let attempt = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let ping: ReturnType<typeof setInterval> | undefined
  let stopped = false
  let hadOpen = false

  const connect = () => {
    if (stopped) return
    opts.onState('connecting')
    try {
      ws = new WebSocket(opts.url(), opts.protocols?.())
    } catch {
      schedule()
      return
    }
    ws.onopen = () => {
      attempt = 0
      opts.onState('open')
      if (hadOpen) opts.onReopen?.()
      hadOpen = true
      ping = setInterval(() => ws?.readyState === WebSocket.OPEN && ws.send('ping'), 25_000)
    }
    ws.onmessage = (ev) => {
      try {
        opts.onMessage(JSON.parse(String(ev.data)))
      } catch {
        /* mensaje no JSON: se ignora */
      }
    }
    ws.onclose = () => {
      clearInterval(ping)
      opts.onState('closed')
      schedule()
    }
    ws.onerror = () => ws?.close()
  }

  const schedule = () => {
    if (stopped) return
    const base = Math.min(15_000, 500 * 2 ** attempt++)
    timer = setTimeout(connect, base * (0.7 + Math.random() * 0.6))
  }

  connect()
  return () => {
    stopped = true
    clearTimeout(timer)
    clearInterval(ping)
    ws?.close()
  }
}
