import * as RS from '@radix-ui/react-switch'
import { cn } from '@/lib/cn'

export function Switch({ className, ...p }: RS.SwitchProps) {
  return (
    <RS.Root
      className={cn('relative h-6 w-11 shrink-0 rounded-full border border-line bg-surface-2 transition-colors data-[state=checked]:border-brand data-[state=checked]:bg-brand disabled:opacity-50', className)}
      {...p}
    >
      <RS.Thumb className="block size-5 translate-x-0.5 rounded-full bg-white shadow transition-transform data-[state=checked]:translate-x-[21px]" />
    </RS.Root>
  )
}
