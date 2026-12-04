import { connectionKind } from '@/lib/connectionKind'
import type { Connection } from '@/types/api'

// Where a connection points, as shown under its name: Kafka has no single host,
// so its bootstrap brokers stand in for host:port/db.
export function connectionAddress(connection: Connection): string {
  if (connection.type === 'kafka') return (connection.kafka_config?.brokers ?? []).join(', ')
  const hostPort = `${connection.host}:${connection.port}`
  // A Redis connection without a database index has nothing to put after the slash.
  const db = connection.database
  return db === undefined || db === null || db === '' ? hostPort : `${hostPort}/${String(db)}`
}

// Every typed word has to match somewhere; a name match outranks a match in the
// type, address, tags or folder, so "stage redis" lists "stage redis" first.
export function searchConnections(
  connections: Connection[],
  query: string,
  folderPathOf: (connection: Connection) => string = () => ''
): Connection[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return connections

  return connections
    .map((connection) => {
      const name = connection.name.toLowerCase()
      const rest = [connectionKind(connection), connection.type, connectionAddress(connection), ...(connection.tags ?? []), folderPathOf(connection)]
        .join(' ')
        .toLowerCase()
      let rank = 0
      for (const word of words) {
        if (name.startsWith(word)) rank += 0
        else if (name.includes(word)) rank += 1
        else if (rest.includes(word)) rank += 2
        else return null
      }
      return { connection, rank }
    })
    .filter((r): r is { connection: Connection; rank: number } => r !== null)
    .sort((a, b) => a.rank - b.rank || a.connection.name.localeCompare(b.connection.name))
    .map((r) => r.connection)
}
