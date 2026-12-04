import { describe, expect, it } from 'vitest'
import { connectionAddress, searchConnections } from './connectionSearch'
import type { Connection } from '@/types/api'

const connections = [
  { id: 'r1', name: 'stage cache', type: 'redis', host: 'cache.stage.local', port: 6379, database: 0, tags: ['stage'] },
  { id: 'r2', name: 'user segments', type: 'redis', host: 'seg-a.local', port: 6379, database: 1, tags: ['dev'], folder_id: 'f1' },
  { id: 'r3', name: 'user segments', type: 'redis', host: 'seg-b.local', port: 6379, database: 1, tags: ['production'], folder_id: 'f2' },
  { id: 'k1', name: 'events stage', type: 'kafka', host: '', port: 0, kafka_config: { brokers: ['k1.local:9092', 'k2.local:9092'] } },
  { id: 'p1', name: 'orders', type: 'postgres', host: 'pg.local', port: 5432, database: 'orders', tags: ['stage'] },
  { id: 'd1', name: 'sessions', type: 'redis', host: 'df.local', port: 6379, redis_config: { flavor: 'dragonfly' } },
] as unknown as Connection[]

const folders: Record<string, string> = { f1: 'Team A', f2: 'Team B / Prod' }
const ids = (query: string) => searchConnections(connections, query, (c) => folders[c.folder_id ?? ''] ?? '').map((c) => c.id)

describe('searchConnections', () => {
  it.each([
    ['empty query keeps the stored order', '', ['r1', 'r2', 'r3', 'k1', 'p1', 'd1']],
    ['every word has to match', 'stage redis', ['r1']],
    ['name matches rank above tag matches', 'stage', ['r1', 'k1', 'p1']],
    ['matches the address, brokers included', 'k2.local', ['k1']],
    ['matches the folder path to tell duplicate names apart', 'segments prod', ['r3']],
    ['matches the environment tag', 'production', ['r3']],
    ['matches the Dragonfly kind', 'dragonfly', ['d1']],
    ['is case-insensitive', 'ORDERS', ['p1']],
    ['returns nothing when a word misses', 'stage mongo', []],
  ])('%s', (_name, query, expected) => {
    expect(ids(query)).toEqual(expected)
  })

  it('formats the address per type', () => {
    expect(connections.map(connectionAddress)).toEqual([
      'cache.stage.local:6379/0',
      'seg-a.local:6379/1',
      'seg-b.local:6379/1',
      'k1.local:9092, k2.local:9092',
      'pg.local:5432/orders',
      'df.local:6379',
    ])
  })
})
