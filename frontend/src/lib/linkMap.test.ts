import { describe, expect, it } from 'vitest'
import { databaseConnectionId } from '@/lib/databaseConnection'
import {
  buildLinkMap,
  databasesToRead,
  filterLinkMap,
  mapPath,
  neighbours,
  nodeId,
  nodeText,
  readNodeId,
  searchLinkMap,
  type LinkMap,
} from '@/lib/linkMap'
import { aroundLayout, layerLayout, type Box } from '@/lib/linkMapLayout'
import type { Connection, ForeignKey, LinkRecord } from '@/types/api'

const connections = [
  { id: 'k', name: 'events', type: 'kafka' },
  { id: 'p', name: 'shop', type: 'postgres', database: 'shop' },
  { id: 'q', name: 'billing', type: 'postgres', database: 'billing' },
  { id: 'r', name: 'cache', type: 'redis' },
] as Connection[]

const link = (id: string, rest: Partial<LinkRecord>): LinkRecord =>
  ({
    id,
    source_conn_id: 'k',
    source_kind: 'kafka',
    source_scope: 'orders.created',
    source_field: 'order_id',
    target_conn_id: 'p',
    target_kind: 'postgres',
    table: 'public.orders',
    column: 'id',
    ...rest,
  }) as LinkRecord
const toKeys = (rest: Partial<LinkRecord>): Partial<LinkRecord> => ({
  target_conn_id: 'r',
  target_kind: 'redis',
  table: undefined,
  column: undefined,
  ...rest,
})
const key = (table: string, column: string, refTable: string): ForeignKey => ({
  name: `${table}_${column}`,
  table: `public.${table}`,
  columns: [column],
  ref_table: `public.${refTable}`,
  ref_columns: ['id'],
})
const table = (name: string, connId = 'p') => nodeId(connId, 'postgres', `public.${name}`)
const shop = { p: [key('orders', 'user_id', 'users'), key('payments', 'order_id', 'orders')] }

describe('buildLinkMap', () => {
  it('joins links and foreign keys at the same table', () => {
    const map = buildLinkMap(connections, [link('1', {})], shop)
    expect([...map.nodes.keys()].sort()).toEqual(
      [nodeId('k', 'kafka', 'orders.created'), table('orders'), table('payments'), table('users')].sort()
    )
    expect(neighbours(map, table('orders'), 'in').map(({ node }) => nodeText(node))).toEqual([
      'orders.created',
      'payments',
    ])
    expect(neighbours(map, table('orders'), 'out').map(({ node }) => nodeText(node))).toEqual(['users'])
  })

  it('meets one database under both of its ids, and a table named without its schema', () => {
    const same = databaseConnectionId('p', 'shop')
    const other = databaseConnectionId('p', 'archive')
    const map = buildLinkMap(
      connections,
      [link('1', { target_conn_id: same, table: 'orders' }), link('2', { target_conn_id: other })],
      shop
    )
    expect(map.nodes.has(table('orders'))).toBe(true)
    expect(map.nodes.has(table('orders', other))).toBe(true)
    expect(map.nodes.has(table('orders', same))).toBe(false)
  })

  it('leads to every key of a link that depends on a field, and joins user:{id} with user:*', () => {
    const map = buildLinkMap(
      connections,
      [
        link(
          '1',
          toKeys({
            key_field: 'type',
            key_cases: [
              { value: 'a', pattern: 'a:*' },
              { value: 'b', pattern: 'b:{shop}:*' },
            ],
          })
        ),
        link('2', toKeys({ key_pattern: 'user:{user.id}' })),
        link('3', toKeys({ key_pattern: 'user:*' })),
      ],
      {}
    )
    const found = neighbours(map, nodeId('k', 'kafka', 'orders.created'), 'out')
    expect(found.map(({ node }) => node.scope)).toEqual(['a:*', 'b:{shop}:*', 'user:*'])
    expect(found[0].edges[0].fromFields).toEqual(['order_id', 'type'])
    expect(found[2].edges.map((edge) => edge.fromFields)).toEqual([['user.id'], ['order_id']])
  })

  it('drops links of a deleted connection and repeats of one key', () => {
    const repeated = [...shop.p, { ...shop.p[0], name: 'again' }]
    const map = buildLinkMap(connections, [link('1', { target_conn_id: 'gone' })], { p: repeated })
    expect(map.edges).toHaveLength(2)
    expect(map.nodes.has(nodeId('k', 'kafka', 'orders.created'))).toBe(false)
  })
})

describe('filterLinkMap', () => {
  const map = buildLinkMap(connections, [link('1', {}), link('2', toKeys({ key_pattern: 'order:*' }))], shop)

  it('hides what is left without a line', () => {
    expect(filterLinkMap(map, { links: false, keys: true }).nodes.size).toBe(3)
    expect(filterLinkMap(map, { links: true, keys: false }).nodes.size).toBe(3)
    expect(filterLinkMap(map, { links: false, keys: false }).nodes.size).toBe(0)
  })

  it('keeps one connection with its neighbours', () => {
    const nodes = [...filterLinkMap(map, { links: true, keys: true, connId: 'r' }).nodes.values()]
    expect(nodes.map(nodeText)).toEqual(['orders.created', 'order:*'])
  })
})

describe('databasesToRead', () => {
  const links = [link('1', {})]
  it('asks linked and open databases for the whole map, one for a single connection', () => {
    expect(databasesToRead(connections, links, [], null, null)).toEqual(['p'])
    expect(databasesToRead(connections, links, ['q', 'r'], null, null)).toEqual(['p', 'q'])
    expect(databasesToRead(connections, links, ['p'], 'q', null)).toEqual(['q'])
  })
  it('asks the databases that touch the object in the centre', () => {
    const at = (id: string) => databasesToRead(connections, links, ['q'], null, readNodeId(id))
    expect(at(nodeId('k', 'kafka', 'orders.created'))).toEqual(['p'])
    expect(at(nodeId('k', 'kafka', 'unlinked'))).toEqual([])
  })
})

describe('addresses and search', () => {
  it('reads back a node id with colons in the key', () => {
    const id = nodeId('r', 'redis', 'shop:{id}:*')
    expect(readNodeId(id)).toEqual({ id, connId: 'r', kind: 'redis', scope: 'shop:{id}:*' })
    expect(new URLSearchParams(mapPath('r', id).split('?')[1]).get('at')).toBe(id)
    expect(readNodeId('mysql:x:y')).toBeNull()
  })
  it('puts names that start with the text first', () => {
    const map = buildLinkMap(connections, [], { p: [key('user_orders', 'order_id', 'orders')] })
    expect(searchLinkMap(map, 'ORD').map(nodeText)).toEqual(['orders', 'user_orders'])
  })
})

const overlap = (left: Box, right: Box) =>
  left.x < right.x + right.width &&
  right.x < left.x + left.width &&
  left.y < right.y + right.height &&
  right.y < left.y + left.height

function expectApart(boxes: Box[]) {
  boxes.forEach((left, index) =>
    boxes.slice(index + 1).forEach((right) => {
      if (overlap(left, right)) throw new Error(`overlap: ${JSON.stringify([left, right])}`)
    })
  )
}

describe('layerLayout', () => {
  it('stands a table left of the one it points to, and a topic left of both', () => {
    const { boxes } = layerLayout(buildLinkMap(connections, [link('1', {})], shop))
    const x = (id: string) => boxes.get(id)?.x ?? NaN
    expect(x(nodeId('k', 'kafka', 'orders.created'))).toBeLessThan(x(table('payments')))
    expect(x(table('payments'))).toBeLessThanOrEqual(x(table('orders')))
    expect(x(table('payments'))).toBeLessThan(x(table('users')))
    expect(x(table('orders'))).toBeLessThanOrEqual(x(table('users')))
  })

  it('survives keys that go in a circle and to the table itself', () => {
    const circle = [key('a', 'b_id', 'b'), key('b', 'a_id', 'a'), key('a', 'parent_id', 'a')]
    expect(layerLayout(buildLinkMap(connections, [], { p: circle })).boxes.size).toBe(2)
  })

  it.each([12, 300])('keeps %i tables apart and inside their panels', (count) => {
    const many = Array.from({ length: count }, (_, index) => key(`t${index + 1}`, 'up_id', `t${Math.floor(index / 3)}`))
    const map = buildLinkMap(connections, [link('1', { table: 't5' }), link('2', toKeys({ key_pattern: 'x:*' }))], {
      p: many,
      q: many,
    })
    const { panels, boxes } = layerLayout(map)
    expect(boxes.size).toBe(map.nodes.size)
    expectApart([...boxes.values()])
    expectApart(panels)
    for (const [id, box] of boxes) {
      const panel = panels.find((item) => item.connId === map.nodes.get(id)?.connId)
      expect(panel && box.x >= panel.x && box.y >= panel.y).toBe(true)
      expect(panel && box.x + box.width <= panel.x + panel.width && box.y + box.height <= panel.y + panel.height).toBe(
        true
      )
    }
  })
})

/** What the level stretches of a line run over, except its own panel. */
function crossed(map: LinkMap): string[] {
  const { panels, boxes, routes } = layerLayout(map)
  return map.edges.flatMap((edge) => {
    const ends = [edge.from, edge.to].map((id) => map.nodes.get(id)?.connId)
    return (routes.get(edge.id) ?? []).flatMap((pass) => {
      const over = (box: Box) =>
        pass.x1 < box.x + box.width && box.x < pass.x2 && pass.y > box.y && pass.y < box.y + box.height
      const objects = [...boxes]
        .filter(([id, box]) => id !== edge.from && id !== edge.to && over(box))
        .map(([id]) => id)
      const foreign = panels.filter((panel) => !ends.includes(panel.connId) && over(panel)).map((panel) => panel.connId)
      return [...objects, ...foreign].map((item) => `${edge.id} over ${item}`)
    })
  })
}

describe('objects without lines between them', () => {
  it('are still drawn', () => {
    const { nodes } = buildLinkMap(connections, [link('1', {})], shop)
    const { boxes, panels } = layerLayout({ nodes, edges: [] })
    expect([...boxes.keys()].sort()).toEqual([...nodes.keys()].sort())
    expect(panels).toHaveLength(2)
  })
})

describe('lines past objects they are not linked with', () => {
  const keysOnly = (id: string) => link(id, toKeys({ key_pattern: `${id}:*` }))

  it('draws a database without links apart, so Kafka stands next to Redis', () => {
    const map = buildLinkMap(connections, [keysOnly('a'), keysOnly('b')], shop)
    const { panels, routes } = layerLayout(map)
    const panel = (connId: string) => panels.find((item) => item.connId === connId) ?? panels[0]
    const between =
      panel('p').x < panel('r').x && panel('p').x > panel('k').x && panel('p').y < panel('r').y + panel('r').height
    expect(between).toBe(false)
    expect(map.edges.filter((edge) => edge.link).some((edge) => routes.has(edge.id))).toBe(false)
  })

  it('goes round a database that stands between them', () => {
    const map = buildLinkMap(connections, [link('1', {}), ...['a', 'b', 'c', 'd', 'e'].map(keysOnly)], shop)
    expect(layerLayout(map).routes.size).toBeGreaterThanOrEqual(5)
    expect(crossed(map)).toEqual([])
  })

  it('stays between tables in a large database', () => {
    const many = Array.from({ length: 200 }, (_, index) =>
      key(`t${index + 1}`, 'up_id', `t${(index * 7) % (index + 1)}`)
    )
    expect(crossed(buildLinkMap(connections, [link('1', { table: 't0' }), keysOnly('a')], { p: many }))).toEqual([])
  })
})

describe('aroundLayout', () => {
  const map = buildLinkMap(connections, [link('1', {})], {
    p: [...shop.p, key('payments', 'user_id', 'users'), key('orders', 'parent_id', 'orders')],
  })
  const around = (opened: string[] = []) => aroundLayout(map, table('orders'), new Set(opened), 160)

  it('puts what leads here on the left, and leaves out the table itself', () => {
    const { cards } = around()
    expect(cards.map((card) => [nodeText(card.node), card.side, card.more])).toEqual([
      ['orders.created', 'in', 0],
      ['payments', 'in', 1],
      ['users', 'out', 1],
    ])
    expect(cards.every((card) => (card.side === 'in' ? card.x < 0 : card.x > 0))).toBe(true)
  })

  it('orders the nearest neighbours by the given rank', () => {
    const { cards } = aroundLayout(map, table('orders'), new Set(), 160, ({ node }) => (node.kind === 'kafka' ? 1 : 0))
    expect(cards.filter((card) => card.side === 'in').map((card) => nodeText(card.node))).toEqual([
      'payments',
      'orders.created',
    ])
  })

  it('opens a neighbour further out without coming back to the centre', () => {
    const { cards } = around([`out/${table('users')}`])
    const inner = cards.filter((card) => card.parent !== null)
    expect(inner.map((card) => nodeText(card.node))).toEqual(['payments'])
    expect(inner[0].x).toBeGreaterThan(cards.find((card) => nodeText(card.node) === 'users')?.x ?? Infinity)
  })

  it('holds back a long list until it is asked for', () => {
    const wide = buildLinkMap(connections, [], {
      p: Array.from({ length: 30 }, (_, index) => key(`t${index}`, 'user_id', 'users')),
    })
    const first = aroundLayout(wide, table('users'), new Set(), 160)
    expect([first.cards.length, first.rest[0].count]).toEqual([12, 18])
    const all = aroundLayout(wide, table('users'), new Set([first.rest[0].path]), 160)
    expect([all.cards.length, all.rest.length]).toEqual([30, 0])
    expectApart(all.cards.map((card) => ({ x: card.x, y: card.y, width: 240, height: 56 })))
  })
})
