import { cn } from '@/lib/utils'
import { getPostgresTypeBadge } from '@/lib/postgresTypes'

export function TypeBadge({ typeName }: { typeName: string }) {
  const badge = getPostgresTypeBadge(typeName)

  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 text-[11px] font-medium lowercase',
        badge.className
      )}
      title={badge.title}
    >
      {badge.label}
    </span>
  )
}
