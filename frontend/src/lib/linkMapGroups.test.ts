import { describe, expect, it } from 'vitest'
import { buildLinkMap, nodeId } from '@/lib/linkMap'
import {
  enters,
  groupLayout,
  groupLinkMap,
  onlyNodes,
  shownLabel,
  shownNodes,
  type GroupLayout,
} from '@/lib/linkMapGroups'
import type { Connection, ForeignKey, LinkRecord } from '@/types/api'

const connections = [
  { id: 'k', name: 'events', type: 'kafka' },
  { id: 'p', name: 'shop', type: 'postgres', database: 'shop' },
  { id: 'r', name: 'cache', type: 'redis' },
] as Connection[]
const key = (table: string, refTable: string, schema = 'public'): ForeignKey => ({
  name: `${table}_${refTable}`,
  table: `${schema}.${table}`,
  columns: [`${refTable}_id`],
  ref_table: refTable.includes('.') ? refTable : `${schema}.${refTable}`,
  ref_columns: ['id'],
})
/** A table and others that point to it. */
const family = (hub: string, size: number, schema?: string) =>
  Array.from({ length: size }, (_, index) => key(`${hub}_${index}`, hub, schema))
const link = {
  id: '1',
  source_conn_id: 'k',
  source_kind: 'kafka',
  source_scope: 'orders.created',
  source_field: 'id',
  target_conn_id: 'p',
  target_kind: 'postgres',
  table: 'public.orders',
  column: 'id',
} as LinkRecord
const names = (keys: ForeignKey[], links: LinkRecord[] = []) =>
  Object.fromEntries(
    groupLinkMap(buildLinkMap(connections, links, { p: keys })).map((group) => [
      group.name ?? group.connId,
      group.nodes.length,
    ])
  )

describe('groupLinkMap', () => {
  it('keeps a connection that fits a screen in one group', () => {
    expect(names([...family('orders', 10), ...family('stock', 5, 'store')], [link])).toEqual({ k: 1, p: 17 })
  })

  it('takes tables that are linked together, and calls them after the most linked one', () => {
    const keys = [...family('users', 30), ...family('orders', 25), ...family('products', 20), key('orders', 'users')]
    expect(names([...keys, key('orders', 'products')])).toEqual({ users: 31, orders: 26, products: 21 })
  })

  it('follows schemas, and splits only the one that is too large', () => {
    const keys = [...family('users', 30), ...family('orders', 25), ...family('invoices', 12, 'billing')]
    expect(names([...keys, key('invoices', 'public.orders', 'billing')])).toEqual({
      users: 31,
      orders: 26,
      billing: 13,
    })
  })

  it('leaves no few tables on their own when they are linked with a group', () => {
    const chain = [key('gift', 'users'), ...family('gift', 4), key('gift_0', 'gift_1'), key('gift_2', 'gift_3')]
    expect(names([...family('users', 45), ...chain])).toEqual({ users: 51 })
  })

  it('collects pairs of tables that nothing else is linked with', () => {
    const pairs = Array.from({ length: 6 }, (_, index) => key(`left_${index}`, `right_${index}`))
    expect(names([...family('users', 40), ...pairs])).toEqual({ users: 41, 'other tables': 12 })
  })
})

describe('shownNodes', () => {
  const map = buildLinkMap(connections, [link], { p: [...family('users', 30), ...family('orders', 25)] })
  const groups = groupLinkMap(map)
  const orders = groups.find((group) => group.name === 'orders')?.id ?? ''
  const table = (name: string) => nodeId('p', 'postgres', `public.${name}`)

  it('reads groups, objects and everything from an address', () => {
    expect(shownNodes(map, groups, [orders])?.size).toBe(26)
    expect(shownNodes(map, groups, [orders, table('users')])?.size).toBe(27)
    expect(shownNodes(map, groups, ['all'])?.size).toBe(map.nodes.size)
    expect(shownNodes(map, groups, ['group:p:public.gone'])).toBeNull()
  })

  it('leaves only lines between what is shown', () => {
    const only = onlyNodes(map, new Set([table('orders'), table('orders_1'), table('users')]))
    expect(only.edges.map((edge) => edge.from)).toEqual([table('orders_1')])
  })

  it('says what is shown', () => {
    const name = () => 'shop'
    expect(shownLabel([orders], groups, name)).toBe('orders')
    expect(
      shownLabel(
        groups.map((group) => group.id),
        groups,
        name
      )
    ).toBe('3 groups')
    expect(shownLabel([table('users')], groups, name)).toBe('1 selected object')
  })
})

/** Lines that run under a group they do not lead to. */
const crossed = ({ stars, lines }: GroupLayout): string[] =>
  lines.flatMap(({ id, from, to, points }) =>
    stars
      .filter(({ group }) => group.id !== from && group.id !== to)
      .filter(({ box }) => points.slice(1).some((point, index) => enters(points[index], point, box)))
      .map(({ group }) => `${id} under ${group.id}`)
  )

describe('groupLayout', () => {
  const hubs = ['users', 'orders', 'products', 'delivery', 'billing', 'stock', 'reviews']
  const keys = [
    ...hubs.flatMap((hub, index) => family(hub, 12 + index * 9)),
    ...hubs.slice(1).map((hub) => key(hub, 'users')),
    key('orders_1', 'products'),
    key('orders_2', 'delivery'),
    key('billing_1', 'orders'),
    key('stock_1', 'products'),
  ]
  const map = buildLinkMap(connections, [link], { p: keys })
  const layout = groupLayout(map, groupLinkMap(map))

  it('draws every object once, apart from other groups', () => {
    expect(layout.stars.reduce((sum, star) => sum + star.dots.length, 0)).toBe(map.nodes.size)
    for (const [index, { box: one }] of layout.stars.entries()) {
      for (const { box: other } of layout.stars.slice(index + 1)) {
        const over =
          one.x < other.x + other.width &&
          other.x < one.x + one.width &&
          one.y < other.y + other.height &&
          other.y < one.y + one.height
        expect(over).toBe(false)
      }
    }
  })

  it('leads no line under a group it is not linked with', () => {
    expect(layout.lines.length).toBeGreaterThan(9)
    expect(layout.lines.every((line) => line.points.length > 1)).toBe(true)
    expect(crossed(layout)).toEqual([])

    // Every group linked with every other: some lines have to go round.
    const dense = hubs.flatMap((hub, index) => hubs.slice(index + 1).map((other, at) => key(`${hub}_${at}`, other)))
    const tangled = buildLinkMap(connections, [link], { p: [...keys, ...dense] })
    const drawn = groupLayout(tangled, groupLinkMap(tangled))
    expect(drawn.lines.some((line) => line.points.length > 2)).toBe(true)
    expect(crossed(drawn)).toEqual([])
  })

  it('puts the same map in the same place', () => {
    expect(groupLayout(map, groupLinkMap(map))).toEqual(layout)
  })
})
