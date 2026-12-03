import { formatJson } from '@/lib/json'
import type { ObjectType, RedisObjectType } from '@/types/api'

const REDIS_TYPE_LABELS: Record<string, string> = {
  redis_string: 'String',
  redis_hash: 'Hash',
  redis_list: 'List',
  redis_set: 'Set',
  redis_zset: 'Sorted Set',
  redis_stream: 'Stream',
  redis_json: 'JSON',
  namespace: 'Namespace',
}

// Same hue per type as the tree icons, as a soft chip without a loud border.
const REDIS_TYPE_CLASSES: Record<string, string> = {
  redis_string: 'border-transparent bg-red-500/10 text-red-700 dark:text-red-300',
  redis_hash: 'border-transparent bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  redis_list: 'border-transparent bg-sky-500/10 text-sky-700 dark:text-sky-300',
  redis_set: 'border-transparent bg-violet-500/10 text-violet-700 dark:text-violet-300',
  redis_zset: 'border-transparent bg-pink-500/10 text-pink-700 dark:text-pink-300',
  redis_stream: 'border-transparent bg-orange-500/10 text-orange-700 dark:text-orange-300',
  redis_json: 'border-transparent bg-cyan-500/10 text-cyan-700 dark:text-cyan-300',
  default: 'border-border bg-secondary text-secondary-foreground',
}

export function getRedisObjectTypeLabel(type: ObjectType | string | undefined): string {
  if (!type) return 'Key'
  return REDIS_TYPE_LABELS[type] ?? String(type)
}

export function getRedisTypePillClass(type: ObjectType | string | undefined): string {
  if (!type) return REDIS_TYPE_CLASSES.default
  return REDIS_TYPE_CLASSES[type] ?? REDIS_TYPE_CLASSES.default
}

export function formatRedisTTL(ttlSeconds?: number | null): string | null {
  if (ttlSeconds === undefined || ttlSeconds === null || ttlSeconds === -2) {
    return null
  }
  if (ttlSeconds === -1) {
    return 'No TTL'
  }

  const seconds = Math.max(0, Math.floor(ttlSeconds))
  if (seconds >= 86400) {
    const days = Math.floor(seconds / 86400)
    const hours = Math.floor((seconds % 86400) / 3600)
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`
  }
  if (seconds >= 3600) {
    const hours = Math.floor(seconds / 3600)
    const minutes = Math.floor((seconds % 3600) / 60)
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`
  }
  if (seconds >= 60) {
    const minutes = Math.floor(seconds / 60)
    const remaining = seconds % 60
    return remaining > 0 ? `${minutes}m ${remaining}s` : `${minutes}m`
  }
  return `${seconds}s`
}

export function getRedisTTLStyle(ttlSeconds?: number | null): string {
  if (ttlSeconds === undefined || ttlSeconds === null || ttlSeconds === -2) {
    return 'border-border bg-muted/40 text-muted-foreground'
  }
  if (ttlSeconds === -1) {
    return 'border-border bg-muted/40 text-muted-foreground'
  }
  if (ttlSeconds < 300) {
    return 'border-red-500/20 bg-red-500/10 text-red-600 dark:text-red-400'
  }
  if (ttlSeconds < 3600) {
    return 'border-amber-500/20 bg-amber-500/10 text-amber-600 dark:text-amber-400'
  }
  return 'border-border bg-muted/40 text-muted-foreground'
}

// Pretty-printed form of a stored value, or the value itself when it is not
// JSON. formatJson re-indents the text instead of round-tripping it through
// JSON.parse, so a stored int64 keeps its digits — and the editor's Save, which
// writes back exactly what is on screen, cannot round a value it only displayed.
export function tryParseJson(value: string): { isJson: boolean; text: string } {
  const pretty = value.trim() === '' ? null : formatJson(value)
  return pretty === null ? { isJson: false, text: value } : { isJson: true, text: pretty }
}

export function stringifyRedisValue(value: unknown): string {
  if (value === null || value === undefined) {
    return ''
  }
  if (typeof value === 'string') {
    return value
  }
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value)
  }
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

export function toNumberOrNull(value: string): number | null {
  if (value.trim() === '') {
    return null
  }
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

// Контекстное меню элемента висит на всей строке — и должно: по ПКМ в любом
// месте строки открывается меню с её member и применимыми линками. А вот
// «фрагмент под курсором» (valueAtPoint) обязан браться ТОЛЬКО из ячейки со
// значением. Раньше контейнером для хиттеста была вся <tr>, поэтому ПКМ по имени
// поля хэша, по индексу списка или по score давал token из этой колонки, и пункт
// «Open from "…"» уходил открывать линк по имени поля вместо значения.
//
// Ячейка со значением помечается этим атрибутом, обработчик резолвит её от цели
// клика. Константа одна на пометку и на поиск, чтобы они не разъехались.
export const REDIS_VALUE_CELL_ATTR = 'data-redis-value-cell'

export const redisValueCellProps = { [REDIS_VALUE_CELL_ATTR]: '' }

// Ячейка со значением, внутри которой кликнули, либо null, если кликнули мимо
// неё. null означает «фрагмента под курсором нет» — именно null, а не «искать по
// всей строке»: valueAtPoint без контейнера снимает проверку принадлежности и
// вернул бы ровно тот чужой токен, от которого мы уходим.
export function redisValueCellAt(target: EventTarget | null): Element | null {
  return target instanceof Element ? target.closest(`[${REDIS_VALUE_CELL_ATTR}]`) : null
}

export function normalizeRedisObjectType(type: ObjectType | string | undefined): RedisObjectType | 'namespace' | 'unsupported' {
  if (type === 'namespace') {
    return 'namespace'
  }
  if (
    type === 'redis_string' ||
    type === 'redis_hash' ||
    type === 'redis_list' ||
    type === 'redis_set' ||
    type === 'redis_zset' ||
    type === 'redis_stream' ||
    type === 'redis_json'
  ) {
    return type
  }
  return 'unsupported'
}
