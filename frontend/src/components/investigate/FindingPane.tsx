import { useMemo, type ReactNode } from 'react'
import { ExternalLink, Loader2, RotateCw, Square } from 'lucide-react'
import { ConnectionTypeIcon } from '@/components/ConnectionTypeIcon'
import { FindingMessages } from '@/components/investigate/FindingMessages'
import { FindingRows } from '@/components/investigate/FindingRows'
import { PlaceName } from '@/components/investigate/PlaceName'
import { Button } from '@/components/ui/button'
import { useOpenPlace } from '@/hooks/useOpenLink'
import { connectionKind } from '@/lib/connectionKind'
import { findConnection } from '@/lib/databaseConnection'
import {
  holdsManyIds,
  KAFKA_PERIODS,
  linkedPlaces,
  placeKey,
  type InvestigationQuery,
  type LinkPlace,
} from '@/lib/investigate'
import { buildRedisKey } from '@/lib/links'
import { useConnectionStore } from '@/stores/connections'
import { useInvestigationStore, type Finding } from '@/stores/investigation'
import { useLinksStore } from '@/stores/links'

const number = (value: number) => value.toLocaleString('en-US')

// What the place has to say besides its data: how the search goes, or why there is nothing.
function statusOf({ state, place, count, more, scanned, reached, error }: Finding, query: InvestigationQuery): string {
  const kafka = place.kind === 'kafka'
  const read = kafka && scanned > 0 ? `${number(scanned)} messages read${reached ? `, back to ${reached}` : ''}` : ''
  if (state === 'failed') return error
  if (state === 'waiting') return 'Waiting for other places to answer'
  if (state === 'running') return read || 'Searching'
  if (state === 'stopped') return read ? `Stopped. ${read}` : 'Stopped before it answered'
  if (count === 0) {
    if (place.kind === 'redis') return `No key ${buildRedisKey(place.scope, query.value)}`
    if (!kafka) return `No rows where ${place.field} = ${query.value}`
    const period = KAFKA_PERIODS.find((item) => item.hours === query.hours)
    return `No messages where ${place.field} = ${query.value}. Period: ${period?.label.toLowerCase()}`
  }
  if (kafka) return more ? `First ${number(count)} matches. ${read}` : read
  return more ? `First ${number(count)}. Open in tab to see the rest` : ''
}

interface FindingPaneProps {
  finding: Finding
  query: InvestigationQuery
  onInvestigate: (place: LinkPlace, value: string) => void
}

/** What one place holds, with the ways on: a normal tab, or another id in the data. */
export function FindingPane({ finding, query, onInvestigate }: FindingPaneProps) {
  const { place, state, count, more, cursor } = finding
  const links = useLinksStore((store) => store.links)
  const connection = useConnectionStore((store) => findConnection(store.connections, place.connId))
  const { run, cancel } = useInvestigationStore()
  const openPlace = useOpenPlace()
  const key = placeKey(place)

  const ids = useMemo(() => {
    const here = JSON.parse(key) as string[]
    const found = new Map<string, LinkPlace>()
    for (const item of linkedPlaces(links).flat()) {
      const same = item.connId === here[0] && item.kind === here[1] && item.scope === here[2]
      // Another element of the same list can hold another id.
      if (same && (item.field !== here[3] || holdsManyIds(links, item))) found.set(item.field, item)
    }
    return found
  }, [links, key])

  const busy = state === 'running' || state === 'waiting'
  const status = statusOf(finding, query)
  const action = (label: string, icon: ReactNode, onClick: () => void) => (
    <Button variant="outline" size="sm" className="h-8 shrink-0 gap-1.5 text-xs" onClick={onClick}>
      {icon}
      {label}
    </Button>
  )

  return (
    <section className="flex h-full min-w-0 flex-col" aria-label="Contents">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border px-4">
        {connection && <ConnectionTypeIcon type={connectionKind(connection)} className="h-4 w-4 shrink-0" />}
        <PlaceName place={place} value={query.value} className="text-sm" />
        <span className="min-w-0 truncate text-xs text-muted-foreground">{connection?.name}</span>
        <span className="ml-auto flex shrink-0 gap-2">
          {busy && action('Cancel', <Square className="h-3.5 w-3.5" />, () => cancel(key))}
          {(state === 'stopped' || (state === 'done' && more && cursor)) &&
            action(cursor ? 'Search further' : 'Search again', <RotateCw className="h-3.5 w-3.5" />, () => run(key))}
          {state === 'failed' && action('Retry', <RotateCw className="h-3.5 w-3.5" />, () => run(key))}
          {(count > 0 || place.kind !== 'redis') &&
            action('Open in tab', <ExternalLink className="h-3.5 w-3.5" />, () => openPlace(place, query.value))}
        </span>
      </header>
      {status && (
        <p
          role="status"
          className={
            state === 'failed'
              ? 'flex items-center gap-2 border-b border-border px-4 py-2 text-xs text-destructive'
              : 'flex items-center gap-2 border-b border-border px-4 py-2 text-xs tabular-nums text-muted-foreground'
          }
        >
          {state === 'running' && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />}
          <span className="min-w-0 break-words">{status}</span>
        </p>
      )}
      {count > 0 && (
        <div className="min-h-0 flex-1 overflow-auto">
          {place.kind === 'kafka' ? (
            <FindingMessages key={`${key}${query.value}`} finding={finding} ids={ids} onInvestigate={onInvestigate} />
          ) : (
            <FindingRows finding={finding} ids={ids} onInvestigate={onInvestigate} />
          )}
        </div>
      )}
    </section>
  )
}
