import { cn } from '@/lib/cn'

export const Skeleton = ({ className }: { className?: string }) => (
  <div aria-hidden className={cn('jd-skeleton rounded-lg', className)} />
)
