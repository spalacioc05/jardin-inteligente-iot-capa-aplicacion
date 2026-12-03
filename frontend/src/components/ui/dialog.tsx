import * as RD from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import type { ReactNode } from 'react'

export function Dialog({ open, onOpenChange, title, description, children }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: string; children: ReactNode }) {
  return (
    <RD.Root open={open} onOpenChange={onOpenChange}>
      <RD.Portal>
        <RD.Overlay className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px]" />
        <RD.Content className="jd-enter fixed left-1/2 top-1/2 z-50 w-[min(92vw,30rem)] -translate-x-1/2 -translate-y-1/2 rounded-card border border-line bg-surface p-6 shadow-xl">
          <RD.Title className="text-lg font-semibold text-ink">{title}</RD.Title>
          {description ? <RD.Description className="mt-1 text-sm text-ink-2">{description}</RD.Description> : <RD.Description className="sr-only">{title}</RD.Description>}
          <div className="mt-4">{children}</div>
          <RD.Close className="absolute right-4 top-4 rounded-lg p-1 text-ink-2 hover:bg-surface-2" aria-label="Cerrar"><X className="size-4" /></RD.Close>
        </RD.Content>
      </RD.Portal>
    </RD.Root>
  )
}
