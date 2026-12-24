import { parseJsonLossless } from '@/lib/json'
import { formatPath, parsePath, traverse, type PathSegment } from '@/lib/jsonPaths'
import { messageLeaves } from '@/lib/links'
import type { KeyCase } from '@/types/api'

export interface KeySibling {
  path: string
  /** The key alone: partner_id for ids[].partner_id. */
  name: string
  value: string
  text: boolean
}

/** An id in a message, with the scalar fields that stand next to it in the same object. */
export interface KeySubject {
  path: string
  value: string
  siblings: KeySibling[]
}

/** A key around the id: before + id + after. */
export interface KeyShape {
  before: string
  after: string
}

/** What a found key says about a link. */
export interface KeyRule {
  /** The key with * for the id: partner:10:*. */
  pattern: string
  /** The same with the fields beside the id named: partner:{partner_id}:*. */
  named: string
  /** The field that explains the start of the key, when one does. */
  kind?: KeySibling
}

const BRACES = /[{}]/

/** The ids at this path. A pinned element gives one subject, otherwise every element does. */
export function keySubjects(message: string, path: string, pinned?: { value: string; at?: number[] }): KeySubject[] {
  let parsed: unknown
  try {
    parsed = parseJsonLossless(message)
  } catch {
    return pinned ? [{ path, value: pinned.value, siblings: [] }] : []
  }
  const segments = parsePath(path)
  const parent = segments.slice(0, -1)
  const subjects = messageLeaves(parsed, segments).map(({ value, at }) => {
    let depth = 0
    const steps = parent.map((step): PathSegment => (step.type === 'index' ? { type: 'index', at: at[depth++] } : step))
    const owner = traverse(parsed, steps)[0]
    const fields = owner !== null && typeof owner === 'object' && !Array.isArray(owner) ? Object.entries(owner) : []
    const siblings = fields.flatMap(([key, field]) => {
      const own = formatPath([...parent, { type: 'key', key }])
      const scalar = typeof field === 'string' || typeof field === 'number'
      return scalar && own !== path && field !== '' && !BRACES.test(own)
        ? [
            {
              path: own,
              name: formatPath([{ type: 'key', key }]),
              value: String(field),
              text: typeof field === 'string',
            },
          ]
        : []
    })
    return { at, subject: { path, value, siblings } }
  })
  if (!pinned) return subjects.map(({ subject }) => subject)
  const own =
    subjects.find(({ at }) => pinned.at !== undefined && at.join() === pinned.at.join()) ??
    subjects.find(({ subject }) => subject.value === pinned.value)
  return [own?.subject ?? { path, value: pinned.value, siblings: [] }]
}

/** The field says what kind of id this is: type, id_type, deviceKind. */
export function isKindField(path: string): boolean {
  return /(^|[^a-z])(type|kind)$/i.test(path.replace(/([a-z])([A-Z])/g, '$1_$2').replace(/["\]]+$/, ''))
}

/** c is short for cookie, fp for fingerprint: same first letter, the rest in order. */
function isShortFor(short: string, word: string): boolean {
  const left = short.toLowerCase()
  const right = word.toLowerCase()
  if (left.length >= right.length || left[0] !== right[0]) return false
  let at = 0
  for (const letter of right) if (letter === left[at]) at++
  return at === left.length
}

const GENERIC_ID = /(^|[^a-z])(id|value|uuid|guid|key)$/i

/**
 * The field that decides which key an id is under, or undefined when the id's
 * own name already says what it is: user_id beside type = purchase is a user.
 */
export function likelyKind({ path, siblings }: KeySubject): KeySibling | undefined {
  const [own] = parsePath(path).slice(-1)
  const name = own?.type === 'key' ? own.key.toLowerCase() : ''
  const kinds = siblings.filter((item) => isKindField(item.path))
  const about = kinds.find((item) => item.name.toLowerCase().startsWith(name) && name !== '')
  return about ?? (/^(id|value|uuid|guid|key)$/.test(name) ? kinds[0] : undefined)
}

/** The id that a type field talks about: the longest text beside it, else a number named like an id. */
export function idBeside({ siblings }: KeySubject): KeySibling | undefined {
  const others = siblings.filter((item) => !isKindField(item.path))
  const [text] = others.filter((item) => item.text).sort((left, right) => right.value.length - left.value.length)
  return text ?? others.find((item) => GENERIC_ID.test(item.name))
}

/** Reads what a key that holds the id is made of. c:<id> beside type = cookie is the cookie case. */
export function readKey({ before, after }: KeyShape, subject: KeySubject, separator: string): KeyRule {
  const pattern = `${before}*${after}`
  if (!before.endsWith(separator) || BRACES.test(pattern)) return { pattern, named: pattern }
  const parts = before.slice(0, -separator.length).split(separator)
  const kinds = subject.siblings.filter((item) => isKindField(item.path))
  const kind =
    kinds.find((item) => parts.includes(item.value)) ??
    kinds.find((item) => parts.some((part) => isShortFor(part, item.value)))
  const named = parts.map((part) => {
    const field = subject.siblings.find((item) => !kinds.includes(item) && item.value === part)
    return field ? `{${field.name}}` : part
  })
  return { pattern, named: [...named, `*${after}`].join(separator), kind }
}

const MAX_SHAPES = 40
// More different middles than this and the middle is data (partner:<partner_id>:<id>), not a name.
const MAX_MIDDLES = 3

/**
 * The keys worth asking for: the prefixes that known keys start with, with the
 * neighbours of the id in place of a middle part that varies. patterns are the
 * key patterns saved links already use. typed is the start of the key the user
 * wrote: it goes first and need not be among the known keys.
 */
export function keyShapes(
  keys: string[],
  patterns: string[],
  subject: KeySubject,
  separator: string,
  typed = ''
): KeyShape[] {
  const families = new Map<string, { count: number; middles: Set<string> }>()
  if (typed) families.set(`${typed}\n3`, { count: Infinity, middles: new Set(['']) })
  for (const key of keys) {
    const parts = key.split(separator)
    if (parts.length < 2) continue
    const id = `${parts[0]}\n${parts.length}`
    const family = families.get(id) ?? { count: 0, middles: new Set<string>() }
    family.count++
    if (family.middles.size <= MAX_MIDDLES) family.middles.add(parts.slice(1, -1).join(separator))
    families.set(id, family)
  }

  // A long number is a timestamp or another id, never a part of the prefix.
  const near = subject.siblings.filter(({ value }) => value.length <= 32 && !/^\d{9,}$/.test(value))
  // A short name that starts keys of its own may stand in the middle of others: c:<id> and off:c:<id>.
  const kinds = near.filter(({ path }) => isKindField(path))
  const starts = new Set([...families.keys()].map((id) => id.split('\n', 1)[0]))
  const middle = new Set([
    ...near.map(({ value }) => value),
    ...[...starts].filter((start) => kinds.some(({ value }) => isShortFor(start, value))),
  ])
  const shapes = new Map<string, KeyShape>()
  const add = (before: string, after = '') => {
    if (shapes.size < MAX_SHAPES) shapes.set(`${before}\n${after}`, { before, after })
  }
  for (const pattern of patterns) {
    const [before, after, extra] = pattern.split('*')
    if (after !== undefined && extra === undefined) add(before, after)
  }
  for (const [id, { middles }] of [...families].sort(([, left], [, right]) => right.count - left.count)) {
    const [first, length] = id.split('\n')
    if (middles.size <= MAX_MIDDLES) {
      for (const known of middles) add([first, ...(known ? [known] : []), ''].join(separator))
    }
    if (length === '3') for (const part of middle) add([first, part, ''].join(separator))
  }
  // The type may name keys too rare to be among the loaded ones: partner:<id>, partner:<partner_id>:<id>.
  for (const { value } of kinds) {
    add([value, ''].join(separator))
    for (const other of near) if (!kinds.includes(other)) add([value, other.value, ''].join(separator))
  }
  return [...shapes.values()]
}

export interface KeySearch {
  subject: KeySubject
  /** The ids of the loaded messages: they show the other kinds. */
  subjects: KeySubject[]
  /** The field the user says the key depends on. */
  kind?: string
  keys: string[]
  patterns: string[]
  separator: string
  /** The start of the key, when the user knows it: off. */
  typed?: string
  exists: (key: string) => Promise<boolean>
}

export interface KeySearchResult {
  /** Keys that exist for the id itself, those that its kind explains first. */
  own: KeyRule[]
  /** The field the key depends on, and the key for each of its values that was found. */
  kind?: string
  cases: KeyCase[]
  /** Values whose keys were not found. */
  missing: string[]
  asked: number
}

const PARALLEL = 4
const MAX_KINDS = 12
// An id may have expired, so a kind gets a few tries with different ids.
const IDS_PER_KIND = 3

/** Every value of a field beside the ids, with a few ids for each. */
export function idsByKind(subjects: KeySubject[], kind: string): Map<string, KeySubject[]> {
  const found = new Map<string, KeySubject[]>()
  for (const item of subjects) {
    const value = item.siblings.find(({ path }) => path === kind)?.value
    if (value === undefined || (!found.has(value) && found.size >= MAX_KINDS)) continue
    const ids = found.get(value) ?? []
    if (ids.length < IDS_PER_KIND && !ids.some((other) => other.value === item.value)) ids.push(item)
    found.set(value, ids)
  }
  return found
}

/** Asks for the keys the ids could have and reads the link out of those that exist. */
export async function findKeys(search: KeySearch): Promise<KeySearchResult> {
  const { subject, subjects, keys, patterns, separator, typed, exists } = search
  let asked = 0
  const hits = async (of: KeySubject, fits: (rule: KeyRule) => boolean) => {
    const shapes = keyShapes(keys, patterns, of, separator, typed)
      .map((shape) => ({ shape, rule: readKey(shape, of, separator) }))
      .filter(({ rule }) => fits(rule))
    const found: KeyRule[] = []
    for (let from = 0; from < shapes.length; from += PARALLEL) {
      const batch = shapes.slice(from, from + PARALLEL)
      asked += batch.length
      const answers = await Promise.all(batch.map(({ shape }) => exists(`${shape.before}${of.value}${shape.after}`)))
      found.push(...batch.filter((_, index) => answers[index]).map(({ rule }) => rule))
    }
    return found
  }

  const own = await hits(subject, () => true)
  own.sort((left, right) => Number(right.kind !== undefined) - Number(left.kind !== undefined))
  const kind = own[0]?.kind?.path ?? search.kind
  if (!kind) return { own, cases: [], missing: [], asked }

  const cases: KeyCase[] = []
  const missing: string[] = []
  for (const [value, ids] of idsByKind([subject, ...subjects], kind)) {
    // The clicked id was asked about above, with every known key.
    let rule = ids[0] === subject ? own[0] : undefined
    for (const item of ids) {
      if (rule) break
      // Only keys that look like this kind: c for cookie, not profile.
      if (item !== subject) [rule] = await hits(item, (read) => read.kind?.path === kind)
    }
    if (rule) cases.push({ value, pattern: rule.named })
    else missing.push(value)
  }
  return { own, kind, cases, missing, asked }
}
