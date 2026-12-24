import { describe, expect, it } from 'vitest'
import {
  certainMatch,
  columnEntity,
  findTargetMatches,
  likelyColumn,
  objectsByName,
  pathEntity,
  patternEntity,
  type OpenObject,
} from '@/lib/linkTargets'
import type { ColumnMeta } from '@/types/api'

const column = (name: string, is_pk = false) => ({ name, is_pk }) as ColumnMeta
const redis = (object: string): OpenObject => ({ connId: 'r', kind: 'redis', object })
const patterns = (value: string, ...keys: string[]) =>
  findTargetMatches(value, '', keys.map(redis)).map((match) => match.keyPattern)

describe('entities', () => {
  it('names the same thing the same way in every source', () => {
    expect(columnEntity('public.users', 'id')).toBe('user')
    expect(columnEntity('public.orders', 'user_id')).toBe('user')
    expect(pathEntity('payload.userId')).toBe('user')
    expect(pathEntity('users[].id')).toBe('user')
    expect(patternEntity('app:users:*')).toBe('user')
    expect(columnEntity('public.categories', 'id')).toBe('category')
  })

  it('says nothing for a bare id', () => {
    expect(pathEntity('id')).toBe('')
    expect(patternEntity('*')).toBe('')
  })
})

describe('findTargetMatches', () => {
  it('turns an open key into a pattern', () => {
    expect(patterns('1019', 'profile:1019')).toEqual(['profile:*'])
    expect(patterns('1019', 'profile:1019:cart')).toEqual(['profile:*:cart'])
  })

  it('takes the value only as a whole part of the key', () => {
    expect(patterns('19', 'profile:1019')).toEqual([])
    expect(patterns('1019', 'profile:x1019')).toEqual([])
  })

  it('offers each place when the value repeats in the key', () => {
    expect(patterns('7', 'team:7:user:7')).toEqual(['team:*:user:7', 'team:7:user:*'])
  })

  it('skips a key with a literal *', () => {
    expect(patterns('7', 'a*b:7')).toEqual([])
  })

  it('offers one pattern for two keys that give the same one', () => {
    const tabs = [redis('p:7'), redis('p:7')]
    expect(findTargetMatches('7', '', tabs)).toHaveLength(1)
  })

  it('finds the column by value and puts the same entity first', () => {
    const tabs: OpenObject[] = [
      {
        connId: 'p',
        kind: 'postgres',
        object: 'public.orders',
        columns: [column('id', true), column('user_id'), column('note')],
        rows: [{ id: 7, user_id: '7', note: null }],
      },
    ]
    expect(findTargetMatches('7', 'user', tabs).map((match) => match.column)).toEqual(['user_id', 'id'])
  })

  it('finds the path in loaded messages, digits of a large id intact', () => {
    const messages = [
      { format: 'json', value: '{"user":{"id":9007199254740993},"items":[{"id":1},{"id":9007199254740993}]}' },
      { format: 'text', value: '9007199254740993' },
    ]
    const tabs: OpenObject[] = [{ connId: 'k', kind: 'kafka', object: 'user-events', messages }]
    expect(findTargetMatches('9007199254740993', 'user', tabs).map((match) => match.field)).toEqual([
      'user.id',
      'items[].id',
    ])
    expect(findTargetMatches('9007199254740992', 'user', tabs)).toEqual([])
  })

  it('does not search for a value that says nothing', () => {
    expect(patterns('', 'a:b')).toEqual([])
    expect(patterns('true', 'flag:true')).toEqual([])
    expect(findTargetMatches(null, 'user', [redis('user:1')])).toEqual([])
  })
})

describe('names', () => {
  it('suggests the table and topics of the entity', () => {
    expect(objectsByName('user', 'postgres', ['public.orders', 'public.users', 'public.user_notes'])).toEqual([
      'public.users',
    ])
    expect(objectsByName('user', 'kafka', ['superusers', 'orders', 'user-events'])).toEqual(['user-events'])
    expect(objectsByName('', 'kafka', ['user-events'])).toEqual([])
  })

  it('picks the column by name, then a single primary key, else none', () => {
    expect(likelyColumn('user', 'public.orders', [column('id', true), column('user_id')])).toBe('user_id')
    expect(likelyColumn('device', 'public.orders', [column('id', true), column('user_id')])).toBe('id')
    expect(likelyColumn('device', 'public.pairs', [column('a', true), column('b', true)])).toBe('')
  })
})

describe('what a database search found', () => {
  const column = (object: string, name: string, is_pk = false): OpenObject => ({
    connId: 'pg',
    kind: 'postgres',
    object,
    columns: [{ name, is_pk }],
    rows: [{ [name]: '42' }],
  })
  const choose = (found: OpenObject[], entity = 'user') =>
    certainMatch(findTargetMatches('42', entity, found, Infinity), entity, found)?.before
  const orders = column('public.orders', 'user_id')
  const others = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((name) => column(`public.${name}`, 'id', true))

  it('lists all of it, the like-named first', () => {
    const found = findTargetMatches('42', 'user', [...others, orders, column('public.users', 'id', true)], Infinity)
    expect(found).toHaveLength(9)
    expect(found.slice(0, 2).map(({ table }) => table)).toEqual(['public.users', 'public.orders'])
  })

  it('chooses the only column, or the own id of the like-named table', () => {
    expect(choose([others[0]])).toBe('public.a.id = ')
    expect(choose([...others, orders, column('public.users', 'id', true)])).toBe('public.users.id = ')
  })

  it('leaves the rest to the user', () => {
    expect(choose(others)).toBeUndefined()
    expect(choose([orders, column('public.carts', 'user_id')])).toBeUndefined()
    expect(choose(others, '')).toBeUndefined()
    expect(choose([])).toBeUndefined()
  })
})
