import { findConnection, parentConnectionId } from '@/lib/databaseConnection'
import type { Connection, LinkRecord } from '@/types/api'

export type LinkDirection = 'out' | 'in' | 'self'

export interface LinkGroupItem {
  link: LinkRecord
  direction: LinkDirection
}

export interface LinkDatabaseGroup {
  connId: string
  label: string
  items: LinkGroupItem[]
}

export interface LinkConnectionGroup {
  /** The stored connection, or null for links to a deleted one. */
  connId: string | null
  name: string
  type?: string
  /** Links counted once per group, even when both ends are here. */
  count: number
  /** One entry per database of a Postgres server; a single entry otherwise. */
  databases: LinkDatabaseGroup[]
}

/**
 * groupLinksByConnection puts every link under the connections at both of its
 * ends: `out` where it starts, `in` where it points. A Postgres server opened
 * on several databases keeps one group, split by database. Links whose
 * connection no longer exists go to the last group, Orphaned.
 */
export function groupLinksByConnection(links: LinkRecord[], connections: Connection[]): LinkConnectionGroup[] {
  const groups = new Map<string, LinkConnectionGroup>()
  const orphaned: LinkConnectionGroup = { connId: null, name: 'Orphaned', count: 0, databases: [{ connId: '', label: '', items: [] }] }

  const add = (connId: string, item: LinkGroupItem) => {
    const connection = findConnection(connections, connId)
    if (!connection) {
      if (!orphaned.databases[0].items.some((existing) => existing.link.id === item.link.id)) {
        orphaned.databases[0].items.push(item)
      }
      return
    }
    const parentId = parentConnectionId(connId)
    const parent = findConnection(connections, parentId) ?? connection
    let group = groups.get(parentId)
    if (!group) {
      group = { connId: parentId, name: parent.name, type: parent.type, count: 0, databases: [] }
      groups.set(parentId, group)
    }
    let database = group.databases.find((entry) => entry.connId === connId)
    if (!database) {
      database = { connId, label: String(connection.database ?? ''), items: [] }
      group.databases.push(database)
    }
    database.items.push(item)
  }

  for (const link of links) {
    if (link.source_conn_id === link.target_conn_id) {
      add(link.source_conn_id, { link, direction: 'self' })
      continue
    }
    add(link.source_conn_id, { link, direction: 'out' })
    add(link.target_conn_id, { link, direction: 'in' })
  }

  const result = [...groups.values()]
  for (const group of result) {
    group.databases.sort((a, b) => a.label.localeCompare(b.label))
    group.count = new Set(group.databases.flatMap((database) => database.items.map((item) => item.link.id))).size
  }
  result.sort((a, b) => a.name.localeCompare(b.name))
  orphaned.count = orphaned.databases[0].items.length
  return orphaned.count > 0 ? [...result, orphaned] : result
}
