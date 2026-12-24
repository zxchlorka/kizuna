import { Check } from 'lucide-react'
import { ConnectionTypeIcon } from '@/components/ConnectionTypeIcon'
import { connectionKind } from '@/lib/connectionKind'
import { getConnectionTagClass } from '@/lib/connectionTags'
import { findConnection } from '@/lib/databaseConnection'
import type { TargetMatch } from '@/lib/linkTargets'
import { cn } from '@/lib/utils'
import type { Connection } from '@/types/api'

interface TargetMatchesProps {
  matches: TargetMatch[]
  value: string
  connections: Connection[]
  isSelected: (match: TargetMatch) => boolean
  /** The same link is saved already, so there is nothing left to choose. */
  isLinked: (match: TargetMatch) => boolean
  onToggle: (match: TargetMatch) => void
}

// Places already on screen or loaded that hold the source value. The value is marked in
// each, so the row itself says why it is offered. One checked row fills the
// target below, several are saved together.
export function TargetMatches({ matches, value, connections, isSelected, isLinked, onToggle }: TargetMatchesProps) {
  return (
    <div
      role="group"
      aria-label="Found in loaded data"
      className="flex max-h-60 min-w-0 flex-col gap-0.5 overflow-y-auto"
    >
      {matches.map((match) => {
        const connection = findConnection(connections, match.connId)
        const linked = isLinked(match)
        const selected = !linked && isSelected(match)
        return (
          <button
            key={match.id}
            type="button"
            role="checkbox"
            aria-checked={selected}
            disabled={linked}
            onClick={() => onToggle(match)}
            title={`${match.before}${value}${match.after}`}
            className={cn(
              'flex h-8 min-w-0 items-center gap-2 rounded-sm px-2 text-left outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring',
              selected ? 'bg-secondary' : 'enabled:hover:bg-secondary/50',
              linked && 'opacity-60'
            )}
          >
            <span
              className={cn(
                'flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border',
                selected ? 'border-foreground bg-foreground text-background' : 'border-muted-foreground/60',
                linked && 'invisible'
              )}
              aria-hidden="true"
            >
              {selected && <Check className="h-3 w-3" strokeWidth={3} />}
            </span>
            <ConnectionTypeIcon
              type={connection ? connectionKind(connection) : match.kind}
              className="h-4 w-4 shrink-0"
            />
            {/* The name gives way before the value does: the value is the reason. */}
            <span className="flex min-w-0 flex-1 font-mono text-xs text-muted-foreground">
              <span className="truncate whitespace-pre">{match.before}</span>
              <span className="max-w-[60%] shrink-0 truncate text-amber-600 dark:text-amber-400">{value}</span>
              <span className="truncate whitespace-pre">{match.after}</span>
            </span>
            {linked && <span className="shrink-0 text-[11px] text-muted-foreground">linked</span>}
            <span className="max-w-[9rem] shrink-0 truncate text-[11px] text-muted-foreground">{connection?.name}</span>
            {(connection?.tags ?? []).map((tag) => (
              <span
                key={tag}
                className={cn('shrink-0 rounded-sm border px-1.5 text-[11px] leading-4', getConnectionTagClass(tag))}
              >
                {tag}
              </span>
            ))}
          </button>
        )
      })}
    </div>
  )
}
