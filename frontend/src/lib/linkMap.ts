import { findConnection, parentConnectionId } from '@/lib/databaseConnection'
import { singleFieldTemplate } from '@/lib/investigate'
import { isKeyTemplate, templatePaths } from '@/lib/links'
import type { Connection, ForeignKey, LinkKind, LinkRecord } from '@/types/api'

/** One object on the map: a table, a topic, or the keys of one pattern. */
export interface MapNode {
  id: string
  connId: string
  kind: LinkKind
  scope: string
}

/** A saved link or a foreign key, drawn from the object it is followed from. */
export interface MapEdge {
  id: string
  from: string
  to: string
  fromFields: string[]
  toFields: string[]
  /** Absent for a foreign key. */
  link?: LinkRecord
  /** The name of the foreign key. */
  key?: string
}

export interface LinkMap {
  nodes: Map<string, MapNode>
  edges: MapEdge[]
}

export function nodeId(connId: string, kind: LinkKind, scope: string): string {
  return `${kind}:${connId}:${scope}`
}

/** Back from an id, for an address that names an object nothing leads to. */
export function readNodeId(id: string | null): MapNode | null {
  const [, kind, connId, scope] = id?.match(/^(kafka|postgres|redis):([^:]+):(.+)$/s) ?? []
  return id && scope ? { id, kind: kind as LinkKind, connId, scope } : null
}

/** What a node is called on the map. The public schema says nothing, so it is left out. */
export function nodeName(node: MapNode): { schema: string; name: string } {
  const dot = node.kind === 'postgres' ? node.scope.indexOf('.') : -1
  const schema = node.scope.slice(0, dot + 1)
  return { schema: schema === 'public.' ? '' : schema, name: node.scope.slice(dot + 1) }
}

export function nodeText(node: MapNode): string {
  const { schema, name } = nodeName(node)
  return schema + name
}

/** The stored connection when a database opened beside it is the one it already points to. */
export function mapConnectionId(connections: Connection[], connId: string): string {
  const parent = findConnection(connections, parentConnectionId(connId))
  return parent && parent.database === findConnection(connections, connId)?.database ? parent.id : connId
}

const REDIS_SOURCE: Record<string, string> = {
  key_capture: 'the * in the key',
  string_value: 'whole value',
  member: 'an element',
  selection: 'a part of the value',
}

function sourceFields(link: LinkRecord): string[] {
  if (link.source_kind === 'redis' && link.source_extract && link.source_extract !== 'value_field') {
    return [REDIS_SOURCE[link.source_extract] ?? 'value']
  }
  if (link.target_kind === 'redis' && link.key_field) return [link.source_field ?? '', link.key_field].filter(Boolean)
  if (link.target_kind === 'redis' && isKeyTemplate(link.key_pattern ?? ''))
    return templatePaths(link.key_pattern ?? '')
  return link.source_field ? [link.source_field] : []
}

const tableScope = (table: string) => (table.includes('.') ? table : `public.${table}`)
// user:{id} filled from a field named id and user:* are the same keys.
const keyScope = (pattern: string) => singleFieldTemplate(pattern)?.pattern ?? pattern

/**
 * Everything saved links and foreign keys join, as one graph. A link whose key
 * depends on a field leads to a separate object for every case.
 */
export function buildLinkMap(
  connections: Connection[],
  links: LinkRecord[],
  foreignKeys: Record<string, ForeignKey[]>
): LinkMap {
  const nodes = new Map<string, MapNode>()
  const edges = new Map<string, MapEdge>()
  const node = (connId: string, kind: LinkKind, scope: string) => {
    const own = mapConnectionId(connections, connId)
    if (!scope || !findConnection(connections, own)) return null
    const id = nodeId(own, kind, scope)
    if (!nodes.has(id)) nodes.set(id, { id, connId: own, kind, scope })
    return id
  }
  const join = (edge: Omit<MapEdge, 'from' | 'to'>, from: string | null, to: string | null) => {
    if (from && to) edges.set(edge.id, { ...edge, from, to })
  }

  for (const link of links) {
    const scope = link.source_kind === 'postgres' ? tableScope(link.source_scope) : link.source_scope
    const from = node(link.source_conn_id, link.source_kind, scope)
    const targets: [string, string[]][] =
      link.target_kind === 'postgres'
        ? [[link.table ? tableScope(link.table) : '', [link.column ?? ''].filter(Boolean)]]
        : link.target_kind === 'kafka'
          ? [[link.target_topic ?? '', [link.target_field ?? ''].filter(Boolean)]]
          : (link.key_field ? (link.key_cases ?? []).map((item) => item.pattern) : [link.key_pattern ?? '']).map(
              (pattern) => [keyScope(pattern), []]
            )
    for (const [target, toFields] of targets) {
      const to = node(link.target_conn_id, link.target_kind, target)
      join({ id: `link:${link.id}:${target}`, fromFields: sourceFields(link), toFields, link }, from, to)
    }
  }
  for (const [connId, keys] of Object.entries(foreignKeys)) {
    for (const key of keys) {
      const from = node(connId, 'postgres', key.table)
      const to = node(connId, 'postgres', key.ref_table)
      // Two keys over the same columns say the same thing twice.
      const id = `key:${from}:${key.columns}:${to}:${key.ref_columns}`
      join({ id, fromFields: key.columns, toFields: key.ref_columns, key: key.name }, from, to)
    }
  }

  const list = [...edges.values()]
  const used = new Set(list.flatMap((edge) => [edge.from, edge.to]))
  return { nodes: new Map([...nodes].filter(([id]) => used.has(id))), edges: list }
}

export interface MapFilter {
  links: boolean
  keys: boolean
  /** Only this connection and what it is linked with. */
  connId?: string | null
}

export function filterLinkMap(map: LinkMap, { links, keys, connId }: MapFilter): LinkMap {
  const here = (id: string) => map.nodes.get(id)?.connId === connId
  const edges = map.edges.filter((edge) => (edge.link ? links : keys) && (!connId || here(edge.from) || here(edge.to)))
  const used = new Set(edges.flatMap((edge) => [edge.from, edge.to]))
  return { nodes: new Map([...map.nodes].filter(([id]) => used.has(id))), edges }
}

/** The connections whose foreign keys the screen needs. No other database is asked. */
export function databasesToRead(
  connections: Connection[],
  links: LinkRecord[],
  open: string[],
  connId: string | null,
  centre: MapNode | null
): string[] {
  const linked = buildLinkMap(connections, links, {})
  const around = linked.edges
    .filter((edge) => edge.from === centre?.id || edge.to === centre?.id)
    .flatMap((edge) => [edge.from, edge.to])
  const wanted = centre
    ? [centre.connId, ...around.map((id) => linked.nodes.get(id)?.connId ?? '')]
    : connId
      ? [connId]
      : [...[...linked.nodes.values()].map((node) => node.connId), ...open]
  return [...new Set(wanted.map((id) => mapConnectionId(connections, id)))].filter(
    (id) => findConnection(connections, id)?.type === 'postgres'
  )
}

export interface MapNeighbour {
  node: MapNode
  edges: MapEdge[]
}

/** The other ends of an object's links: 'in' lead to it, 'out' start at it. */
export function neighbours(map: LinkMap, id: string, side?: 'in' | 'out'): MapNeighbour[] {
  const found = new Map<string, MapNeighbour>()
  for (const edge of map.edges) {
    const other = side !== 'out' && edge.to === id ? edge.from : side !== 'in' && edge.from === id ? edge.to : null
    const node = other !== null && other !== id && map.nodes.get(other)
    if (!node) continue
    const seen = found.get(node.id)
    if (seen) seen.edges.push(edge)
    else found.set(node.id, { node, edges: [edge] })
  }
  return [...found.values()].sort((left, right) => nodeText(left.node).localeCompare(nodeText(right.node)))
}

export function searchLinkMap(map: LinkMap, query: string): MapNode[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return []
  // The name that starts with the text goes before the one that only holds it.
  const rank = (node: MapNode) => (nodeName(node).name.toLowerCase().startsWith(needle) ? 0 : 1)
  return [...map.nodes.values()]
    .filter((node) => node.scope.toLowerCase().includes(needle))
    .sort((left, right) => rank(left) - rank(right) || nodeText(left).localeCompare(nodeText(right)))
}

/** `show` narrows the map to groups or objects. */
export function mapPath(connId?: string | null, at?: string | null, show: string[] = []): string {
  const params = new URLSearchParams()
  if (connId) params.set('conn', connId)
  for (const id of show) params.append('show', id)
  if (at) params.set('at', at)
  return params.size > 0 ? `/map?${params.toString()}` : '/map'
}
