import { useCallback, useEffect, useState, type RefObject } from 'react'

type FsDoc = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => Promise<void> }
type FsEl = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> }

/** Pantalla completa con la Fullscreen API y alternativa «pseudo» (CSS) cuando el navegador no la ofrece (p. ej. iPhone). */
export function useFullscreen(ref: RefObject<HTMLElement | null>) {
  const [native, setNative] = useState(false)
  const [pseudo, setPseudo] = useState(false)

  useEffect(() => {
    const on = () => setNative(!!(document.fullscreenElement ?? (document as FsDoc).webkitFullscreenElement))
    document.addEventListener('fullscreenchange', on)
    document.addEventListener('webkitfullscreenchange', on)
    return () => { document.removeEventListener('fullscreenchange', on); document.removeEventListener('webkitfullscreenchange', on) }
  }, [])
  useEffect(() => {
    if (!pseudo) return
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setPseudo(false) }
    document.addEventListener('keydown', esc)
    document.body.style.overflow = 'hidden'
    return () => { document.removeEventListener('keydown', esc); document.body.style.overflow = '' }
  }, [pseudo])

  const toggle = useCallback(async () => {
    const el = ref.current as FsEl | null
    if (!el) return
    if (native) { await (document.exitFullscreen?.() ?? (document as FsDoc).webkitExitFullscreen?.()); return }
    if (pseudo) { setPseudo(false); return }
    try {
      if (el.requestFullscreen) await el.requestFullscreen()
      else if (el.webkitRequestFullscreen) await el.webkitRequestFullscreen()
      else setPseudo(true)
    } catch { setPseudo(true) }
  }, [ref, native, pseudo])

  return { active: native || pseudo, pseudo, toggle }
}
