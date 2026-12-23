import { describe, expect, it } from 'vitest'
import {
  investigationPath,
  linkedPlaces,
  linkPlace,
  mainPlace,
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
