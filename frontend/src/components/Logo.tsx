import { cn } from '@/lib/cn'

/** Marca original «Jardín IoT»: hoja con nodo de circuito. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={cn('size-9', className)} role="img" aria-label="Jardín IoT">
      <rect width="64" height="64" rx="16" fill="#166534" />
      <path d="M32 50V30" stroke="#F6F8F5" strokeWidth="3.5" strokeLinecap="round" />
      <path d="M32 33c0-8 5-13 14-14 0 9-5 14-14 14Z" fill="#22C55E" />
      <path d="M32 40c0-7-4-11-12-12 0 8 4 12 12 12Z" fill="#F6F8F5" />
      <circle cx="46" cy="19" r="3" fill="#F6F8F5" />
      <path d="M46 19h8M46 19l5-5" stroke="#F6F8F5" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

export function Brand({ className }: { className?: string }) {
  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <LogoMark />
      <div className="leading-tight">
        <p className="text-[17px] font-semibold tracking-tight">Jardín IoT</p>
        <p className="text-[11px] opacity-70">Universidad de Antioquia</p>
      </div>
    </div>
  )
}
