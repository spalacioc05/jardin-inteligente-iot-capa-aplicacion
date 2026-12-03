import { cva, type VariantProps } from 'class-variance-authority'
import type { HTMLAttributes } from 'react'
import { cn } from '@/lib/cn'

const badge = cva('inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap', {
  variants: {
    tone: {
      neutral: 'bg-surface-2 text-ink-2',
      ok: 'bg-ok-soft text-brand',
      warn: 'bg-warn-soft text-warn',
      danger: 'bg-danger-soft text-danger',
      water: 'bg-[color-mix(in_srgb,var(--jd-water)_14%,transparent)] text-water',
      sim: 'bg-sim-soft text-sim',
      outline: 'border border-line text-ink-2',
    },
  },
  defaultVariants: { tone: 'neutral' },
})

export function Badge({ className, tone, ...p }: HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badge>) {
  return <span className={cn(badge({ tone }), className)} {...p} />
}
