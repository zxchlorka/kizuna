import { ConnectionTypeIcon } from '@/components/ConnectionTypeIcon'
import { cn } from '@/lib/utils'
import type { ConnectionType } from '@/types/api'

export type ConnectionTypeFilter = 'all' | ConnectionType

interface ConnectionTypeTabsProps {
  value: ConnectionTypeFilter
  counts: Record<ConnectionTypeFilter, number>
  onChange: (value: ConnectionTypeFilter) => void
}

const filterOptions: Array<{ value: ConnectionTypeFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'postgres', label: 'Postgres' },
  { value: 'redis', label: 'Redis' },
  { value: 'kafka', label: 'Kafka' },
]

export function ConnectionTypeTabs({ value, counts, onChange }: ConnectionTypeTabsProps) {
  return (
    <div
      role="tablist"
      aria-label="Connection type filter"
      className="inline-flex flex-wrap items-center gap-0.5 rounded-md border border-border bg-card p-0.5"
    >
      {filterOptions.map((option) => {
        const active = option.value === value

        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(option.value)}
            className={cn(
              'inline-flex h-7 items-center gap-2 rounded-sm px-2.5 text-sm transition-colors duration-150',
              'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
              active
                ? 'bg-secondary text-foreground shadow-[inset_0_0_0_1px_hsl(var(--border))]'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {option.value !== 'all' && <ConnectionTypeIcon type={option.value} className="h-3.5 w-3.5" />}
            {option.label}
            <span className="font-mono text-xs tabular-nums text-muted-foreground">{counts[option.value]}</span>
          </button>
        )
      })}
    </div>
  )
}
