import { cn } from '@/lib/utils'

// Format as tinted mono text: decoded formats stand out from raw text and binary.
const formatStyles: Record<string, string> = {
  json: 'text-emerald-700 dark:text-emerald-400',
  protobuf: 'text-violet-700 dark:text-violet-400',
  binary: 'text-orange-700 dark:text-orange-400',
}

export function KafkaFormatBadge({ format }: { format: string }) {
  return (
    <span className={cn('inline-flex items-center font-mono text-[11px]', formatStyles[format] ?? 'text-muted-foreground')}>
      {format || 'unknown'}
    </span>
  )
}
