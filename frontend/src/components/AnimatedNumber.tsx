import { useEffect, useRef, useState } from 'react'
import { fmtNumber } from '@/lib/format'

const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/**
 * Muestra un número que se interpola suavemente hacia su nuevo valor (≈ 450 ms) y destaca el cambio un instante.
 * Con `prefers-reduced-motion` o sin animación disponible, muestra el valor exacto de inmediato. El texto final
 * SIEMPRE es el valor real (la interpolación sólo ocurre entre valores reales ya recibidos).
 */
export function AnimatedNumber({ value, digits = 0 }: { value: number; digits?: number }) {
  const [shown, setShown] = useState(value)
  const [flash, setFlash] = useState(false)
  const from = useRef(value)
  const first = useRef(true)

  useEffect(() => {
    if (first.current) { first.current = false; from.current = value; return }
    if (value === from.current) return
    setFlash(true)
    const off = setTimeout(() => setFlash(false), 700)
    if (reduced() || typeof requestAnimationFrame === 'undefined') { from.current = value; setShown(value); return () => clearTimeout(off) }
    const start = performance.now()
    const a = from.current
    let raf = 0
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / 450)
      const e = 1 - (1 - t) ** 3
      setShown(a + (value - a) * e)
      if (t < 1) raf = requestAnimationFrame(step)
      else from.current = value
    }
    raf = requestAnimationFrame(step)
    return () => { cancelAnimationFrame(raf); clearTimeout(off); from.current = value }
  }, [value])

  return <span className={flash ? 'jd-flash' : undefined} data-value={value}>{fmtNumber(shown, digits)}</span>
}
