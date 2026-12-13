import { describe, expect, it } from 'vitest'
import { databaseConnectionId } from '@/lib/databaseConnection'
import { groupLinksByConnection } from '@/lib/linkGroups'
import type { Connection, LinkRecord } from '@/types/api'

const connections: Connection[] = [
  { id: 'k', name: 'events-dev', type: 'kafka', visible_schemas: [] },
  { id: 'r', name: 'cache-dev', type: 'redis', visible_schemas: [] },
  { id: 'p', name: 'shop-dev', type: 'postgres', database: 'shop', visible_schemas: [] },
]
const link = (id: string, source: string, target: string): LinkRecord => ({
  id,
  source_conn_id: source,
  source_kind: 'kafka',
  source_scope: 'events',
  source_field: 'user.id',
  target_conn_id: target,
  target_kind: 'redis',
  key_pattern: 'profile:*',
})

describe('groupLinksByConnection', () => {
  it('shows a link under both ends with its direction', () => {
    const groups = groupLinksByConnection([link('a', 'k', 'r')], connections)
    expect(groups.map((g) => [g.name, g.databases[0].items.map((i) => i.direction)])).toEqual([
      ['cache-dev', ['in']],
      ['events-dev', ['out']],
    ])
  })

  it('lists a link inside one connection once', () => {
    const groups = groupLinksByConnection([link('a', 'k', 'k')], connections)
    expect(groups).toHaveLength(1)
    expect(groups[0].databases[0].items.map((i) => i.direction)).toEqual(['self'])
  })

  it('splits a Postgres server by database', () => {
    const other = databaseConnectionId('p', 'billing')
    const groups = groupLinksByConnection([link('a', 'k', 'p'), link('b', 'k', other)], connections)
    const shop = groups.find((g) => g.connId === 'p')
    expect(shop?.databases.map((d) => d.label)).toEqual(['billing', 'shop'])
    expect(shop?.count).toBe(2)
  })

  it('puts links to a deleted connection last, under Orphaned', () => {
    const groups = groupLinksByConnection([link('a', 'k', 'gone')], connections)
    expect(groups.map((g) => g.name)).toEqual(['events-dev', 'Orphaned'])
    expect(groups[1].connId).toBeNull()
  })
})
