import type { ColumnMeta, KeyCase, LinkInput, LinkRecord, RedisExtract, TableRow } from '@/types/api'
import { formatPath, parsePath, traverse, type PathSegment } from '@/lib/jsonPaths'
import { parseJsonLossless } from '@/lib/json'

// extractMessageField parses a Kafka message JSON value and returns the scalar
// at a canonical path (e.g. "user_id", "user.id", "items[].id",
// ["key.with.dot"].name — see lib/jsonPaths.ts). It returns the FIRST scalar
// leaf the path resolves to, or null when the value is not JSON, the path
// resolves to no leaf, or the leaf is null/an object/an array (not a linkable
// scalar). Existing simple dot-path links resolve identically to before; the
// array/bracket grammar is purely additive.
export function extractMessageField(value: string, field: string): string | null {
  if (!field) {
    return null
  }
  let parsed: unknown
  try {
    // Lossless: the extracted scalar becomes a lookup key (profile:<id>), so an
    // id rounded by a plain JSON.parse would send the user to a key that does
    // not exist.
    parsed = parseJsonLossless(value)
  } catch {
    return null
  }
  const segments = parsePath(field)
  if (segments.length === 0) {
    return null
  }
  for (const leaf of traverse(parsed, segments)) {
    if (leaf !== null && typeof leaf !== 'object') {
      return String(leaf)
    }
  }
  return null
}

const PLACEHOLDER = /\{([^{}]+)\}/g

// A key built from several message fields: device:{id_type}:{id}. A pattern
// with a * is the one-field form, where the * stands for source_field.
export function isKeyTemplate(pattern: string): boolean {
  return !pattern.includes('*') && /\{[^{}]+\}/.test(pattern)
}

export function templatePaths(pattern: string): string[] {
  return [...pattern.matchAll(PLACEHOLDER)].map((match) => match[1])
}

/** The field the user clicked, whose value wins over a lookup by path. */
export interface PinnedField {
  path: string
  value: string
  /** Which element of each array on the path was clicked, outermost first. */
  at?: number[]
}

export interface MessageLeaf {
  value: string
  at: number[]
}

/** Every scalar at the path, each with the array elements that lead to it. */
export function messageLeaves(parsed: unknown, segments: PathSegment[]): MessageLeaf[] {
  let frontier: { node: unknown; at: number[] }[] = [{ node: parsed, at: [] }]
  for (const segment of segments) {
    frontier = frontier.flatMap(({ node, at }) =>
      segment.type === 'index' && Array.isArray(node)
        ? node
            .map((element: unknown, index) => ({ node: element, at: [...at, index] }))
            .filter((_, index) => segment.at === undefined || segment.at === index)
        : traverse(node, [segment]).map((next) => ({ node: next, at }))
    )
  }
  return frontier.flatMap(({ node, at }) =>
    node !== null && node !== undefined && typeof node !== 'object' ? [{ value: String(node), at }] : []
  )
}

// atElement narrows the arrays this path shares with the anchor to the anchor's
// elements: next to ids[1].value stands ids[1].type.
function atElement(segments: PathSegment[], anchor: PathSegment[], at: number[]): PathSegment[] {
  let shared = true
  let depth = 0
  return segments.map((segment, index) => {
    const other = anchor[index]
    shared &&= other !== undefined && formatPath([segment]) === formatPath([other])
    return shared && segment.type === 'index' ? { type: 'index', at: at[depth++] } : segment
  })
}

type ReadField = (segments: PathSegment[]) => string | undefined

// overElements runs render for the clicked array element, or for each element
// until one gives a key. Every field render reads comes from that same element.
function overElements<T>(
  messageValue: string,
  path: string,
  pinned: PinnedField | undefined,
  render: (read: ReadField) => T | null
): T | null {
  let parsed: unknown
  try {
    parsed = parseJsonLossless(messageValue)
  } catch {
    return null
  }
  const anchor = parsePath(path)
  const leaves = messageLeaves(parsed, anchor)
  const elements =
    pinned?.path === path
      ? [pinned.at ?? leaves.find((leaf) => leaf.value === pinned.value)?.at ?? []]
      : leaves.map((leaf) => leaf.at)
  for (const at of elements.length > 0 ? elements : [[]]) {
    const key = render((segments) =>
      pinned?.path === formatPath(segments)
        ? pinned.value
        : messageLeaves(parsed, atElement(segments, anchor, at))[0]?.value
    )
    if (key !== null) return key
  }
  return null
}

// fillKey puts a value in every place of the pattern. It returns null when any
// is missing: a half-built key would open a key that does not exist.
function fillKey(pattern: string, places: RegExp, read: (path?: string) => string | undefined): string | null {
  let missing = false
  const key = pattern.replace(places, (_, path?: string) => {
    const value = read(path)
    missing ||= value === undefined
    return value ?? ''
  })
  return missing ? null : key
}

export function renderKeyTemplate(pattern: string, messageValue: string, pinned?: PinnedField): string | null {
  const paths = templatePaths(pattern)
  const list = pinned?.path.includes('[]') ? pinned.path : (paths.find((path) => path.includes('[]')) ?? '')
  return overElements(messageValue, list, pinned, (read) =>
    fillKey(pattern, PLACEHOLDER, (path = '') => read(parsePath(path)))
  )
}

// The key of a link that depends on a field: type = cookie opens c:*, type =
// partner opens partner:{partner_id}:*. A {field} is looked up beside the id first.
export function keyCaseFromMessage(
  link: LinkRecord,
  messageValue: string,
  pinned?: PinnedField
): { key: string; pattern: string; value: string } | null {
  const { source_field: idField = '', key_field: kindField = '', key_cases: cases = [] } = link
  const id = parsePath(idField)
  return overElements(messageValue, pinned?.path === kindField ? kindField : idField, pinned, (read) => {
    const kind = read(parsePath(kindField))
    const pattern = cases.find((item) => item.value === kind)?.pattern
    if (!pattern) return null
    const fill = (star: string) =>
      fillKey(pattern, /\*|\{([^{}]+)\}/g, (path) =>
        path === undefined ? star : (read([...id.slice(0, -1), ...parsePath(path)]) ?? read(parsePath(path)))
      )
    const value = read(id)
    const key = value === undefined ? null : fill(value)
    return value === undefined || key === null ? null : { key, pattern: fill('*') ?? pattern, value }
  })
}

/** The link works out the whole key itself, so its value is the key and not a part of it. */
function composesKey(link: Partial<LinkRecord>): boolean {
  return link.target_kind === 'redis' && (!!link.key_field || isKeyTemplate(link.key_pattern ?? ''))
}

/** The fields of a message a link starts from. */
function startFields(link: LinkRecord): string[] {
  if (link.key_field) return [link.source_field ?? '', link.key_field]
  return composesKey(link) ? templatePaths(link.key_pattern ?? '') : [link.source_field ?? '']
}

/** The Redis keys a link leads to, as a rule: profile:*, or c:*, partner:{partner_id}:* */
export function linkKeyText(link: Partial<LinkRecord>): string {
  return link.key_field ? (link.key_cases ?? []).map(({ pattern }) => pattern).join(', ') : (link.key_pattern ?? '')
}

// linkValueFromMessage is what a Kafka-sourced link carries to its target: the
// ready key when it is built from several fields, otherwise the source field's
// value. The clicked field pins its own value, so an array element opens that
// element.
export function linkValueFromMessage(link: LinkRecord, messageValue: string, pinned?: PinnedField): string | null {
  if (link.target_kind === 'redis' && link.key_field) return keyCaseFromMessage(link, messageValue, pinned)?.key ?? null
  if (composesKey(link)) return renderKeyTemplate(link.key_pattern ?? '', messageValue, pinned)
  const field = link.source_field ?? ''
  return pinned && pinned.path === field ? pinned.value : extractMessageField(messageValue, field)
}

// fieldLinks keeps the links a click on this field can follow.
export function fieldLinks(links: LinkRecord[], path: string): LinkRecord[] {
  return links.filter((link) => startFields(link).includes(path))
}

// buildRedisKey replaces the single '*' in a pattern with the value. A
// template link already carries the finished key as its value.
export function buildRedisKey(pattern: string, value: string): string {
  return isKeyTemplate(pattern) ? value : pattern.replace('*', value)
}

export function redisKeyMatchesPattern(pattern: string, key: string): boolean {
  const star = pattern.indexOf('*')
  if (star < 0) {
    return pattern === key
  }
  const prefix = pattern.slice(0, star)
  const suffix = pattern.slice(star + 1)
  return key.length >= prefix.length + suffix.length && key.startsWith(prefix) && key.endsWith(suffix)
}

export function captureFromKey(pattern: string, key: string): string | null {
  if (!redisKeyMatchesPattern(pattern, key)) {
    return null
  }
  const star = pattern.indexOf('*')
  if (star < 0) {
    return null
  }
  const prefix = pattern.slice(0, star)
  const suffix = pattern.slice(star + 1)
  return key.slice(prefix.length, key.length - suffix.length)
}

export function extractPgColumn(_columns: ColumnMeta[], row: TableRow, column: string): string | null {
  const value = row[column]
  if (value === null || value === undefined || typeof value === 'object') {
    return null
  }
  return String(value)
}

export function extractRedisValue(
  link: LinkRecord,
  keyName: string,
  stringValue: string,
  hashRows: TableRow[]
): string | null {
  switch (link.source_extract) {
    case 'key_capture':
      return captureFromKey(link.source_scope, keyName)
    case 'string_value':
      return stringValue === '' ? null : stringValue
    case 'value_field': {
      if (!link.source_field) {
        return null
      }
      const hashHit = hashRows.find((r) => String(r.field ?? '') === link.source_field)
      if (hashHit && hashHit.value !== undefined && hashHit.value !== null && typeof hashHit.value !== 'object') {
        return String(hashHit.value)
      }
      return extractMessageField(stringValue, link.source_field)
    }
    default:
      return null
  }
}

// What a Redis key on screen offers a new link to read. clicked is the element
// the dialog was opened from with a right-click, if any.
export interface RedisSourceContext {
  key: string
  // normalizeRedisObjectType: redis_string, redis_hash, redis_set, ...
  type: string
  stringValue: string
  hashRows: TableRow[]
  clicked?: { member: string; field?: string; token: string | null }
}

function isJsonObject(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return false
  try {
    return typeof parseJsonLossless(trimmed) === 'object'
  } catch {
    return false
  }
}

// The ways a link can take its value from this key, in the order the dialog
// lists them. A key part needs exactly one * in the pattern; a field needs a
// hash or a JSON value; the clicked element and text need a right-click.
export function redisExtractChoices(ctx: RedisSourceContext): RedisExtract[] {
  const choices: RedisExtract[] = ['key_capture']
  if (ctx.type === 'redis_hash' || isJsonObject(ctx.stringValue)) choices.push('value_field')
  if (ctx.type === 'redis_string' || ctx.type === 'redis_json') choices.push('string_value')
  if (ctx.clicked) {
    if (ctx.type !== 'redis_string' && ctx.type !== 'redis_json') choices.push('member')
    if (ctx.clicked.token !== null) choices.push('selection')
  }
  return choices
}

// The choice the dialog starts on: what was clicked, else the key part when
// the pattern has its *, else the first way that reads the value.
export function defaultRedisExtract(ctx: RedisSourceContext, scope: string): RedisExtract {
  const choices = redisExtractChoices(ctx)
  if (ctx.clicked)
    return choices.includes('selection') ? 'selection' : choices.includes('member') ? 'member' : choices[0]
  if ((scope.match(/\*/g)?.length ?? 0) === 1) return 'key_capture'
  return choices.find((choice) => choice !== 'key_capture') ?? 'key_capture'
}

// The value a link with this extract would read from the key on screen.
export function redisSourceValue(
  extract: RedisExtract,
  scope: string,
  field: string,
  ctx: RedisSourceContext
): string | null {
  if (extract === 'member') return ctx.clicked?.member || null
  if (extract === 'selection') return ctx.clicked?.token ?? null
  const probe = { source_extract: extract, source_scope: scope, source_field: field } as LinkRecord
  return extractRedisValue(probe, ctx.key, ctx.stringValue, ctx.hashRows)
}

const LINK_IDENTITY = [
  'source_conn_id',
  'source_kind',
  'source_scope',
  'source_field',
  'source_extract',
  'target_conn_id',
  'target_kind',
  'target_topic',
  'target_field',
  'key_pattern',
  'key_field',
  'table',
  'column',
] as const

/** Both lead from the same place to the same place. An absent field equals an empty one, key cases do not count. */
export function sameLink(left: LinkInput, right: LinkInput): boolean {
  return LINK_IDENTITY.every((key) => (left[key] ?? '') === (right[key] ?? ''))
}

/** The cases of both. Where they disagree about a value, the added one wins. */
export function mergeKeyCases(saved: KeyCase[] = [], added: KeyCase[] = []): KeyCase[] {
  return [...saved.filter((item) => !added.some((other) => other.value === item.value)), ...added]
}

export interface LinkPart {
  text: string
  /** The object itself, as opposed to the schema, the field and the value. */
  main?: boolean
}

/**
 * One end of a link in pieces, so a list can make the object stand out.
 * Without a value it reads as the rule: profile:*, public.users.id.
 */
export function linkEndParts(link: LinkRecord, end: 'source' | 'target', value?: string | null): LinkPart[] {
  const target = end === 'target'
  const kind = target ? link.target_kind : link.source_kind
  const object = (target ? linkKeyText(link) || (link.table ?? link.target_topic) : link.source_scope) ?? ''
  const field = (target ? (link.column ?? link.target_field) : link.source_field) ?? ''
  const known = value !== undefined && value !== null
  const parts = (...list: LinkPart[]) => list.filter((part) => part.text !== '')

  if (kind === 'redis') {
    if (!known) return parts({ text: object, main: true }, { text: field && ` ${field}` })
    if (target && composesKey(link)) return [{ text: value, main: true }]
    const star = object.indexOf('*')
    if (star < 0) return [{ text: object, main: true }]
    return parts(
      { text: object.slice(0, star), main: true },
      { text: value },
      { text: object.slice(star + 1), main: true }
    )
  }
  const found = known ? ` = ${value}` : ''
  if (kind === 'postgres') {
    const dot = object.lastIndexOf('.') + 1
    return parts({ text: object.slice(0, dot) }, { text: object.slice(dot), main: true }, { text: `.${field}${found}` })
  }
  return parts({ text: object, main: true }, { text: ` ${field}${found}` })
}

/**
 * The fields a value can be followed from, each with where its links lead.
 * `links` start at the object on screen, `reverse` lead to it.
 */
export function linkedFields(links: LinkRecord[], reverse: LinkRecord[] = []): Map<string, string> {
  const found = new Map<string, string>()
  const add = (field: string | undefined, link: LinkRecord, end: 'source' | 'target') => {
    if (!field) return
    const leads = `${end === 'target' ? '→' : '←'} ${linkEndParts(link, end)
      .map((part) => part.text)
      .join('')}`
    found.set(field, found.has(field) ? `${found.get(field)}\n${leads}` : leads)
  }
  for (const link of links) {
    for (const field of new Set(startFields(link))) add(field, link, 'target')
  }
  for (const link of reverse) add(link.target_kind === 'postgres' ? link.column : link.target_field, link, 'source')
  return found
}

/** Links to the same connection stand together, so a list reads in groups. */
export function groupByTarget(links: LinkRecord[]): LinkRecord[] {
  const key = (link: LinkRecord) =>
    [link.target_kind, link.target_conn_id, linkKeyText(link) || (link.table ?? link.target_topic)].join('\n')
  return [...links].sort((left, right) => key(left).localeCompare(key(right)))
}

export function linkTargetLabel(link: LinkRecord, value: string | null): string {
  const shown = value ?? '∅'
  if (link.target_kind === 'redis') {
    const pattern = linkKeyText(link)
    return `Redis: ${composesKey(link) ? (value ?? pattern) : pattern.replace('*', shown)}`
  }
  if (link.target_kind === 'postgres') {
    return `Postgres: ${link.table}.${link.column} = ${shown}`
  }
  return `Kafka: ${link.target_topic} where ${link.target_field} = ${shown}`
}

// suggestKeyPattern proposes a key pattern scope for a concrete redis key by
// replacing the segment after the last ':' with '*' (e.g. profile:42 -> profile:*).
export function suggestKeyPattern(key: string): string {
  const lastColon = key.lastIndexOf(':')
  return lastColon >= 0 ? `${key.slice(0, lastColon + 1)}*` : key
}

// canReverse reports whether a link's source can be reached from its target.
// Redis sources only reverse when the value was captured from the key name
// (key_capture); value_field/string_value would require a redis content scan.
export function canReverse(link: LinkRecord): boolean {
  // Splitting a key back into several fields is not supported yet.
  if (composesKey(link)) {
    return false
  }
  if (link.source_kind === 'redis') {
    return link.source_extract === 'key_capture'
  }
  return true
}

// Per-element линк берёт значение из того, на что пользователь указал в UI
// (элемент коллекции или фрагмент значения), а не из ключа целиком. У него нет
// значения на уровне ключа, поэтому в шапке он показывается справочно.
export function isPerElementExtract(extract?: string): boolean {
  return extract === 'member' || extract === 'selection'
}

function isRedisSource(link: LinkRecord, connId: string, key: string): boolean {
  return (
    link.source_conn_id === connId && link.source_kind === 'redis' && redisKeyMatchesPattern(link.source_scope, key)
  )
}

// keyLevelRedisLinks — линки, у которых значение вычисляется из самого ключа
// (key_capture / string_value / value_field). Только они кликабельны в шапке.
export function keyLevelRedisLinks(links: LinkRecord[], connId: string, key: string): LinkRecord[] {
  return links.filter((link) => isRedisSource(link, connId, key) && !isPerElementExtract(link.source_extract))
}

export function memberRedisLinks(links: LinkRecord[], connId: string, key: string): LinkRecord[] {
  return links.filter((link) => isRedisSource(link, connId, key) && link.source_extract === 'member')
}

// valueRedisLinks — линки, читающие само значение ключа: string_value берёт его
// целиком, value_field — поле внутри него. Именно они применимы к клику по
// значению; key_capture сюда не входит — он читает имя ключа, а не то, на что
// нажали.
export function valueRedisLinks(links: LinkRecord[], connId: string, key: string): LinkRecord[] {
  return links.filter(
    (link) =>
      isRedisSource(link, connId, key) &&
      (link.source_extract === 'string_value' || link.source_extract === 'value_field')
  )
}

// selectionRedisLinks — линки, применимые к точке, по которой кликнули. Линк с
// заданным source_field сужен до одного хэш-поля (cookie_ids → c:*), линк без
// поля работает в любом месте ключа. Поле undefined означает «кликнули не по
// хэш-строке» (элемент set/zset/list), тогда подходят только линки без поля.
export function selectionRedisLinks(links: LinkRecord[], connId: string, key: string, field?: string): LinkRecord[] {
  return links.filter(
    (link) =>
      isRedisSource(link, connId, key) &&
      link.source_extract === 'selection' &&
      (!link.source_field || link.source_field === field)
  )
}

/**
 * Every link this connection takes part in, as source or as target.
 *
 * The other filters here answer "what can I click from the thing on screen",
 * which is why a key, table or topic with no links of its own showed an empty
 * menu -- indistinguishable from a connection that has none configured at all.
 * This answers the other question, "what is wired up on this connection",
 * so the menu can say so instead of going blank.
 *
 * `exclude` drops links a menu is already showing as actionable, so the group
 * adds information rather than repeating the list above it.
 */
/**
 * Whether a link mentions the open object at either end.
 *
 * Deliberately separate from canReverse, which asks whether the link can be
 * FOLLOWED backwards. Conflating the two put a link pointing straight at the
 * open table under "Elsewhere on this connection" whenever it happened not to
 * be reversible -- next to a "No links for this table" line describing the same
 * table. Belonging decides what the group excludes; navigability only decides
 * whether the item is clickable.
 */
export function linkTouchesObject(
  link: LinkRecord,
  connId: string,
  object: string,
  kind: 'postgres' | 'redis' | 'kafka'
): boolean {
  const matchesScope = (scope: string) => (kind === 'redis' ? redisKeyMatchesPattern(scope, object) : scope === object)

  const isSource = link.source_conn_id === connId && link.source_kind === kind && matchesScope(link.source_scope)
  if (isSource) {
    return true
  }

  if (link.target_conn_id !== connId || link.target_kind !== kind) {
    return false
  }
  if (kind === 'redis') {
    if (!link.key_field) return matchesScope(link.key_pattern ?? '')
    // A {field} in the middle may be anything, so what stands around it decides.
    return (link.key_cases ?? []).some(({ pattern }) => {
      const [before] = pattern.split(/[*{]/, 1)
      const after = pattern.slice(Math.max(pattern.lastIndexOf('*'), pattern.lastIndexOf('}')) + 1)
      return redisKeyMatchesPattern(`${before}*${after}`, object)
    })
  }
  return kind === 'kafka' ? link.target_topic === object : link.table === object
}

export function connectionLinks(links: LinkRecord[], connId: string, exclude: LinkRecord[] = []): LinkRecord[] {
  const shown = new Set(exclude.map((link) => link.id))
  return links.filter(
    (link) => !shown.has(link.id) && (link.source_conn_id === connId || link.target_conn_id === connId)
  )
}

/**
 * A readable one-line description of a link.
 *
 * `connectionName` is what makes the line identifying rather than merely
 * descriptive: a link's two ends often live on different connections, and
 * without their names two links between same-named tables on different servers
 * render as the same string. Lists that show links the reader cannot click into
 * -- the Settings list, the "on this connection" dialog -- have nothing else to
 * tell them apart, so they pass it.
 */
export function linkSummary(link: LinkRecord, connectionName?: (connId: string) => string): string {
  const on = (connId: string) => {
    const name = connectionName?.(connId)
    return name ? `${name} · ` : ''
  }

  const srcDetail = link.source_extract
    ? ` [${link.source_extract}${link.source_field ? ` ${link.source_field}` : ''}]`
    : link.source_field
      ? ` ${link.source_field}`
      : ''
  const source = `${on(link.source_conn_id)}${link.source_kind}:${link.source_scope}${srcDetail}`
  let target: string
  if (link.target_kind === 'kafka') {
    target = `kafka:${link.target_topic} (${link.target_field})`
  } else if (link.target_kind === 'redis') {
    target = `redis:${linkKeyText(link)}`
  } else {
    target = `postgres:${link.table}.${link.column}`
  }
  return `${source} → ${on(link.target_conn_id)}${target}`
}
