import {
  captureFromKey,
  isKeyTemplate,
  keyCaseFromMessage,
  linkEndParts,
  templatePaths,
  type LinkPart,
  type PinnedField,
} from '@/lib/links'
import type { LinkKind, LinkRecord } from '@/types/api'

/**
 * One place that can hold an id: a table column, a field of a topic, or a Redis
 * key pattern. A link says that its two places hold the same id.
 */
export interface LinkPlace {
  connId: string
  kind: LinkKind
  /** postgres: the table. kafka: the topic. redis: the key pattern with one *. */
  scope: string
  /** postgres: the column. kafka: the json path. redis: empty. */
  field: string
}

export function placeKey(place: LinkPlace): string {
  return JSON.stringify([place.connId, place.kind, place.scope, place.field])
}

// device:{device.id} names the field itself and is the same rule as device:*.
// A key built from several fields cannot be made from one id.
export function singleFieldTemplate(pattern: string): { pattern: string; field: string } | null {
  if (!isKeyTemplate(pattern)) return null
  const paths = templatePaths(pattern)
  return paths.length === 1 ? { pattern: pattern.replace(`{${paths[0]}}`, '*'), field: paths[0] } : null
}

function place(connId: string, kind: LinkKind, scope = '', field = ''): LinkPlace | null {
  if (kind === 'redis') return scope.split('*').length === 2 ? { connId, kind, scope, field: '' } : null
  return scope && field ? { connId, kind, scope, field } : null
}

/** The place at one end of a link, or null when an id alone does not lead there. */
export function linkPlace(link: LinkRecord, end: 'source' | 'target'): LinkPlace | null {
  const template = link.target_kind === 'redis' ? singleFieldTemplate(link.key_pattern ?? '') : null
  if (link.target_kind === 'redis' && isKeyTemplate(link.key_pattern ?? '') && !template) return null
  if (end === 'target') {
    if (link.target_kind === 'redis') return place(link.target_conn_id, 'redis', template?.pattern ?? link.key_pattern)
    if (link.target_kind === 'postgres') return place(link.target_conn_id, 'postgres', link.table, link.column)
    return place(link.target_conn_id, 'kafka', link.target_topic, link.target_field)
  }
  // An id read out of a value: finding its key would take a scan of the keyspace.
  if (link.source_kind === 'redis' && link.source_extract !== 'key_capture') return null
  return place(link.source_conn_id, link.source_kind, link.source_scope, template?.field ?? link.source_field)
}

const KIND_ORDER: Record<LinkKind, number> = { postgres: 0, redis: 1, kafka: 2 }

/** A Redis key, or a pattern with its fields filled in, that is already known. */
interface KnownKey {
  connId: string
  text: string
}

// shop:{shop_id}:* beside the key shop:10:77 is shop:10:*. An id alone does not
// say what the field holds, so without such a key the pattern leads nowhere.
function filledPattern(pattern: string, connId: string, known?: KnownKey): string {
  if (!pattern.includes('{')) return pattern
  if (known?.connId !== connId) return ''
  const pieces = pattern.split(/(\*|\{[^{}]+\})/)
  const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = known.text.match(
    new RegExp(`^${pieces.map((piece, index) => (index % 2 ? '(.+?)' : literal(piece))).join('')}$`)
  )
  if (!match) return ''
  return pieces.map((piece, index) => (index % 2 && piece !== '*' ? match[(index + 1) / 2] : piece)).join('')
}

// The ends a link joins, each under the name of its id. A field whose key
// depends on another one holds a different id for every case.
function linkPairs(link: LinkRecord, known?: KnownKey): [string, LinkPlace][][] {
  const source = linkPlace(link, 'source')
  const pair = (target: LinkPlace | null, of = ''): [string, LinkPlace][][] =>
    source && target
      ? [
          [
            [placeKey(source) + of, source],
            [placeKey(target), target],
          ],
        ]
      : []
  if (!link.key_field) return pair(linkPlace(link, 'target'))
  return (link.key_cases ?? []).flatMap(({ value, pattern }) =>
    pair(
      place(link.target_conn_id, 'redis', filledPattern(pattern, link.target_conn_id, known)),
      JSON.stringify([link.key_field, value])
    )
  )
}

/** True for a field that holds ids of several kinds: which one, only the message says. */
export function holdsManyIds(links: LinkRecord[], item: LinkPlace): boolean {
  return links.some((link) => {
    const source = link.key_field ? linkPlace(link, 'source') : null
    return source !== null && placeKey(source) === placeKey(item)
  })
}

/** Groups of places that links join into one id, each group in reading order. */
export function linkedPlaces(links: LinkRecord[], known?: KnownKey): LinkPlace[][] {
  const groups: Map<string, LinkPlace>[] = []
  for (const pair of links.flatMap((link) => linkPairs(link, known))) {
    const joined = new Map(pair)
    for (let index = groups.length - 1; index >= 0; index -= 1) {
      if (![...joined.keys()].some((key) => groups[index].has(key))) continue
      groups[index].forEach((item, key) => joined.set(key, item))
      groups.splice(index, 1)
    }
    groups.push(joined)
  }
  return groups.map((group) => inOrder([...group.values()]))
}

function inOrder(places: LinkPlace[]): LinkPlace[] {
  const order = (item: LinkPlace) => `${KIND_ORDER[item.kind]} ${item.connId} ${item.scope} ${item.field}`
  return [...new Map(places.map((item) => [placeKey(item), item])).values()].sort((left, right) =>
    order(left).localeCompare(order(right))
  )
}

/** Everywhere the id at this place is known to live, the place included. Empty when no link starts there. */
export function placesOfSameId(links: LinkRecord[], start: LinkPlace): LinkPlace[] {
  const key = placeKey(start)
  const holds = (group: LinkPlace[]) => group.some((item) => placeKey(item) === key)
  // Of a field with several ids only the links that hold for all of them are known.
  if (holdsManyIds(links, start)) return linkedPlaces(links.filter((link) => !link.key_field)).find(holds) ?? []
  const known = start.kind === 'redis' ? { connId: start.connId, text: start.scope } : undefined
  const found = linkedPlaces(links, known).find(holds) ?? []
  const shared = found.filter((item) => holdsManyIds(links, item)).flatMap((item) => placesOfSameId(links, item))
  return inOrder([...found, ...shared])
}

/** Where to start from a clicked field of a message: the message says which of its ids it is. */
export function placeOfField(
  links: LinkRecord[],
  connId: string,
  topic: string,
  message: string,
  field: PinnedField
): { place: LinkPlace; value: string } {
  for (const link of links) {
    if (!link.key_field || link.source_conn_id !== connId || link.source_scope !== topic) continue
    if (field.path !== link.source_field && field.path !== link.key_field) continue
    const found = keyCaseFromMessage(link, message, field)
    const target = found && place(link.target_conn_id, 'redis', found.pattern)
    if (target) return { place: target, value: found.value }
  }
  return { place: { connId, kind: 'kafka', scope: topic, field: field.path }, value: field.value }
}

/**
 * The place that names an id best: the table where it is the row's own id, else
 * the place most links meet at.
 */
export function mainPlace(links: LinkRecord[], group: LinkPlace[]): LinkPlace {
  const met = new Map<string, number>()
  for (const link of links) {
    for (const end of ['source', 'target'] as const) {
      const found = linkPlace(link, end)
      if (found) met.set(placeKey(found), (met.get(placeKey(found)) ?? 0) + 1)
    }
  }
  const own = (item: LinkPlace) => (item.kind === 'postgres' && item.field === 'id' ? links.length * 2 : 0)
  const weight = (item: LinkPlace) => own(item) + (met.get(placeKey(item)) ?? 0)
  // Coming back to a field with several ids would not find this one again.
  const named = group.filter((item) => !holdsManyIds(links, item))
  return (named.length > 0 ? named : group).reduce((best, item) => (weight(item) > weight(best) ? item : best))
}

/** The ids a Redis key carries in its name, by the linked patterns it matches. */
export function placesOfKey(links: LinkRecord[], connId: string, key: string): { place: LinkPlace; value: string }[] {
  return linkedPlaces(links, { connId, text: key })
    .flat()
    .filter((item) => item.kind === 'redis' && item.connId === connId)
    .flatMap((item) => {
      const value = captureFromKey(item.scope, key)
      return value ? [{ place: item, value }] : []
    })
}

/** The place in pieces, so a list can make the object stand out. */
export function placeParts(item: LinkPlace, value?: string): LinkPart[] {
  const { kind, scope, field } = item
  const end = { target_kind: kind, key_pattern: undefined, table: undefined, column: undefined }
  const link =
    kind === 'redis'
      ? { ...end, key_pattern: scope }
      : kind === 'postgres'
        ? { ...end, table: scope, column: field }
        : { ...end, target_topic: scope, target_field: field }
  return linkEndParts(link as unknown as LinkRecord, 'target', value)
}

export function placeText(item: LinkPlace, value?: string): string {
  return placeParts(item, value)
    .map((part) => part.text)
    .join('')
}

export const DEFAULT_HOURS = 24
/** How far back topics are read. 0 is the whole topic. */
export const KAFKA_PERIODS = [
  { hours: 1, label: 'Last hour' },
  { hours: 24, label: 'Last 24 hours' },
  { hours: 24 * 7, label: 'Last 7 days' },
  { hours: 24 * 30, label: 'Last 30 days' },
  { hours: 0, label: 'Whole topic' },
]

export interface InvestigationQuery {
  start: LinkPlace
  value: string
  hours: number
}

export function investigationPath({ start, value, hours }: InvestigationQuery): string {
  const params = new URLSearchParams({ value, conn: start.connId, kind: start.kind, scope: start.scope })
  if (start.field) params.set('field', start.field)
  if (hours !== DEFAULT_HOURS) params.set('hours', String(hours))
  return `/investigate?${params.toString()}`
}

export function readInvestigation(params: URLSearchParams): InvestigationQuery | null {
  const kind = params.get('kind')
  const value = params.get('value')
  if (!value || (kind !== 'postgres' && kind !== 'redis' && kind !== 'kafka')) return null
  const start = place(params.get('conn') ?? '', kind, params.get('scope') ?? '', params.get('field') ?? '')
  if (!start || !start.connId) return null
  const asked = params.get('hours')
  const hours = KAFKA_PERIODS.find((period) => String(period.hours) === asked)?.hours ?? DEFAULT_HOURS
  return { start, value, hours }
}
