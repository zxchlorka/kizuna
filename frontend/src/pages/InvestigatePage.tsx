import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ConnectionChips } from '@/components/ConnectionChips'
import { EmptyState } from '@/components/EmptyState'
import { FindingList } from '@/components/investigate/FindingList'
import { FindingPane } from '@/components/investigate/FindingPane'
import { PlaceName } from '@/components/investigate/PlaceName'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useInvestigate } from '@/hooks/useInvestigate'
import { findConnection } from '@/lib/databaseConnection'
import { investigationPath, KAFKA_PERIODS, placeKey, placesOfSameId, readInvestigation } from '@/lib/investigate'
import { useConnectionStore } from '@/stores/connections'
import { useInvestigationStore } from '@/stores/investigation'
import { useLinksStore } from '@/stores/links'

/** One id, and what every linked database knows about it. */
export default function InvestigatePage() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const connections = useConnectionStore((state) => state.connections)
  const connectionsLoaded = useConnectionStore((state) => state.loadedOnce)
  const fetchConnections = useConnectionStore((state) => state.fetch)
  const links = useLinksStore((state) => state.links)
  const linksLoaded = useLinksStore((state) => state.loaded)
  const fetchLinks = useLinksStore((state) => state.fetch)
  const { findings, shown, open, show, pause } = useInvestigationStore()
  const investigate = useInvestigate()
  const [error, setError] = useState('')

  const query = useMemo(() => readInvestigation(params), [params])
  const places = useMemo(
    () => (query ? placesOfSameId(links, query.start).filter((item) => findConnection(connections, item.connId)) : []),
    [query, links, connections]
  )
  const [draft, setDraft] = useState(query?.value ?? '')
  useEffect(() => setDraft(query?.value ?? ''), [query])

  useEffect(() => {
    Promise.all([connectionsLoaded || fetchConnections(), linksLoaded || fetchLinks()]).catch((reason) =>
      setError(reason instanceof Error ? reason.message : String(reason))
    )
  }, [connectionsLoaded, fetchConnections, linksLoaded, fetchLinks])

  useEffect(() => {
    if (query && places.length > 0) open(query, places)
  }, [query, places, open])
  // Nobody watches a search after the screen is gone; what it found stays.
  useEffect(() => pause, [pause])

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const value = draft.trim()
    if (query && value && value !== query.value) investigate(query.start, value)
  }

  const ready = connectionsLoaded && linksLoaded
  const current = findings.find((item) => placeKey(item.place) === shown) ?? findings[0]

  return (
    <div className="flex h-screen flex-col bg-background">
      <ConnectionChips investigating />
      {query && (
        <form onSubmit={submit} className="flex h-14 shrink-0 items-center gap-3 border-b border-border px-5">
          <h1 className="shrink-0 text-sm font-medium">Investigate</h1>
          <label className="flex min-w-0 items-center gap-2">
            <PlaceName place={query.start} className="max-w-md text-sm" />
            <span className="font-mono text-sm text-muted-foreground">=</span>
            <Input
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onFocus={(event) => event.target.select()}
              aria-label="Id to investigate"
              spellCheck={false}
              autoComplete="off"
              className="h-8 w-72 min-w-32 font-mono text-sm"
            />
          </label>
          {places.some((item) => item.kind === 'kafka') && (
            <div className="ml-auto flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
              Kafka
              <Select
                value={String(query.hours)}
                onValueChange={(hours) =>
                  navigate(investigationPath({ ...query, hours: Number(hours) }), { replace: true })
                }
              >
                <SelectTrigger className="h-8 w-40 text-xs text-foreground" aria-label="Period to read topics for">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {KAFKA_PERIODS.map((period) => (
                    <SelectItem key={period.hours} value={String(period.hours)} className="text-xs">
                      {period.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </form>
      )}
      {error && !ready ? (
        <div className="p-6">
          <EmptyState
            variant="no_results"
            title="Could not load the links"
            description={error}
            actionLabel="Reload"
            onAction={() => navigate(0)}
          />
        </div>
      ) : !ready ? null : !query || places.length === 0 ? (
        <div className="p-6">
          <EmptyState
            variant="no_results"
            title="No links hold this id"
            description="An investigation follows saved links. Right-click a value in a message, a table or a key and choose Create link, then investigate it."
            actionLabel="Open connections"
            onAction={() => navigate('/')}
          />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <aside className="w-80 shrink-0 overflow-y-auto border-r border-border">
            <FindingList
              findings={findings}
              value={query.value}
              shown={current ? placeKey(current.place) : null}
              onShow={show}
            />
          </aside>
          <main className="min-w-0 flex-1">
            {current && <FindingPane finding={current} query={query} onInvestigate={investigate} />}
          </main>
        </div>
      )}
    </div>
  )
}
