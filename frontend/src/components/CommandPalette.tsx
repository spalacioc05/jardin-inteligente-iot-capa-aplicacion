import * as RD from '@radix-ui/react-dialog'
import { CornerDownLeft, Moon, Search, Sun, type LucideIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { cn } from '@/lib/cn'
import { useDevices } from '@/hooks/useDevices'
import { useTheme } from '@/hooks/useTheme'
import { NAV } from '@/layouts/nav'
import { Cpu } from 'lucide-react'

interface Action { id: string; label: string; hint: string; icon: LucideIcon; run: () => void; keywords?: string }

const norm = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()

/** Abre la paleta con ⌘K / Ctrl+K desde cualquier página. */
export function usePaletteShortcut(toggle: () => void) {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); toggle() }
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [toggle])
}

/**
 * Paleta de comandos: ir a cualquier página, cambiar de dispositivo o de tema con el teclado.
 * Sólo navegación y preferencias de la interfaz: nunca envía órdenes al dispositivo.
 */
export function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const nav = useNavigate()
  const { devices, selected, select } = useDevices()
  const { theme, toggle } = useTheme()
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const listRef = useRef<HTMLUListElement>(null)

  const actions = useMemo<Action[]>(() => [
    ...NAV.map((n) => ({ id: `go:${n.to}`, label: n.label, hint: 'Ir a', icon: n.icon, run: () => nav(n.to) })),
    ...devices.filter((d) => d.id !== selected?.id).map((d) => ({ id: `dev:${d.id}`, label: `${d.name}${d.simulated ? ' · simulado' : ''}`, hint: 'Cambiar dispositivo', icon: Cpu, run: () => select(d.id), keywords: 'dispositivo' })),
    { id: 'theme', label: theme === 'dark' ? 'Tema claro' : 'Tema oscuro', hint: 'Apariencia', icon: theme === 'dark' ? Sun : Moon, run: toggle, keywords: 'tema claro oscuro modo' },
  ], [nav, devices, selected?.id, select, theme, toggle])

  const shown = useMemo(() => {
    const t = norm(q.trim())
    return t ? actions.filter((a) => norm(`${a.label} ${a.hint} ${a.keywords ?? ''}`).includes(t)) : actions
  }, [actions, q])

  useEffect(() => { setActive(0) }, [q, open])
  useEffect(() => { if (!open) setQ('') }, [open])
  useEffect(() => { listRef.current?.children[active]?.scrollIntoView({ block: 'nearest' }) }, [active])

  const choose = (a: Action | undefined) => { if (!a) return; onOpenChange(false); a.run() }
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(shown.length - 1, i + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(0, i - 1)) }
    else if (e.key === 'Enter') { e.preventDefault(); choose(shown[active]) }
  }

  return (
    <RD.Root open={open} onOpenChange={onOpenChange}>
      <RD.Portal>
        <RD.Overlay className="fixed inset-0 z-[60] bg-black/40 backdrop-blur-[2px]" />
        <RD.Content aria-label="Paleta de comandos" data-testid="command-palette" className="jd-pop fixed left-1/2 top-[12vh] z-[60] w-[min(94vw,34rem)] -translate-x-1/2 overflow-hidden rounded-card border border-line bg-surface shadow-2xl" onKeyDown={onKey}>
          <RD.Title className="sr-only">Buscar o ir a…</RD.Title>
          <RD.Description className="sr-only">Escriba para filtrar páginas y acciones; use las flechas y Enter.</RD.Description>
          <div className="flex items-center gap-2 border-b border-line px-4">
            <Search className="size-4 text-ink-2" aria-hidden />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar páginas, dispositivos, tema…" aria-label="Buscar" role="combobox" aria-expanded="true" aria-controls="palette-list"
              className="h-12 w-full bg-transparent text-sm text-ink placeholder:text-ink-2 focus:outline-none" />
            <kbd className="hidden rounded border border-line px-1.5 py-0.5 text-[10px] text-ink-2 sm:block">Esc</kbd>
          </div>
          <ul ref={listRef} id="palette-list" role="listbox" className="scroll-thin max-h-[52vh] overflow-y-auto p-1.5">
            {shown.length === 0 && <li className="px-3 py-6 text-center text-sm text-ink-2">Sin resultados para «{q}».</li>}
            {shown.map((a, i) => {
              const Icon = a.icon
              return (
                <li key={a.id} role="option" aria-selected={i === active} data-testid="palette-item" onMouseMove={() => setActive(i)} onClick={() => choose(a)}
                  className={cn('flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-sm transition-colors', i === active ? 'bg-brand-soft text-brand' : 'text-ink')}>
                  <Icon className="size-4 shrink-0" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{a.label}</span>
                  <span className="text-xs text-ink-2">{a.hint}</span>
                  {i === active && <CornerDownLeft className="size-3.5 text-ink-2" aria-hidden />}
                </li>
              )
            })}
          </ul>
        </RD.Content>
      </RD.Portal>
    </RD.Root>
  )
}
