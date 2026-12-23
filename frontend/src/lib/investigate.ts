import { captureFromKey, isKeyTemplate, linkEndParts, templatePaths, type LinkPart } from '@/lib/links'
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
function singleFieldTemplate(pattern: string): { pattern: string; field: string } | null {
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

/** Groups of places that links join into one id, each group in reading order. */
export function linkedPlaces(links: LinkRecord[]): LinkPlace[][] {
  const groups: Map<string, LinkPlace>[] = []
  for (const link of links) {
    const source = linkPlace(link, 'source')
    const target = linkPlace(link, 'target')
    if (!source || !target) continue
    const joined = new Map([source, target].map((item) => [placeKey(item), item]))
    for (let index = groups.length - 1; index >= 0; index -= 1) {
      if (![...joined.keys()].some((key) => groups[index].has(key))) continue
      groups[index].forEach((item, key) => joined.set(key, item))
      groups.splice(index, 1)
    }
    groups.push(joined)
  }
  const order = (item: LinkPlace) => `${KIND_ORDER[item.kind]} ${item.connId} ${item.scope} ${item.field}`
  return groups.map((group) => [...group.values()].sort((left, right) => order(left).localeCompare(order(right))))
}

/** Everywhere the id at this place is known to live, the place included. Empty when no link starts there. */
export function placesOfSameId(links: LinkRecord[], start: LinkPlace): LinkPlace[] {
  const key = placeKey(start)
  return linkedPlaces(links).find((group) => group.some((item) => placeKey(item) === key)) ?? []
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
  return group.reduce((best, item) => (weight(item) > weight(best) ? item : best))
}

/** The ids a Redis key carries in its name, by the linked patterns it matches. */
export function placesOfKey(links: LinkRecord[], connId: string, key: string): { place: LinkPlace; value: string }[] {
  return linkedPlaces(links)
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
