import { create } from 'zustand'
import { fetchWithTimeout, RequestAbortedError, throwOnApiError } from '@/lib/http'
import { buildRedisKey } from '@/lib/links'
import { placeKey, type InvestigationQuery, type LinkPlace } from '@/lib/investigate'
import { normalizeDataRows } from '@/lib/table'
import { requestMessages, type KafkaMessageRow } from '@/stores/kafka'
import type { ColumnMeta, DataResult, ObjectType, TableRow } from '@/types/api'

export type FindingState = 'waiting' | 'running' | 'done' | 'stopped' | 'failed'

/** What one place answered about the id. */
export interface Finding {
  place: LinkPlace
  state: FindingState
  error: string
  /** Rows, elements of a Redis key, or messages read so far. */
  count: number
  /** There is more than what is shown. */
  more: boolean
  objectType: ObjectType | null
  columns: ColumnMeta[]
  rows: TableRow[]
  messages: KafkaMessageRow[]
  // Kafka: where the next step continues, and how far the search has walked.
  cursor: Record<string, number> | null
  since: string
  scanned: number
  reached: string
}

interface InvestigationStore {
  query: InvestigationQuery | null
  findings: Finding[]
  /** The place on the right: the first to answer with something, until one is picked. */
  shown: string | null
  picked: boolean
  open: (query: InvestigationQuery, places: LinkPlace[]) => void
  show: (key: string) => void
  /** Runs one place again, or lets a topic search go on from where it is. */
  run: (key: string) => void
  cancel: (key: string) => void
  /** Leaves what was found and stops the rest. */
  pause: () => void
  close: () => void
}

const ROW_LIMIT = 50
// A search stops here and waits to be asked for more.
const MESSAGE_LIMIT = 100
// The browser keeps six connections to one host. Two stay free, so slow tables
// do not hold up the tab that opens next.
const PARALLEL = 4

const controllers = new Map<string, AbortController>()

function blank(place: LinkPlace, hours: number): Finding {
  return {
    place,
    state: 'waiting',
    error: '',
    count: 0,
    more: false,
    objectType: null,
    columns: [],
    rows: [],
    messages: [],
    cursor: null,
    // Fixed once: a search that goes on later still reads the same period.
    since: place.kind === 'kafka' && hours > 0 ? new Date(Date.now() - hours * 3_600_000).toISOString() : '',
    scanned: 0,
    reached: '',
  }
}

async function readObject(place: LinkPlace, value: string, signal: AbortSignal): Promise<Partial<Finding>> {
  const redis = place.kind === 'redis'
  const object = redis ? buildRedisKey(place.scope, value) : place.scope
  const params = new URLSearchParams({ limit: String(ROW_LIMIT) })
  if (!redis) params.set('filters', JSON.stringify([{ column: place.field, op: 'eq', value }]))
  // No deadline: a table without an index on this column is slow, not broken.
  const res = await fetchWithTimeout(
    `/api/connections/${place.connId}/objects/${encodeURIComponent(object)}/data?${params.toString()}`,
    undefined,
    Infinity,
    signal
  )
  // No such key is an answer. No such table is a mistake in the link.
  if (redis && res.status === 404) return {}
  await throwOnApiError(res)
  const result = (await res.json()) as DataResult
  const rows = normalizeDataRows(result)
  return {
    columns: result.columns ?? [],
    rows,
    count: rows.length,
    more: result.has_more,
    objectType: redis ? ((result.meta?.type as ObjectType | undefined) ?? null) : null,
  }
}

export const useInvestigationStore = create<InvestigationStore>((set, get) => {
  const patch = (key: string, changes: Partial<Finding>) =>
    set((state) => {
      const findings = state.findings.map((item) => (placeKey(item.place) === key ? { ...item, ...changes } : item))
      const first = !state.shown && (changes.count ?? 0) > 0 ? key : state.shown
      return { findings, shown: first }
    })

  const search = async (key: string, value: string, signal: AbortSignal) => {
    const read = () => get().findings.find((item) => placeKey(item.place) === key)
    const enough = (read()?.count ?? 0) + MESSAGE_LIMIT
    for (;;) {
      const now = read()
      if (!now || signal.aborted) return
      const { place, since } = now
      const data = await requestMessages(
        place.connId,
        place.scope,
        null,
        now.cursor,
        { conditions: [{ field: place.field, value, op: 'eq' }], mode: 'and' },
        since ? { offset: '', timestamp: since } : null,
        'newest',
        signal
      )
      if (signal.aborted) return
      const seen = new Set(now.messages.map((row) => `${row.partition}:${row.offset}`))
      const messages = [
        ...now.messages,
        ...(data.rows ?? []).filter((row) => !seen.has(`${row.partition}:${row.offset}`)),
      ]
      const cursor = data.meta?.has_older ? (data.meta.next_before_offsets ?? null) : null
      patch(key, {
        messages,
        count: messages.length,
        cursor,
        more: cursor !== null,
        scanned: now.scanned + (data.meta?.scanned ?? 0),
        reached: data.meta?.scan_reached ?? now.reached,
      })
      if (!cursor || messages.length >= enough) return
    }
  }

  const runPlace = async (item: Finding, value: string) => {
    const key = placeKey(item.place)
    const controller = new AbortController()
    controllers.set(key, controller)
    const { signal } = controller
    patch(key, { state: 'running', error: '' })
    try {
      if (item.place.kind === 'kafka') await search(key, value, signal)
      else {
        const found = await readObject(item.place, value, signal)
        if (!signal.aborted) patch(key, found)
      }
      if (!signal.aborted) patch(key, { state: 'done' })
    } catch (error) {
      // Whoever aborted it has already said what the place shows now.
      if (signal.aborted || error instanceof RequestAbortedError) return
      patch(key, { state: 'failed', error: error instanceof Error ? error.message : String(error) })
    } finally {
      if (controllers.get(key) === controller) controllers.delete(key)
      next()
    }
  }

  // Redis answers from memory, so it never waits behind a table.
  const next = () => {
    const { query, findings } = get()
    if (!query) return
    const waiting = findings.filter((item) => item.state === 'waiting')
    waiting.sort((left, right) => Number(right.place.kind === 'redis') - Number(left.place.kind === 'redis'))
    for (const item of waiting.slice(0, Math.max(0, PARALLEL - controllers.size))) void runPlace(item, query.value)
  }

  const abort = (key: string) => {
    controllers.get(key)?.abort()
    controllers.delete(key)
  }
  const abortAll = () => Array.from(controllers.keys()).forEach(abort)

  return {
    query: null,
    findings: [],
    shown: null,
    picked: false,

    open: (query, places) => {
      const { query: before, findings } = get()
      const sameId = before?.value === query.value
      // What is already known stays: coming back to the screen, or another
      // period, must not read every table again.
      const kept = new Map(
        findings
          .filter((item) => sameId && (item.place.kind !== 'kafka' || before.hours === query.hours))
          .map((item) => [
            placeKey(item.place),
            item.state === 'stopped' ? { ...item, state: 'waiting' as const } : item,
          ])
      )
      const wanted = new Set(places.map(placeKey))
      findings.map((item) => placeKey(item.place)).forEach((key) => !(kept.has(key) && wanted.has(key)) && abort(key))
      const shown = get().shown
      const keepShown = sameId && shown !== null && wanted.has(shown)
      set({
        query,
        findings: places.map((place) => kept.get(placeKey(place)) ?? blank(place, query.hours)),
        shown: keepShown ? shown : null,
        picked: keepShown && get().picked,
      })
      next()
    },

    show: (key) => set({ shown: key, picked: true }),

    run: (key) => {
      patch(key, { state: 'waiting' })
      next()
    },

    cancel: (key) => {
      abort(key)
      patch(key, { state: 'stopped' })
      next()
    },

    pause: () => {
      set((state) => ({
        findings: state.findings.map((item) =>
          item.state === 'running' || item.state === 'waiting' ? { ...item, state: 'stopped' } : item
        ),
      }))
      abortAll()
    },

    close: () => {
      abortAll()
      set({ query: null, findings: [], shown: null, picked: false })
    },
  }
})
