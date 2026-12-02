import type { ConnectionType, RedisConfig } from '@/types/api'

/** What a connection is shown as: its type, or Dragonfly for a Redis connection marked so. */
export type ConnectionKind = ConnectionType | 'dragonfly'

export function connectionKind(connection: { type?: ConnectionType; redis_config?: RedisConfig }): ConnectionKind {
  if (connection.type === 'redis' && connection.redis_config?.flavor === 'dragonfly') {
    return 'dragonfly'
  }
  return connection.type ?? 'postgres'
}
