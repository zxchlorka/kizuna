import { formatJson } from '@/lib/json'
import { parsePath } from '@/lib/jsonPaths'
import { jsonSpans } from '@/lib/jsonSpans'
import { isJsonFormat } from '@/lib/kafkaColumns'
import type { ColumnMeta, KeyCase, LinkKind, TableRow } from '@/types/api'

/** What an open tab or the key tree already holds. Nothing here is fetched for the search. */
export interface OpenObject {
  connId: string
  kind: LinkKind
  object: string
  columns?: Pick<ColumnMeta, 'name' | 'is_pk'>[]
  rows?: TableRow[]
  messages?: { value: string; format: string }[]
}

/** A place in an open tab that holds the source value, ready to be a target. */
export interface TargetMatch {
  id: string
  connId: string
  kind: LinkKind
  keyPattern?: string
  /** Set when the key depends on a field: the case this key belongs to. */
  keyField?: string
  keyCase?: KeyCase
  table?: string
  column?: string
  topic?: string
  field?: string
  /** What was found, split around the value so the reader sees why it matched. */
  before: string
  after: string
}

const GENERIC = new Set(['id', 'uuid', 'guid', 'key'])

function words(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
}

function singular(word: string): string {
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`
  return word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word
}

function entityOf(name: string, owner = ''): string {
  const own = words(name)
  while (own.length > 0 && GENERIC.has(own[own.length - 1])) own.pop()
  return (own.length > 0 ? own : words(owner)).map(singular).join('_')
}

/** The thing a column identifies: users.id and orders.user_id are both "user". */
export function columnEntity(table: string, column: string): string {
  return entityOf(column, table.slice(table.lastIndexOf('.') + 1))
}

/** The same for a JSON path: user.id and payload.userId are both "user". */
export function pathEntity(path: string): string {
  const keys = parsePath(path).flatMap((segment) => (segment.type === 'key' ? [segment.key] : []))
  return entityOf(keys[keys.length - 1] ?? '', keys[keys.length - 2])
}

/** And for a key pattern: user:* and app:users:* are both "user". */
export function patternEntity(pattern: string): string {
  const prefix = pattern.split('*', 1)[0].split(':').filter(Boolean)
  return entityOf(prefix[prefix.length - 1] ?? '')
}

const PART_OF_WORD = /[\p{L}\p{N}]/u

// Every place the value stands in the key as a whole part: 42 is in user:42,
// not in user:1042.
function keyMatches(key: string, value: string): { before: string; after: string }[] {
  const found: { before: string; after: string }[] = []
  // A literal * in the key would read as a second wildcard.
  if (key.includes('*')) return found
  for (let at = key.indexOf(value); at >= 0; at = key.indexOf(value, at + 1)) {
    const before = key.slice(0, at)
    const after = key.slice(at + value.length)
    if (!PART_OF_WORD.test(before.slice(-1)) && !PART_OF_WORD.test(after.slice(0, 1))) found.push({ before, after })
  }
  return found
}

function messagePaths(value: string, message: { value: string; format: string }): string[] {
  // The substring test is what keeps this cheap: most messages do not hold it.
  if (!isJsonFormat(message.format) || !message.value.includes(value)) return []
  const text = formatJson(message.value)
  if (text === null) return []
  return jsonSpans(text).flatMap((span) =>
    span.role === 'value' && span.value === value && span.path !== undefined ? [span.path] : []
  )
}

const MAX_MATCHES = 6

/**
 * Finds the source value in what the open tabs already show. entity is what
 * the source field identifies; places that identify the same thing go first,
 * because a small id such as 7 sits in many unrelated columns.
 */
export function findTargetMatches(
  value: string | null,
  entity: string,
  tabs: OpenObject[],
  limit = MAX_MATCHES
): TargetMatch[] {
  if (value === null || value === '' || value === 'true' || value === 'false') return []

  const scored = new Map<string, { match: TargetMatch; score: number }>()
  const add = (match: Omit<TargetMatch, 'id'>, matchEntity: string, base: number) => {
    const id = [match.connId, match.keyPattern ?? match.table ?? match.topic, match.column ?? match.field ?? ''].join(
      '\n'
    )
    if (scored.has(id)) return
    scored.set(id, { match: { ...match, id }, score: base + (entity !== '' && matchEntity === entity ? 2 : 0) })
  }

  for (const { connId, kind, object, columns = [], rows = [], messages = [] } of tabs) {
    if (kind === 'redis') {
      for (const { before, after } of keyMatches(object, value)) {
        const keyPattern = `${before}*${after}`
        // The value stands in the key itself, so this is a target by design.
        add({ connId, kind, keyPattern, before, after }, patternEntity(keyPattern), 1)
      }
    } else if (kind === 'postgres') {
      for (const column of columns) {
        const holds = rows.some((row) => {
          const cell = row[column.name]
          return cell !== null && cell !== undefined && typeof cell !== 'object' && String(cell) === value
        })
        if (!holds) continue
        const match = {
          connId,
          kind,
          table: object,
          column: column.name,
          before: `${object}.${column.name} = `,
          after: '',
        }
        add(match, columnEntity(object, column.name), column.is_pk ? 1 : 0)
      }
    } else {
      for (const path of new Set(messages.flatMap((message) => messagePaths(value, message)))) {
        add(
          { connId, kind, topic: object, field: path, before: `${object} ${path} = `, after: '' },
          pathEntity(path),
          0
        )
      }
    }
  }

  return [...scored.values()]
    .sort((left, right) => right.score - left.score)
    .slice(0, limit)
    .map(({ match }) => match)
}

/**
 * The column to choose for the user among those a search found, best first: the
 * only one, or the table's own id when it is named like the source field.
 */
export function certainMatch(matches: TargetMatch[], entity: string, found: OpenObject[]): TargetMatch | undefined {
  const [best] = matches
  if (matches.length < 2) return best
  const own = found.some(
    ({ object, columns }) => object === best.table && columns?.some((item) => item.name === best.column && item.is_pk)
  )
  return own && entity !== '' && columnEntity(best.table ?? '', best.column ?? '') === entity ? best : undefined
}

/** Tables or topics whose name says they hold what the source field identifies. */
export function objectsByName(entity: string, kind: LinkKind | null, objects: string[]): string[] {
  if (entity === '') return []
  const hits = objects.filter((name) =>
    kind === 'postgres'
      ? columnEntity(name, 'id') === entity
      : `_${words(name).map(singular).join('_')}_`.includes(`_${entity}_`)
  )
  return hits.sort((left, right) => left.length - right.length).slice(0, 3)
}

/** The column a link to this table most likely lands on, or '' when unclear. */
export function likelyColumn(entity: string, table: string, columns: { name: string; is_pk?: boolean }[]): string {
  const named = entity === '' ? undefined : columns.find((column) => columnEntity(table, column.name) === entity)
  const keys = columns.filter((column) => column.is_pk)
  return named?.name ?? (keys.length === 1 ? keys[0].name : '')
}
