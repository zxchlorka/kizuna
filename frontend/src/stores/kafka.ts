import { create } from 'zustand'
import { fetchWithTimeout, RequestAbortedError, throwOnApiError } from '@/lib/http'
import { isJsonFormat } from '@/lib/kafkaColumns'
import { fieldPresence, matchField, matchFieldContains } from '@/lib/jsonPaths'
import type {
  ColumnMeta,
  FilterExpr,
  KafkaOffsetResetRequest,
  KafkaOffsetResetResult,
  KafkaProduceRequest,
  KafkaProduceResult,
  ObjectItem,
} from '@/types/api'

export interface KafkaMessageRow {
  partition: number
  offset: number
  timestamp: string
  key: string
  value: string
  format: string
  headers?: Record<string, string>
}

interface KafkaTopicTabState {
  children: ObjectItem[]
  childrenLoading: boolean
  childrenError: string | null

  messages: KafkaMessageRow[]
  messagesLoading: boolean
  loadingOlder: boolean
  messagesError: string | null
  total: number
  // True when the CURRENT direction still has messages to page into, and the
  // cursor to continue with. Both are direction-neutral on purpose: the wire
  // fields differ (before/after), the meaning — "more that way" — does not.
  hasMore: boolean
  nextCursor: Record<string, number> | null
  // Which end of the log this tab reads from and which way it pages.
  direction: KafkaDirection
  partitionFilter: number | null
  // Read range — see KafkaSeek. Persisted on the tab so Refresh and
  // "Load older" keep reading inside the same range.
  seekOffset: string
  seekTimestamp: string
  seekToOffset: string
  seekToTimestamp: string

  // "Filter loaded" — a pure client-side predicate over the already-loaded raw
  // `messages`, run in the browser with zero network requests. It never touches
  // `nextCursor`/`hasMore`; the visible rows are derived from `messages`
  // + this predicate (see filterLoadedMessages), so clearing it restores the
  // page and cursor instantly because they were never mutated.
  filterConditions: KafkaMatchCondition[]
  filterMode: KafkaMatchMode
  filterActive: boolean

  // "Search topic" — the budgeted BACKEND scan (match_field/match_value ->
  // messages.go). Each step scans one window under the reader's scan budget and
  // returns whatever it matched plus a cursor to continue deeper. `messages`
  // holds the accumulated matches while a search session is active.
  searchConditions: KafkaMatchCondition[]
  searchMode: KafkaMatchMode
  // Автоцикл «Search all»: гоняет шаги скана до начала лога.
  deepScanning: boolean
  deepScanCanceled: boolean
  searchActive: boolean
  scanning: boolean
  scanned: number
  // Record time the scan has walked to, RFC3339, '' before the first step.
  // Always the frontier of the LAST step, never a maximum: the scan moves in
  // one direction, so the newest answer is the one that describes where it is.
  scanReached: string
  // A scan STEP hit its backend budget before finishing its window (meta
  // partial_scan). Deliberately SEPARATE from the browse-coverage `partial`
  // field below so the two "partial" concepts never smear into one ambiguous
  // flag — one drives the "Scan more"/scanned UI, the other the amber coverage
  // banner.
  scanPartial: boolean
  // The accumulated matches reached MAX_SCAN_MATCHES and the search stopped
  // holding more. Distinct from scanPartial (the backend ran out of budget for
  // one window) and from hasMore (the log still has messages): this one says
  // the CLIENT stopped, and it is the reason "Scan more"/"Search all" go away.
  scanLimitReached: boolean

  // Coverage/partial-result state for the normal (non-search) browse path —
  // see MessagesResponse.meta. The search/scan path never writes these; it has
  // its own scanned/scanPartial state above.
  partial: boolean
  partialReason: string | null
  partitionsTotal: number
  partitionsCompleted: number
  // Scoped partitions that actually had something to read. With an offset seek
  // across many partitions this is what tells the user whether that one number
  // meant anything on this topic — see KafkaSeekControl.
  partitionsWindowed: number
  messagesReturned: number
  /** A message to open and scroll to once it is on screen. */
  reveal: { partition: number; offset: number } | null
}

// What the searched field must satisfy. 'eq' is the original value search;
// 'exists'/'missing' answer "does this field occur at all", which is the only
// way to look for a field whose values are not known yet.
// The negative forms are the strict negation of their positive twin, so a
// message MISSING the field satisfies them — "event_type is not batch" holds for
// a record with no event_type at all. Mirrors matchOp in messages.go.
export type KafkaMatchOp = 'eq' | 'not_eq' | 'contains' | 'not_contains' | 'exists' | 'missing'

// Which part of the record a condition reads. The payload is the default; a key
// or header holds the correlation id, tenant or event type, and is readable even
// when the payload is binary.
export type KafkaMatchTarget = 'value' | 'key' | 'header'

// One condition of a content search: where to look, what to satisfy, and the
// value to compare when the op is 'eq' or 'contains'. `field` is a JSON path in
// the payload or a header name; a key condition has none.
export interface KafkaMatchCondition {
  field: string
  value: string
  op: KafkaMatchOp
  // How this condition joins the previous one. Absent on the first, and on
  // conditions saved before joiners existed — both fall back to the flat mode.
  join?: 'and' | 'or'
  // Absent means the payload, which is what the backend assumes for a request
  // that carries no match_target — so an old condition keeps its meaning and
  // produces the same request it always did.
  target?: KafkaMatchTarget
}

export function conditionTarget(condition: KafkaMatchCondition): KafkaMatchTarget {
  return condition.target ?? 'value'
}

// How a set of conditions combines. 'and' narrows (every condition must hold),
// 'or' widens (any one does).
export type KafkaMatchMode = 'and' | 'or'

export interface KafkaSearch {
  conditions: KafkaMatchCondition[]
  mode: KafkaMatchMode
}

// A condition with no field is incomplete, not a wildcard: an empty row in the
// filter dialog must never widen a search. The key is the exception — it is a
// single value with no name to give, so a key condition is complete as it is.
export function activeConditions(conditions: KafkaMatchCondition[]): KafkaMatchCondition[] {
  return conditions.filter((condition) => conditionTarget(condition) === 'key' || condition.field.trim() !== '')
}

// Which end of the log a browse starts from. 'newest' anchors at the end and
// pages towards older records; 'oldest' anchors at the log start and pages
// towards newer ones.
export type KafkaDirection = 'newest' | 'oldest'

// readMore/readCursor pull the field matching the direction that was requested.
// The two cursors mean opposite things, so they are never interchangeable.
function readMore(meta: MessagesResponse['meta'], direction: KafkaDirection): boolean {
  return Boolean(direction === 'oldest' ? meta?.has_newer : meta?.has_older)
}

function readCursor(
  meta: MessagesResponse['meta'],
  direction: KafkaDirection
): Record<string, number> | null {
  return (direction === 'oldest' ? meta?.next_after_offsets : meta?.next_before_offsets) ?? null
}

// The part of the log a tab reads, the reader's equivalent of Kafka UI's "Seek
// Type". From is an inclusive floor and To an inclusive ceiling; each is an
// offset or a time and each is optional. The tab's direction only decides
// which end of the range paging starts from. A range is orthogonal to the field
// search: it narrows WHICH PART of the log is read, the search narrows WHICH of
// those messages are shown, and the two combine.
export interface KafkaSeek {
  // Raw user input, '' when unset. Applies to every scoped partition; offsets
  // are per-partition, so the backend reports how many partitions it hit.
  offset: string
  // RFC3339, '' when unset. Resolves independently inside each partition, so it
  // works at any partition scope.
  timestamp: string
  // The upper bound, in the same two forms. Optional so a From-only value
  // written before To existed keeps its meaning.
  toOffset?: string
  toTimestamp?: string
}

export function seekIsSet(seek: KafkaSeek | null | undefined): seek is KafkaSeek {
  return Boolean(
    seek &&
      [seek.offset, seek.timestamp, seek.toOffset ?? '', seek.toTimestamp ?? ''].some((part) => part.trim() !== '')
  )
}

// Tolerates a tab that predates these fields: ensureState only fills defaults
// for a tab it has never seen, so a partially-populated existing tab (which is
// how the store tests inject state) would otherwise read undefined here.
function directionOf(tab: { direction?: KafkaDirection }): KafkaDirection {
  return tab.direction ?? 'newest'
}

function seekOf(tab: {
  seekOffset?: string
  seekTimestamp?: string
  seekToOffset?: string
  seekToTimestamp?: string
}): KafkaSeek | null {
  const seek = {
    offset: tab.seekOffset ?? '',
    timestamp: tab.seekTimestamp ?? '',
    toOffset: tab.seekToOffset ?? '',
    toTimestamp: tab.seekToTimestamp ?? '',
  }
  return seekIsSet(seek) ? seek : null
}

interface KafkaStore {
  tabs: Record<string, KafkaTopicTabState>
  /**
   * Chosen JSON columns, keyed by connection and topic rather than by tab: the
   * fields worth seeing belong to the shape of the topic's messages, so they
   * should still be there when the tab is closed and the topic reopened.
   */
  columnsByTopic: Record<string, string[]>
  addColumn: (connId: string, topic: string, path: string) => void
  removeColumn: (connId: string, topic: string, path: string) => void
  fetchTopicChildren: (connId: string, topic: string, tabId: string) => Promise<void>
  // Mount-time initial load. Guards an active search from being browse-clobbered
  // when KafkaTopicView remounts (see implementation). Prefer this over
  // fetchMessages for the view's mount effect; use fetchMessages for explicit
  // browse refresh/produce paths.
  loadInitialMessages: (connId: string, topic: string, tabId: string) => Promise<void>
  fetchMessages: (connId: string, topic: string, tabId: string) => Promise<void>
  // Explicit user "Refresh" of the current view (header + toolbar buttons, the
  // produce-then-refresh path). Search-aware: if a "Search topic" session is
  // active for this tab, re-run that search from the top (a fresh first step
  // with the tab's existing search conditions) instead of browse-
  // overwriting the accumulated scan matches/cursor; otherwise reload the
  // newest browse page via fetchMessages. Restores the pre-Task-7 intent
  // (Refresh keeps you looking at the same kind of thing) on top of the new
  // browse/search separation.
  refreshMessages: (connId: string, topic: string, tabId: string) => Promise<void>
  fetchOlderMessages: (connId: string, topic: string, tabId: string) => Promise<void>
  setPartitionFilter: (connId: string, topic: string, tabId: string, partition: number | null) => Promise<void>
  // Move the browse anchor (see KafkaSeek). Reloads from the new starting point;
  // an active "Search topic" session is re-run from there rather than dropped,
  // because a seek narrows the range a search covers rather than replacing it.
  setSeek: (connId: string, topic: string, tabId: string, seek: KafkaSeek) => Promise<void>
  // Flip which end of the log the tab reads from. The accumulated page and its
  // cursor belong to the old direction and are dropped — the two cursors are not
  // interchangeable.
  setDirection: (connId: string, topic: string, tabId: string, direction: KafkaDirection) => Promise<void>
  // Filter loaded (client-side, no network).
  setLoadedFilter: (tabId: string, conditions: KafkaMatchCondition[], mode?: KafkaMatchMode) => void
  clearLoadedFilter: (tabId: string) => void
  // Search topic (budgeted backend scan).
  searchTopic: (
    connId: string,
    topic: string,
    tabId: string,
    conditions: KafkaMatchCondition[],
    mode?: KafkaMatchMode
  ) => Promise<void>
  // The search a link opens: the whole topic, whatever the tab was narrowed to.
  searchWholeTopic: (connId: string, topic: string, tabId: string, conditions: KafkaMatchCondition[]) => Promise<void>
  // Brings one message back on screen. A tab that still holds it keeps its
  // pages, search and filter; otherwise the tab is narrowed to that message.
  revealMessage: (
    connId: string,
    topic: string,
    tabId: string,
    message: { partition: number; offset: number }
  ) => Promise<void>
  clearReveal: (tabId: string) => void
  scanMore: (connId: string, topic: string, tabId: string) => Promise<void>
  scanAll: (connId: string, topic: string, tabId: string) => Promise<void>
  cancelScanAll: (tabId: string) => void
  cancelScan: (tabId: string) => void
  clearSearch: (connId: string, topic: string, tabId: string) => Promise<void>
  produce: (connId: string, request: KafkaProduceRequest) => Promise<KafkaProduceResult>
  resetGroupOffsets: (connId: string, request: KafkaOffsetResetRequest) => Promise<KafkaOffsetResetResult>
}

function defaultTabState(): KafkaTopicTabState {
  return {
    children: [],
    childrenLoading: false,
    childrenError: null,
    messages: [],
    messagesLoading: false,
    loadingOlder: false,
    messagesError: null,
    total: 0,
    hasMore: false,
    nextCursor: null,
    direction: 'newest',
    partitionFilter: null,
    seekOffset: '',
    seekTimestamp: '',
    seekToOffset: '',
    seekToTimestamp: '',
    filterConditions: [],
    filterMode: 'and',
    filterActive: false,
    searchConditions: [],
    searchMode: 'and',
    deepScanning: false,
    deepScanCanceled: false,
    searchActive: false,
    scanning: false,
    scanned: 0,
    scanReached: '',
    scanPartial: false,
    scanLimitReached: false,
    partial: false,
    partialReason: null,
    partitionsTotal: 0,
    partitionsCompleted: 0,
    partitionsWindowed: 0,
    messagesReturned: 0,
    reveal: null,
  }
}

function holdsReveal({ reveal, messages }: KafkaTopicTabState): boolean {
  return messages.some((row) => row.partition === reveal?.partition && row.offset === reveal.offset)
}

function ensureState(tabs: Record<string, KafkaTopicTabState>, tabId: string): KafkaTopicTabState {
  return tabs[tabId] ?? defaultTabState()
}

// filterLoadedMessages applies a client-side predicate over already-loaded rows.
// It is the "Filter loaded" operation's whole logic: an empty path matches
// everything (no filtering), otherwise a row survives when its JSON value has a
// leaf at the canonical path equal to `value`, using the STRICT root-anchored
// matcher shared with the Go backend's fixture set (see jsonPaths.matchField).
// Non-JSON rows never match a non-empty path and are filtered out. Pure and
// side-effect free, so the caller derives the visible set without ever mutating
// the raw `messages`/cursor state.
function conditionMatches(row: KafkaMessageRow, condition: KafkaMatchCondition): boolean {
  const path = condition.field.trim()

  // Key and header conditions read strings the broker delivers beside the
  // payload, so they hold for a record whose body never parses as JSON. Mirrors
  // messageMatchesFilter in messages.go, down to a keyless record counting as
  // absent rather than empty.
  const target = conditionTarget(condition)
  if (target === 'key') {
    return stringMatches(row.key, Boolean(row.key), condition.value, condition.op)
  }
  if (target === 'header') {
    if (path === '') return true
    const present = row.headers !== undefined && path in row.headers
    return stringMatches(row.headers?.[path] ?? '', present, condition.value, condition.op)
  }

  // A payload that is not JSON satisfies NO value predicate, negatives
  // included. It technically lacks the field, but so does every unrelated
  // binary or text record, and "event_type not equals batch" returning all of
  // them would bury what the search is about. messages.go states the same rule
  // above messageMatchesField; until this guard existed the negatives negated a
  // helper that returns false for unparseable payloads and quietly included
  // them here while the server excluded them.
  if (!isJsonFormat(row.format)) {
    return false
  }

  if (condition.op === 'exists' || condition.op === 'missing') {
    return fieldPresence(row.value, path, condition.op === 'exists')
  }
  if (condition.op === 'contains') {
    return matchFieldContains(row.value, path, condition.value)
  }
  if (condition.op === 'not_contains') {
    return !matchFieldContains(row.value, path, condition.value)
  }
  if (condition.op === 'not_eq') {
    return !matchField(row.value, path, condition.value)
  }
  return matchField(row.value, path, condition.value)
}

function stringMatches(value: string, present: boolean, want: string, op: KafkaMatchOp): boolean {
  switch (op) {
    case 'exists':
      return present
    case 'missing':
      return !present
    case 'contains':
      return present && value.includes(want)
    case 'not_contains':
      return !(present && value.includes(want))
    case 'not_eq':
      return !(present && value === want)
    default:
      return present && value === want
  }
}

// filterLoadedMessages narrows the rows already on screen — no network. It
// mirrors the backend scan predicate (messages.go) so that "Filter loaded" and
// "Search topic" never disagree about what matches.
/**
 * Answers the condition list with OR binding tighter than AND, mirroring
 * messageMatchesQuery in internal/connector/kafka/messages.go.
 *
 * The list is cut into AND-groups at every "and" joiner; a group holds if any
 * of its members does; the message must satisfy every group — an AND of OR
 * groups, which is product-of-sums. So
 *
 *   event_type ≠ batch · and name = a · or name = b
 *
 * reads as "not a batch, and one of those two names".
 *
 * The two implementations must agree: this one answers "Filter loaded" in the
 * browser and the Go one answers "Search topic" on the server, and the same
 * conditions producing different rows depending on which button was pressed
 * would be worse than either being wrong on its own.
 */
export function filterLoadedMessages(
  messages: KafkaMessageRow[],
  conditions: KafkaMatchCondition[],
  mode: KafkaMatchMode = 'and'
): KafkaMessageRow[] {
  const active = activeConditions(conditions)
  if (active.length === 0) return messages
  return messages.filter((row) => matchesConditions(row, active, mode))
}

// A condition's joiner, falling back to the flat mode for rows that predate
// per-row joiners.
export function conditionJoin(condition: KafkaMatchCondition, mode: KafkaMatchMode): 'and' | 'or' {
  return condition.join ?? mode
}

function matchesConditions(
  row: KafkaMessageRow,
  active: KafkaMatchCondition[],
  mode: KafkaMatchMode
): boolean {
  let groupMatched = false
  for (let index = 0; index < active.length; index += 1) {
    const joinsWithOr = index > 0 && conditionJoin(active[index], mode) === 'or'
    if (joinsWithOr) {
      // Short-circuit: a satisfied OR group needs no further predicates, and
      // each payload predicate parses the message again. The loop still walks
      // to the next "and" to find where the group ends.
      if (groupMatched) continue
      groupMatched = conditionMatches(row, active[index])
      continue
    }
    // A new group starts here, so the one just finished has to have held.
    if (index > 0 && !groupMatched) return false
    groupMatched = conditionMatches(row, active[index])
  }
  return groupMatched
}

interface MessagesResponse {
  columns: ColumnMeta[]
  rows: KafkaMessageRow[]
  total: number
  has_more: boolean
  meta?: {
    // Each direction reports its own pair; only the one matching the request's
    // order is ever populated.
    has_older?: boolean
    next_before_offsets?: Record<string, number>
    has_newer?: boolean
    next_after_offsets?: Record<string, number>
    // partitions_total/partitions_completed count only the SCOPED partitions
    // for the current filter (1 when a single partition is selected).
    // partitions_completed can be < partitions_total even when partial is
    // false — fully-drained/empty partitions below the cursor simply aren't
    // counted as "responded". Never derive UI state by comparing these two
    // yourself; drive it off `partial` instead.
    partitions_total?: number
    partitions_completed?: number
    partitions_windowed?: number
    candidates_read?: number
    elapsed_ms?: number
    // Normal browse path only (no match_field/match_value filters active).
    partial?: boolean
    partial_reason?: string
    messages_returned?: number
    // Set when the backend detected the topic was deleted and recreated under the
    // same name mid-session and recovered by purging its stale topic id. The rows
    // belong to a NEW incarnation whose offsets restart, so an in-progress page
    // must be replaced rather than appended to.
    cursor_reset?: boolean
    // Content-search (scanning) path only — see match_field/match_value in
    // requestMessages. Unrelated to partial/messages_returned above.
    // `scanned` counts candidates inspected in the step; `matched` counts hits
    // (== rows.length); `partial_scan` marks a step that hit its budget before
    // finishing its window.
    scanning?: boolean
    scanned?: number
    matched?: number
    scan_reached?: string
    partial_scan?: boolean
  }
}

const kafkaChildrenRequests = new Map<string, Promise<void>>()
const kafkaMessageRequests = new Map<string, Promise<void>>()
// In-flight "Search topic" scan step per tab. Kept out of the reactive store so
// Cancel can abort the underlying HTTP request directly (see cancelScan).
const kafkaScanControllers = new Map<string, AbortController>()

// Ceiling on the matches one search session accumulates. "Search all" walks the
// whole log by design (there is deliberately no step limit — see scanAll), so
// without a ceiling on the RESULTS a broad predicate on a big topic grows the
// message array and the rendered table without bound.
//
// 5000 is chosen to be larger than any result set someone reads row by row,
// while still rendering as a plain table: the row list is not virtualized, so
// this doubles as the bound on DOM size. Raising it materially would mean
// virtualizing KafkaMessageBrowser's table first.
export const MAX_SCAN_MATCHES = 5000

export function topicColumnsKey(connId: string, topic: string): string {
  return `${connId}::${topic}`
}

function kafkaTopicKey(connId: string, topic: string, tabId: string): string {
  return `${tabId}::${connId}::${topic}`
}

function kafkaMessageKey(
  connId: string,
  topic: string,
  tabId: string,
  partition: number | null,
  beforeOffsets: Record<string, number> | null
): string {
  return `${kafkaTopicKey(connId, topic, tabId)}::${partition ?? 'all'}::${JSON.stringify(beforeOffsets ?? {})}`
}

// buildMessageFilters is what the toolbar means as request filters: partition,
// direction, seek and the applied conditions. The browse adds its pagination
// cursor on top; the field export sends it as is, so both read the same range.
export function buildMessageFilters(
  partition: number | null,
  seek: KafkaSeek | null,
  direction: KafkaDirection,
  search: KafkaSearch | null
): FilterExpr[] {
  const filters: FilterExpr[] = []
  if (partition !== null) {
    filters.push({ column: 'partition', op: 'eq', value: String(partition) })
  }
  if (direction === 'oldest') {
    filters.push({ column: 'order', op: 'eq', value: 'oldest' })
  }
  // Sent alongside the pagination cursor rather than instead of it: the range
  // fixes which part of the log is read, the cursor tracks how far paging has
  // walked inside it.
  if (seekIsSet(seek)) {
    const bounds: [string, string | undefined][] = [
      ['from_offset', seek.offset],
      ['from_timestamp', seek.timestamp],
      ['to_offset', seek.toOffset],
      ['to_timestamp', seek.toTimestamp],
    ]
    for (const [column, value] of bounds) {
      if (value && value.trim() !== '') {
        filters.push({ column, op: 'eq', value: value.trim() })
      }
    }
  }
  if (search) {
    // The first condition goes on the unsuffixed keys and the rest are
    // numbered; parseMatchQuery in messages.go reads both.
    activeConditions(search.conditions).forEach((condition, index) => {
      const suffix = index === 0 ? '' : `.${index}`
      // A key condition has no field. Text left in the box from an earlier
      // target would ride along and mean nothing.
      if (conditionTarget(condition) !== 'key') {
        filters.push({ column: `match_field${suffix}`, op: 'eq', value: condition.field })
      }
      filters.push({ column: `match_value${suffix}`, op: 'eq', value: condition.value })
      filters.push({ column: `match_op${suffix}`, op: 'eq', value: condition.op })
      // Only sent when it says something: a payload condition is the default,
      // and leaving it out keeps the request identical to what it was before.
      if (condition.target !== undefined && condition.target !== 'value') {
        filters.push({ column: `match_target${suffix}`, op: 'eq', value: condition.target })
      }
      // The first condition joins nothing, so its joiner would only be noise.
      if (index > 0) {
        filters.push({ column: `match_join${suffix}`, op: 'eq', value: conditionJoin(condition, search.mode) })
      }
    })
    filters.push({ column: 'match_mode', op: 'eq', value: search.mode })
  }

  return filters
}

// kafkaFieldExportUrl is the CSV download of the chosen fields over the range
// the filters describe (see ExportFields in the backend). exportId names the
// export in GET /api/exports, which is where its progress shows up.
export function kafkaFieldExportUrl(
  connId: string,
  topic: string,
  fields: string[],
  filters: FilterExpr[],
  exportId?: string
): string {
  return fieldsCsvUrl('fields.csv', connId, topic, fields, filters, exportId)
}

// The header and first rows of the same file, for the export dialog's preview.
export function kafkaFieldPreviewUrl(connId: string, topic: string, fields: string[], filters: FilterExpr[]): string {
  return fieldsCsvUrl('fields-preview.csv', connId, topic, fields, filters)
}

function fieldsCsvUrl(
  file: string,
  connId: string,
  topic: string,
  fields: string[],
  filters: FilterExpr[],
  exportId?: string
): string {
  const params = new URLSearchParams({ fields: JSON.stringify(fields) })
  if (exportId) {
    params.set('export_id', exportId)
  }
  if (filters.length > 0) {
    params.set('filters', JSON.stringify(filters))
  }
  return `/api/connections/${connId}/objects/${encodeURIComponent(topic)}/${file}?${params.toString()}`
}

export async function requestMessages(
  connId: string,
  topic: string,
  partition: number | null,
  cursorOffsets: Record<string, number> | null,
  search: KafkaSearch | null,
  seek: KafkaSeek | null,
  direction: KafkaDirection,
  signal?: AbortSignal
): Promise<MessagesResponse> {
  const filters = buildMessageFilters(partition, seek, direction, search)
  if (cursorOffsets && Object.keys(cursorOffsets).length > 0) {
    // The cursor column has to match the order above: the backend reads only the
    // field belonging to the direction it was asked for.
    filters.push({
      column: direction === 'oldest' ? 'after_offsets' : 'before_offsets',
      op: 'eq',
      value: JSON.stringify(cursorOffsets),
    })
  }

  const params = new URLSearchParams({ limit: '100' })
  if (filters.length > 0) {
    params.set('filters', JSON.stringify(filters))
  }

  const res = await fetchWithTimeout(
    `/api/connections/${connId}/objects/${encodeURIComponent(topic)}/data?${params.toString()}`,
    undefined,
    search ? 22000 : 18000,
    signal
  )
  await throwOnApiError(res)
  return (await res.json()) as MessagesResponse
}

export const useKafkaStore = create<KafkaStore>((set, get) => {
  // runScanStep drives one "Search topic" backend scan window. `reset` starts a
  // fresh search (clears the accumulated matches/cursor); otherwise it's a "Scan
  // more" continuation from the current cursor. Either way it merges the step's
  // matches even when the step reports partial_scan, so a budget-limited step
  // never discards what it already found.
  const runScanStep = async (connId: string, topic: string, tabId: string, reset: boolean): Promise<void> => {
    const current = ensureState(get().tabs, tabId)
    if (current.scanning) return
    if (!reset && (!current.hasMore || !current.nextCursor)) return

    const search: KafkaSearch = { conditions: current.searchConditions, mode: current.searchMode }
    const cursorOffsets = reset ? null : current.nextCursor

    // Supersede any lingering controller and register this step's own so Cancel
    // aborts exactly this in-flight request.
    kafkaScanControllers.get(tabId)?.abort()
    const controller = new AbortController()
    kafkaScanControllers.set(tabId, controller)

    set((state) => {
      const tab = ensureState(state.tabs, tabId)
      return {
        tabs: {
          ...state.tabs,
          [tabId]: {
            ...tab,
            scanning: true,
            messagesError: null,
            ...(reset
              ? {
                  messages: [],
                  scanned: 0,
                  scanReached: '',
                  scanPartial: false,
                  scanLimitReached: false,
                  nextCursor: null,
                  hasMore: false,
                }
              : {}),
          },
        },
      }
    })

    // A step owns the tab's scan state only while its controller is the one
    // registered for the tab. Cancel flips `scanning` off immediately, so the
    // user can start a new search before this step's promise has settled; once
    // that happens every write below belongs to the newer step, not this one.
    // The `finally` already reasons this way — these two do the same, so a
    // superseded step can neither clear the new step's spinner, report its
    // error, nor append its own rows to the new step's freshly reset list.
    const isCurrentStep = () => kafkaScanControllers.get(tabId) === controller

    try {
      const data = await requestMessages(connId, topic, current.partitionFilter, cursorOffsets, search, seekOf(current), directionOf(current), controller.signal)
      if (!isCurrentStep()) {
        return
      }
      set((state) => {
        const tab = ensureState(state.tabs, tabId)
        const base = reset ? [] : tab.messages
        const seen = new Set(base.map((row) => `${row.partition}:${row.offset}`))
        const matches = (data.rows ?? []).filter((row) => !seen.has(`${row.partition}:${row.offset}`))
        const merged = [...base, ...matches]
        // Every match is held in memory AND rendered as its own table row, so an
        // unbounded accumulation is what actually kills the tab: a broad
        // predicate ("has field" on a field most messages carry) over a large
        // topic grows both without limit until the browser gives up. Truncating
        // keeps the page responsive and, unlike a silent stop, the UI says so.
        const capped = merged.length > MAX_SCAN_MATCHES ? merged.slice(0, MAX_SCAN_MATCHES) : merged
        const more = readMore(data.meta, directionOf(current))
        return {
          tabs: {
            ...state.tabs,
            [tabId]: {
              ...tab,
              messages: capped,
              scanned: (reset ? 0 : tab.scanned) + (data.meta?.scanned ?? 0),
              scanReached: (data.meta?.scan_reached as string | undefined) ?? (reset ? '' : tab.scanReached),
              scanPartial: Boolean(data.meta?.partial_scan),
              // "The cap stopped us", which is not the same as "we happen to
              // hold exactly the cap". Landing on MAX_SCAN_MATCHES with the log
              // exhausted is a COMPLETE result: saying otherwise labels it
              // truncated and, worse, suppresses the "reached end/beginning"
              // the reader needs to trust it. The flag is also the deep scan's
              // stop condition, so a full page with more still to come has to
              // keep setting it.
              scanLimitReached: capped.length >= MAX_SCAN_MATCHES && (merged.length > MAX_SCAN_MATCHES || more),
              hasMore: more,
              nextCursor: readCursor(data.meta, directionOf(current)),
              scanning: false,
            },
          },
        }
      })
    } catch (error) {
      if (!isCurrentStep()) {
        return
      }
      if (error instanceof RequestAbortedError) {
        // Deliberate Cancel: keep the matches accumulated so far, just stop.
        set((state) => ({
          tabs: { ...state.tabs, [tabId]: { ...ensureState(state.tabs, tabId), scanning: false } },
        }))
        return
      }
      set((state) => ({
        tabs: {
          ...state.tabs,
          [tabId]: {
            ...ensureState(state.tabs, tabId),
            scanning: false,
            messagesError: (error as Error).message,
          },
        },
      }))
    } finally {
      if (kafkaScanControllers.get(tabId) === controller) {
        kafkaScanControllers.delete(tabId)
      }
    }
  }

  return {
    tabs: {},
  columnsByTopic: {},

  addColumn: (connId, topic, path) => {
    const trimmed = path.trim()
    if (trimmed === '') return
    set((state) => {
      const key = topicColumnsKey(connId, topic)
      const current = state.columnsByTopic[key] ?? []
      // Adding the same field twice would render two identical columns and no
      // way to tell which × removes which.
      if (current.includes(trimmed)) return state
      return { columnsByTopic: { ...state.columnsByTopic, [key]: [...current, trimmed] } }
    })
  },

  removeColumn: (connId, topic, path) => {
    set((state) => {
      const key = topicColumnsKey(connId, topic)
      const current = state.columnsByTopic[key] ?? []
      return { columnsByTopic: { ...state.columnsByTopic, [key]: current.filter((item) => item !== path) } }
    })
  },


    fetchTopicChildren: async (connId, topic, tabId) => {
      const requestKey = kafkaTopicKey(connId, topic, tabId)
      const pending = kafkaChildrenRequests.get(requestKey)
      if (pending) {
        return pending
      }

      const request = (async () => {
        set((state) => ({
          tabs: {
            ...state.tabs,
            [tabId]: { ...ensureState(state.tabs, tabId), childrenLoading: true, childrenError: null },
          },
        }))
        try {
          const res = await fetchWithTimeout(`/api/connections/${connId}/objects?path=${encodeURIComponent(topic)}`)
          await throwOnApiError(res)
          const children = (await res.json()) as ObjectItem[]
          set((state) => ({
            tabs: {
              ...state.tabs,
              [tabId]: { ...ensureState(state.tabs, tabId), children, childrenLoading: false },
            },
          }))
        } catch (error) {
          set((state) => ({
            tabs: {
              ...state.tabs,
              [tabId]: {
                ...ensureState(state.tabs, tabId),
                childrenLoading: false,
                childrenError: (error as Error).message,
              },
            },
          }))
        } finally {
          kafkaChildrenRequests.delete(requestKey)
        }
      })()

      kafkaChildrenRequests.set(requestKey, request)
      return request
    },

    // loadInitialMessages is the mount-time "initial load" trigger for a topic
    // tab (KafkaTopicView's mount effect). It is deliberately SEPARATE from
    // fetchMessages because Zustand tab state outlives the component: DataViewPage
    // renders KafkaTopicView only for the active tab, so it REMOUNTS on every tab
    // switch. If the mount always browse-fetched, a tab already holding an active
    // "Search topic" session (searchActive) would have its accumulated scan
    // matches/cursor silently overwritten by a fresh browse page while the search
    // header/scanned/next_before_offsets kept describing the old scan — the
    // regression this guards against.
    //
    // Guard: if a search session is already active for this tab, leave it fully
    // untouched and fetch nothing; otherwise load the newest browse page exactly
    // as fetchMessages does. A brand-new tab has searchActive=false (ensureState
    // synthesizes a default only for reading; it is never persisted), so its
    // first-page priority load (Task 4) is unaffected. The link-jump flow is
    // covered too: useOpenLinkTarget/useOpenLinkSource call searchWholeTopic, which
    // sets searchActive synchronously before React commits the mount and runs
    // this effect, so the mount sees the active search and skips the browse.
    loadInitialMessages: async (connId, topic, tabId) => {
      const current = ensureState(get().tabs, tabId)
      // Coming back to a message: a reload would drop the page it is on.
      if (current.searchActive || holdsReveal(current)) return
      await get().fetchMessages(connId, topic, tabId)
    },

    // fetchMessages loads the newest browse page. It is browse-only: content
    // search runs through searchTopic/scanMore, never here, so a "Search topic"
    // session and a plain page load can never contend for the same state.
    fetchMessages: async (connId, topic, tabId) => {
      const current = ensureState(get().tabs, tabId)
      const requestKey = kafkaMessageKey(connId, topic, tabId, current.partitionFilter, null)
      const pending = kafkaMessageRequests.get(requestKey)
      if (pending) {
        return pending
      }

      const request = (async () => {
        set((state) => ({
          tabs: {
            ...state.tabs,
            [tabId]: { ...ensureState(state.tabs, tabId), messagesLoading: true, messagesError: null },
          },
        }))
        try {
          const data = await requestMessages(connId, topic, current.partitionFilter, null, null, seekOf(current), directionOf(current))
          set((state) => ({
            tabs: {
              ...state.tabs,
              [tabId]: {
                ...ensureState(state.tabs, tabId),
                messages: data.rows ?? [],
                total: data.total,
                hasMore: readMore(data.meta, directionOf(current)),
                nextCursor: readCursor(data.meta, directionOf(current)),
                partial: Boolean(data.meta?.partial),
                partialReason: data.meta?.partial_reason ?? null,
                partitionsTotal: data.meta?.partitions_total ?? 0,
                partitionsCompleted: data.meta?.partitions_completed ?? 0,
                partitionsWindowed: data.meta?.partitions_windowed ?? 0,
                messagesReturned: data.meta?.messages_returned ?? 0,
                messagesLoading: false,
              },
            },
          }))
        } catch (error) {
          set((state) => ({
            tabs: {
              ...state.tabs,
              [tabId]: {
                ...ensureState(state.tabs, tabId),
                messagesLoading: false,
                messagesError: (error as Error).message,
              },
            },
          }))
        } finally {
          kafkaMessageRequests.delete(requestKey)
        }
      })()

      kafkaMessageRequests.set(requestKey, request)
      return request
    },

    // refreshMessages is the explicit user "Refresh" of the current view. Before
    // Task 7, the single fetchMessages was search-aware and a Refresh during an
    // active search correctly RE-RAN the search; Task 7's split made fetchMessages
    // strictly browse-only, so a bare fetchMessages here would silently replace an
    // active search's matches/cursor with unrelated browse rows while leaving
    // searchActive/scanned/"Scanned N · M matches" stale (the same corruption
    // class the mount-path guard fixes, reached via an explicit click). Route the
    // decision through searchActive: re-run the search from the top when one is
    // active, otherwise browse-refresh. This restores the old intent using the new
    // clean searchTopic/fetchMessages separation — no reintroduced muddled fetch.
    refreshMessages: async (connId, topic, tabId) => {
      const current = ensureState(get().tabs, tabId)
      if (current.searchActive) {
        await get().searchTopic(connId, topic, tabId, current.searchConditions, current.searchMode)
        return
      }
      await get().fetchMessages(connId, topic, tabId)
    },

    // fetchOlderMessages loads the next older browse page and appends it. A
    // client-side "Filter loaded" predicate simply re-derives over the enlarged
    // raw set, so loading older while filtering surfaces more matches.
    fetchOlderMessages: async (connId, topic, tabId) => {
      const current = ensureState(get().tabs, tabId)
      if (!current.nextCursor || current.loadingOlder) {
        return
      }
      const requestKey = kafkaMessageKey(connId, topic, tabId, current.partitionFilter, current.nextCursor)
      const pending = kafkaMessageRequests.get(requestKey)
      if (pending) {
        return pending
      }

      const request = (async () => {
        set((state) => ({
          tabs: {
            ...state.tabs,
            [tabId]: { ...ensureState(state.tabs, tabId), loadingOlder: true, messagesError: null },
          },
        }))
        try {
          const data = await requestMessages(connId, topic, current.partitionFilter, current.nextCursor, null, seekOf(current), directionOf(current))
          set((state) => {
            const tab = ensureState(state.tabs, tabId)
            // On cursor_reset the rows on screen came from a topic incarnation that
            // no longer exists; their (partition, offset) identities collide with the
            // new topic's but denote different records, so dedup-and-append would
            // interleave two unrelated topics. Replace instead.
            const recreated = Boolean(data.meta?.cursor_reset)
            const seen = new Set(recreated ? [] : tab.messages.map((row) => `${row.partition}:${row.offset}`))
            const older = (data.rows ?? []).filter((row) => !seen.has(`${row.partition}:${row.offset}`))
            return {
              tabs: {
                ...state.tabs,
                [tabId]: {
                  ...tab,
                  messages: recreated ? older : [...tab.messages, ...older],
                  hasMore: readMore(data.meta, directionOf(current)),
                  nextCursor: readCursor(data.meta, directionOf(current)),
                  partial: Boolean(data.meta?.partial),
                  partialReason: data.meta?.partial_reason ?? null,
                  partitionsTotal: data.meta?.partitions_total ?? 0,
                  partitionsCompleted: data.meta?.partitions_completed ?? 0,
                  partitionsWindowed: data.meta?.partitions_windowed ?? 0,
                  messagesReturned: data.meta?.messages_returned ?? 0,
                  loadingOlder: false,
                },
              },
            }
          })
        } catch (error) {
          set((state) => ({
            tabs: {
              ...state.tabs,
              [tabId]: {
                ...ensureState(state.tabs, tabId),
                loadingOlder: false,
                messagesError: (error as Error).message,
              },
            },
          }))
        } finally {
          kafkaMessageRequests.delete(requestKey)
        }
      })()

      kafkaMessageRequests.set(requestKey, request)
      return request
    },

    setPartitionFilter: async (connId, topic, tabId, partition) => {
      // Changing partition scope is a fresh browse of that scope: abort any scan
      // and drop both the search session and the client-side filter so the view
      // is unambiguous.
      kafkaScanControllers.get(tabId)?.abort()
      set((state) => ({
        tabs: {
          ...state.tabs,
          [tabId]: {
            ...ensureState(state.tabs, tabId),
            partitionFilter: partition,
            messages: [],
            nextCursor: null,
            hasMore: false,
            filterConditions: [],
            filterMode: 'and',
            filterActive: false,
            searchConditions: [],
            searchMode: 'and',
            searchActive: false,
            deepScanning: false,
            deepScanCanceled: false,
            scanning: false,
            scanned: 0,
            scanReached: '',
            scanPartial: false,
            scanLimitReached: false,
            partial: false,
            partialReason: null,
            partitionsTotal: 0,
            partitionsCompleted: 0,
            partitionsWindowed: 0,
            messagesReturned: 0,
          },
        },
      }))
      await get().fetchMessages(connId, topic, tabId)
    },

    setSeek: async (connId, topic, tabId, seek) => {
      // A seek re-anchors the whole view, so the accumulated page and its cursor
      // are no longer valid. The search session is deliberately KEPT: seeking
      // narrows where a search looks, so dropping it would undo the composition
      // the two are meant to have.
      kafkaScanControllers.get(tabId)?.abort()
      const previous = ensureState(get().tabs, tabId)
      set((state) => ({
        tabs: {
          ...state.tabs,
          [tabId]: {
            ...ensureState(state.tabs, tabId),
            seekOffset: seek.offset,
            seekTimestamp: seek.timestamp,
            seekToOffset: seek.toOffset ?? '',
            seekToTimestamp: seek.toTimestamp ?? '',
            messages: [],
            nextCursor: null,
            hasMore: false,
            scanning: false,
            scanned: 0,
            scanReached: '',
            scanPartial: false,
            scanLimitReached: false,
            partial: false,
            partialReason: null,
            partitionsTotal: 0,
            partitionsCompleted: 0,
            partitionsWindowed: 0,
            messagesReturned: 0,
          },
        },
      }))
      if (previous.searchActive && previous.searchConditions.length > 0) {
        await get().searchTopic(connId, topic, tabId, previous.searchConditions, previous.searchMode)
        return
      }
      await get().fetchMessages(connId, topic, tabId)
    },

    setDirection: async (connId, topic, tabId, direction) => {
      kafkaScanControllers.get(tabId)?.abort()
      const previous = ensureState(get().tabs, tabId)
      if (previous.direction === direction) return
      set((state) => ({
        tabs: {
          ...state.tabs,
          [tabId]: {
            ...ensureState(state.tabs, tabId),
            direction,
            messages: [],
            nextCursor: null,
            hasMore: false,
            scanning: false,
            scanned: 0,
            scanReached: '',
            scanPartial: false,
            scanLimitReached: false,
            partial: false,
            partialReason: null,
            partitionsTotal: 0,
            partitionsCompleted: 0,
            partitionsWindowed: 0,
            messagesReturned: 0,
          },
        },
      }))
      // A search survives the flip for the same reason it survives a seek: the
      // direction changes which part of the log is swept, not what is looked for.
      if (previous.searchActive && previous.searchConditions.length > 0) {
        await get().searchTopic(connId, topic, tabId, previous.searchConditions, previous.searchMode)
        return
      }
      await get().fetchMessages(connId, topic, tabId)
    },

    setLoadedFilter: (tabId, conditions, mode = 'and') => {
      const active = activeConditions(conditions)
      set((state) => ({
        tabs: {
          ...state.tabs,
          [tabId]: {
            ...ensureState(state.tabs, tabId),
            filterConditions: active,
            filterMode: mode,
            filterActive: active.length > 0,
          },
        },
      }))
    },

    clearLoadedFilter: (tabId) => {
      set((state) => ({
        tabs: {
          ...state.tabs,
          [tabId]: {
            ...ensureState(state.tabs, tabId),
            filterConditions: [],
            filterMode: 'and',
            filterActive: false,
          },
        },
      }))
    },

    searchTopic: async (connId, topic, tabId, conditions, mode = 'and') => {
      const active = activeConditions(conditions)
      if (active.length === 0) return
      set((state) => ({
        tabs: {
          ...state.tabs,
          [tabId]: {
            ...ensureState(state.tabs, tabId),
            searchConditions: active,
            searchMode: mode,
            deepScanCanceled: false,
            searchActive: true,
            // A topic scan replaces the loaded view with its matches; drop any
            // client-side filter so the two operations never stack on one set.
            filterConditions: [],
            filterMode: 'and',
            filterActive: false,
          },
        },
      }))
      await runScanStep(connId, topic, tabId, true)
    },

    searchWholeTopic: async (connId, topic, tabId, conditions) => {
      // A tab that is already open may hold a range, a partition or a running
      // scan. Kept, the first two hide the record the link points at, and the
      // third makes runScanStep return without searching at all.
      kafkaScanControllers.get(tabId)?.abort()
      set((state) => ({
        tabs: {
          ...state.tabs,
          [tabId]: {
            ...ensureState(state.tabs, tabId),
            partitionFilter: null,
            seekOffset: '',
            seekTimestamp: '',
            seekToOffset: '',
            seekToTimestamp: '',
            scanning: false,
          },
        },
      }))
      await get().searchTopic(connId, topic, tabId, conditions)
    },

    revealMessage: async (connId, topic, tabId, message) => {
      const current = ensureState(get().tabs, tabId)
      const kept = { ...current, reveal: message }
      if (holdsReveal(kept)) {
        set((state) => ({ tabs: { ...state.tabs, [tabId]: kept } }))
        return
      }
      const { children, direction } = current
      const offset = String(message.offset)
      set((state) => ({
        tabs: {
          ...state.tabs,
          [tabId]: { ...defaultTabState(), children, direction, partitionFilter: message.partition, reveal: message },
        },
      }))
      await get().setSeek(connId, topic, tabId, { offset, timestamp: '', toOffset: offset })
    },

    clearReveal: (tabId) =>
      set((state) =>
        state.tabs[tabId] ? { tabs: { ...state.tabs, [tabId]: { ...state.tabs[tabId], reveal: null } } } : state
      ),

    scanMore: async (connId, topic, tabId) => {
      await runScanStep(connId, topic, tabId, false)
    },

    // scanAll гоняет шаги скана подряд, пока не кончится лог, не случится
    // ошибка, не упрётся в потолок найденного или пользователь не нажмёт Cancel.
    // Лимита по количеству ШАГОВ по-прежнему нет сознательно: смысл кнопки в
    // том, чтобы дочитать топик до конца. А вот потолок по НАЙДЕННОМУ есть —
    // MAX_SCAN_MATCHES, иначе широкий предикат на большом топике растит и массив
    // сообщений, и таблицу без границы (см. константу).
    //
    // Каждый шаг сам домешивает свои совпадения и увеличивает `scanned`, так что
    // после отмены на экране остаётся всё найденное и честное «сколько прочитано».
    scanAll: async (connId, topic, tabId) => {
      const start = ensureState(get().tabs, tabId)
      if (start.deepScanning || !start.searchActive) return

      set((state) => ({
        tabs: {
          ...state.tabs,
          [tabId]: { ...ensureState(state.tabs, tabId), deepScanning: true, deepScanCanceled: false },
        },
      }))

      try {
        for (;;) {
          const tab = ensureState(get().tabs, tabId)
          if (tab.deepScanCanceled || !tab.hasMore || !tab.nextCursor || tab.messagesError) break
          if (tab.scanLimitReached) break

          // Курсор ДО шага: если бэкенд вернёт тот же самый, цикл не сдвинулся
          // бы и крутился вечно. Без потолка по шагам это единственная защита.
          const before = JSON.stringify(tab.nextCursor)
          await runScanStep(connId, topic, tabId, false)

          const after = ensureState(get().tabs, tabId)
          if (after.deepScanCanceled || after.messagesError) break
          if (JSON.stringify(after.nextCursor) === before) break
        }
      } finally {
        set((state) => ({
          tabs: { ...state.tabs, [tabId]: { ...ensureState(state.tabs, tabId), deepScanning: false } },
        }))
      }
    },

    // Отмена автоцикла: поднимает флаг (следующий виток не начнётся) и обрывает
    // запрос, который уже в полёте, чтобы ожидание кончилось сразу, а не по
    // завершении текущего шага.
    cancelScanAll: (tabId) => {
      kafkaScanControllers.get(tabId)?.abort()
      set((state) => ({
        tabs: {
          ...state.tabs,
          [tabId]: { ...ensureState(state.tabs, tabId), deepScanCanceled: true, scanning: false },
        },
      }))
    },

    cancelScan: (tabId) => {
      // Abort the in-flight HTTP request (not just stop the next step). The
      // aborted request's handler flips `scanning` off and keeps the matches
      // found so far; set it here too so the UI reacts immediately.
      kafkaScanControllers.get(tabId)?.abort()
      set((state) => ({
        tabs: { ...state.tabs, [tabId]: { ...ensureState(state.tabs, tabId), scanning: false } },
      }))
    },

    clearSearch: async (connId, topic, tabId) => {
      kafkaScanControllers.get(tabId)?.abort()
      set((state) => ({
        tabs: {
          ...state.tabs,
          [tabId]: {
            ...ensureState(state.tabs, tabId),
            searchConditions: [],
            searchMode: 'and',
            searchActive: false,
            deepScanning: false,
            deepScanCanceled: false,
            scanning: false,
            scanned: 0,
            scanReached: '',
            scanPartial: false,
            scanLimitReached: false,
            messages: [],
            nextCursor: null,
            hasMore: false,
          },
        },
      }))
      await get().fetchMessages(connId, topic, tabId)
    },

    produce: async (connId, request) => {
      const res = await fetchWithTimeout(
        `/api/connections/${connId}/produce`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(request),
        },
        30000
      )
      await throwOnApiError(res)
      return (await res.json()) as KafkaProduceResult
    },

    resetGroupOffsets: async (connId, request) => {
      const res = await fetchWithTimeout(
        `/api/connections/${connId}/consumer-groups/reset`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(request),
        },
        30000
      )
      await throwOnApiError(res)
      return (await res.json()) as KafkaOffsetResetResult
    },
  }
})
