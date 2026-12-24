import { describe, expect, it } from 'vitest'
import {
  investigationPath,
  linkedPlaces,
  linkPlace,
  mainPlace,
  placeOfField,
  placesOfKey,
  placesOfSameId,
  placeText,
  readInvestigation,
  type LinkPlace,
} from '@/lib/investigate'
import type { LinkRecord } from '@/types/api'

const kafka = (id: string, field: string, target: Partial<LinkRecord>): LinkRecord =>
  ({
    id,
    source_conn_id: 'k',
    source_kind: 'kafka',
    source_scope: 'orders.events',
    source_field: field,
    ...target,
  }) as LinkRecord
const toKey = (pattern: string): Partial<LinkRecord> => ({
  target_conn_id: 'r',
  target_kind: 'redis',
  key_pattern: pattern,
})
const toTable = (connId: string, table: string, column: string): Partial<LinkRecord> => ({
  target_conn_id: connId,
  target_kind: 'postgres',
  table,
  column,
})

const links = [
  kafka('1', 'user.id', toKey('profile:*')),
  kafka('2', 'user.id', toTable('p', 'public.users', 'id')),
  kafka('3', 'order.id', toTable('p', 'public.orders', 'id')),
  {
    ...kafka('4', 'user_id', toKey('profile:*')),
    source_conn_id: 'p',
    source_kind: 'postgres',
    source_scope: 'public.orders',
  } as LinkRecord,
  // The same tables on another server that no link joins to the first.
  kafka('5', 'user.id', { ...toTable('p2', 'public.users', 'id'), source_conn_id: 'k2' }),
]
const users: LinkPlace = { connId: 'p', kind: 'postgres', scope: 'public.users', field: 'id' }

describe('placesOfSameId', () => {
  it('follows links through every place they share, and stops there', () => {
    expect(placesOfSameId(links, users).map((place) => `${place.connId} ${placeText(place)}`)).toEqual([
      'p public.orders.user_id',
      'p public.users.id',
      'r profile:*',
      'k orders.events user.id',
    ])
  })

  it('is empty where no link starts', () => {
    expect(placesOfSameId(links, { ...users, field: 'name' })).toEqual([])
  })
})

describe('linkPlace', () => {
  it('reads a key named after one field as a pattern', () => {
    const link = kafka('t', '', toKey('device:{device.id}'))
    expect(linkPlace(link, 'target')?.scope).toBe('device:*')
    expect(linkPlace(link, 'source')?.field).toBe('device.id')
  })

  it.each([
    ['a key built from two fields', kafka('t', '', toKey('{device.type}:{device.id}'))],
    ['a pattern without a star', kafka('t', 'user.id', toKey('config'))],
  ])('has no target for %s', (_, link) => {
    expect(linkPlace(link, 'target')).toBeNull()
    expect(linkedPlaces([link])).toEqual([])
  })

  it('has no source for an id kept inside a Redis value', () => {
    const link = {
      ...links[1],
      source_kind: 'redis',
      source_scope: 'cart:*',
      source_extract: 'value_field',
    } as LinkRecord
    expect(linkPlace(link, 'source')).toBeNull()
  })
})

it('names an id after its own table, else after the place most links meet at', () => {
  const group = placesOfSameId(links, users)
  expect(placeText(mainPlace(links, group))).toBe('public.users.id')
  const other = links.filter((link) => link.id !== '2')
  expect(
    placeText(mainPlace(other, placesOfSameId(other, { ...users, scope: 'public.orders', field: 'user_id' })))
  ).toBe('profile:*')
})

it('reads the ids out of a key name', () => {
  expect(placesOfKey(links, 'r', 'profile:1019')).toMatchObject([{ value: '1019', place: { scope: 'profile:*' } }])
  expect(placesOfKey(links, 'r', 'cart:1019')).toEqual([])
})

describe('a field whose key depends on its type', () => {
  const depends = (id: string, topic = 'id.events') =>
    ({
      ...kafka(id, 'ids[].value', { target_conn_id: 'r', target_kind: 'redis' }),
      source_scope: topic,
      key_field: 'ids[].type',
      key_cases: [
        { value: 'cookie', pattern: 'c:*' },
        { value: 'partner', pattern: 'partner:{partner_id}:*' },
        { value: 'web', pattern: 'c:*' },
      ],
    }) as LinkRecord
  const field = { connId: 'k', kind: 'kafka', scope: 'id.events', field: 'ids[].value' } as const
  const key = (scope: string): LinkPlace => ({ connId: 'r', kind: 'redis', scope, field: '' })
  const all = [...links, depends('d'), kafka('6', 'cookie_id', toKey('c:*'))]
  const texts = (from: LinkRecord[], start: LinkPlace) => placesOfSameId(from, start).map((item) => placeText(item))
  const message = JSON.stringify({
    ids: [
      { type: 'cookie', value: 'a1' },
      { type: 'partner', value: 'b2', partner_id: 10 },
      { type: 'other', value: 'c3' },
    ],
  })
  const click = (value: string, at: number, path = 'ids[].value') =>
    placeOfField(all, 'k', 'id.events', message, { path, value, at: [at] })

  it('starts from the key of the clicked element', () => {
    expect(click('a1', 0)).toEqual({ place: key('c:*'), value: 'a1' })
    expect(click('b2', 1)).toEqual({ place: key('partner:10:*'), value: 'b2' })
    expect(click('partner', 1, 'ids[].type')).toEqual({ place: key('partner:10:*'), value: 'b2' })
    expect(click('c3', 2)).toEqual({ place: field, value: 'c3' })
  })

  it('keeps ids of different types apart', () => {
    expect(texts(all, key('c:*'))).toEqual(['c:*', 'id.events ids[].value', 'orders.events cookie_id'])
    expect(texts(all, key('partner:10:*'))).toEqual(['partner:10:*', 'id.events ids[].value'])
    expect(placesOfSameId(all, field)).toEqual([])
    expect(placesOfSameId(all, key('partner:*'))).toEqual([])
  })

  it('joins every topic that has the filled pattern', () => {
    expect(texts([...all, depends('e', 'other.events')], key('partner:10:*'))).toEqual([
      'partner:10:*',
      'id.events ids[].value',
      'other.events ids[].value',
    ])
  })

  it('adds the places that hold any type, but does not mix types through them', () => {
    const plain = { ...kafka('7', 'ids[].value', toTable('p', 'public.ids', 'id')), source_scope: 'id.events' }
    const both = [...all, plain as LinkRecord]
    expect(texts(both, key('partner:10:*'))).toEqual(['public.ids.id', 'partner:10:*', 'id.events ids[].value'])
    expect(texts(both, field)).toEqual(['public.ids.id', 'id.events ids[].value'])
  })

  it('is known by the name of a key', () => {
    expect(placesOfKey(all, 'r', 'c:a1')).toEqual([{ place: key('c:*'), value: 'a1' }])
    expect(placesOfKey(all, 'r', 'partner:10:b:2')).toEqual([{ place: key('partner:10:*'), value: 'b:2' }])
    expect(placesOfKey(all, 'other', 'partner:10:b2')).toEqual([])
  })

  it('is offered under a name that leads back to it', () => {
    const names = linkedPlaces([depends('d')]).map((group) => placeText(mainPlace([depends('d')], group)))
    expect(names).toEqual(['c:*'])
  })
})

describe('the address of an investigation', () => {
  it.each([24, 0, 168])('comes back the same with %i hours', (hours) => {
    const query = { start: { ...users, scope: 'public.a&b' }, value: '9007199254740993', hours }
    expect(readInvestigation(new URLSearchParams(investigationPath(query).split('?')[1]))).toEqual(query)
  })

  it.each(['', 'value=1', 'value=1&kind=mongo&conn=p&scope=a&field=b', 'value=1&kind=postgres&conn=p&scope=a'])(
    'is not one: %s',
    (raw) => expect(readInvestigation(new URLSearchParams(raw))).toBeNull()
  )
})
