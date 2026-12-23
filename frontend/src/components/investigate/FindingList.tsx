import { Loader2 } from 'lucide-react'
import { ConnectionTypeIcon } from '@/components/ConnectionTypeIcon'
import { PlaceName } from '@/components/investigate/PlaceName'
import { connectionKind } from '@/lib/connectionKind'
import { getConnectionTagClass } from '@/lib/connectionTags'
import { findConnection } from '@/lib/databaseConnection'
import { placeKey } from '@/lib/investigate'
import { cn } from '@/lib/utils'
import { useConnectionStore } from '@/stores/connections'
import type { Finding } from '@/stores/investigation'

function Answer({ finding }: { finding: Finding }) {
  const { state, count, more, objectType, place } = finding
  if (state === 'failed') return <span className="text-destructive">failed</span>
  if (state === 'waiting') return <span>waiting</span>
  const running = state === 'running'
  // A key is there or not: its type says more than the number of its elements.
  const found =
    place.kind === 'redis' ? (objectType ?? '').replace('redis_', '') : `${count}${more && !running ? '+' : ''}`
  return (
    <>
      {running && <Loader2 className="h-3 w-3 animate-spin" aria-label="searching" />}
      {count > 0 ? (
        <span className="text-foreground">{found}</span>
      ) : (
        !running && <span>{state === 'stopped' ? 'stopped' : 'none'}</span>
      )}
    </>
  )
}

interface FindingListProps {
  findings: Finding[]
  value: string
  shown: string | null
  onShow: (key: string) => void
}

/** Every place that can hold the id, by connection, with what it answered. */
export function FindingList({ findings, value, shown, onShow }: FindingListProps) {
  const connections = useConnectionStore((state) => state.connections)
  const groups = [...new Set(findings.map((item) => item.place.connId))]
  return (
    <nav aria-label="Places that hold this id" className="flex flex-col gap-6 p-3">
      {groups.map((connId) => {
        const connection = findConnection(connections, connId)
        const production = connection?.tags?.includes('production')
        return (
          <section key={connId}>
            <h2 className="mb-1 flex h-7 items-center gap-2 px-2 text-xs font-normal text-muted-foreground">
              {connection && <ConnectionTypeIcon type={connectionKind(connection)} className="h-4 w-4 shrink-0" />}
              <span className="min-w-0 truncate">{connection?.name}</span>
              {production && (
                <span
                  className={cn(
                    'ml-auto shrink-0 rounded-sm border px-1.5 text-[11px]',
                    getConnectionTagClass('production')
                  )}
                >
                  production
                </span>
              )}
            </h2>
            <ul className="flex flex-col gap-0.5">
              {findings
                .filter((item) => item.place.connId === connId)
                .map((item) => {
                  const key = placeKey(item.place)
                  const empty = item.state === 'done' && item.count === 0
                  return (
                    <li key={key}>
                      <button
                        type="button"
                        aria-current={key === shown}
                        onClick={() => onShow(key)}
                        className={cn(
                          'flex h-8 w-full items-center gap-3 rounded-sm pl-8 pr-2 text-left outline-none focus-visible:ring-1 focus-visible:ring-ring',
                          key === shown ? 'bg-secondary' : 'hover:bg-muted/40'
                        )}
                      >
                        <PlaceName
                          place={item.place}
                          value={item.place.kind === 'redis' ? value : undefined}
                          className={cn('flex-1', empty && 'opacity-60')}
                        />
                        <span className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                          <Answer finding={item} />
                        </span>
                      </button>
                    </li>
                  )
                })}
            </ul>
          </section>
        )
      })}
    </nav>
  )
}
