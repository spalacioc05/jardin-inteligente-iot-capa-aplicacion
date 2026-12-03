import { cn } from '@/lib/cn'

export function Segmented<T extends string>({ value, onChange, options, label, disabled }: { value: T | null; onChange: (v: T) => void; options: { value: T; label: string }[]; label: string; disabled?: boolean }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-xl border border-line bg-surface-2 p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          role="radio"
          aria-checked={value === o.value}
          disabled={disabled}
          onClick={() => onChange(o.value)}
          className={cn('rounded-[10px] px-3 py-1.5 text-sm font-medium transition-colors disabled:opacity-50', value === o.value ? 'bg-surface text-ink shadow-card' : 'text-ink-2 hover:text-ink')}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}
