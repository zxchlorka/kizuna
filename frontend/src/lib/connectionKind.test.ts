import { describe, expect, it } from 'vitest'
import { connectionKind } from '@/lib/connectionKind'

describe('connectionKind', () => {
  it.each([
    [{ type: 'redis', redis_config: { flavor: 'dragonfly' } }, 'dragonfly'],
    [{ type: 'redis', redis_config: { mode: 'cluster' } }, 'redis'],
    [{ type: 'redis' }, 'redis'],
    [{ type: 'kafka' }, 'kafka'],
    [{ type: undefined }, 'postgres'],
  ] as const)('%j → %s', (connection, want) => {
    expect(connectionKind(connection)).toBe(want)
  })
})
