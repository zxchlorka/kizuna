import type { MouseEvent } from 'react'
import { MarkerType, Position, type Edge, type Node, type NodeHandle } from '@xyflow/react'
import type { MapEdge, MapNeighbour, MapNode } from '@/lib/linkMap'
import type { GroupLine, Point, Star } from '@/lib/linkMapGroups'
import type { Box, Pass } from '@/lib/linkMapLayout'
import type { ColumnMeta } from '@/types/api'

/** A field of the object in the centre, with the objects it leads to. */
export interface CentreField {
  name: string
  linked: boolean
  note: string
}

export type ObjectFlowNode = Node<
  {
    node: MapNode
    fields?: string
    selected?: boolean
    /** Picked with Shift. */
    marked?: boolean
    dimmed?: boolean
    /** Linked objects that this view leaves out. */
    outside?: number
    onClick: (event: MouseEvent) => void
  },
  'object'
>
export type GroupFlowNode = Node<{ star: Star; marked: boolean; onClick: (event: MouseEvent) => void }, 'group'>
export type CentreFlowNode = Node<
  { node: MapNode; fields: CentreField[]; hidden: number; onShowAll: () => void },
  'centre'
>
export type PanelFlowNode = Node<{ connId: string }, 'panel'>
export type LabelFlowNode = Node<{ text: string }, 'label'>
export type ButtonFlowNode = Node<{ text: string; title: string; open?: boolean; onClick: () => void }, 'button'>
export type ActionsFlowNode = Node<{ node: MapNode; empty: boolean }, 'actions'>
export type MapFlowNode =
  ObjectFlowNode | GroupFlowNode | CentreFlowNode | PanelFlowNode | LabelFlowNode | ButtonFlowNode | ActionsFlowNode
export type MapFlowEdge = Edge<{ edge?: MapEdge; passes?: Pass[]; points?: Point[]; onClick?: () => void }>

type Side = 'left' | 'right'

/** Where lines may touch a node: both sides, at each of the given heights. */
function touchPoints(width: number, points: { name: string; y: number }[]): NodeHandle[] {
  return points.flatMap(({ name, y }) =>
    (['left', 'right'] as const).flatMap((side) =>
      (['source', 'target'] as const).map((type) => ({
        id: `${side}:${name}`,
        type,
        position: side === 'left' ? Position.Left : Position.Right,
        x: side === 'left' ? 0 : width,
        y,
        width: 0,
        height: 0,
      }))
    )
  )
}

export function middlePoints({ width, height }: { width: number; height: number }): NodeHandle[] {
  return touchPoints(width, [{ name: '', y: height / 2 }])
}

export const CENTRE = { width: 336, head: 44, row: 26, pad: 6 }

/** The name of the object, and every field on its own height. */
export function centrePoints(fields: CentreField[]): NodeHandle[] {
  return touchPoints(CENTRE.width, [
    { name: '', y: CENTRE.head / 2 },
    ...fields.map((field, index) => ({ name: field.name, y: CENTRE.head + CENTRE.pad + (index + 0.5) * CENTRE.row })),
  ])
}

/** The size is known beforehand, so nothing waits to be measured. */
export function place({ x, y, width, height }: Box) {
  return { position: { x, y }, width, height, measured: { width, height } }
}

const LINK = 'hsl(var(--accent))'
const KEY = 'hsl(var(--muted-foreground))'

interface LineEnd {
  node: string
  side: Side
  field?: string
}

export function line(
  id: string,
  edge: MapEdge,
  source: LineEnd,
  target: LineEnd,
  look: { strong?: boolean; dimmed?: boolean; quiet?: boolean; lane?: number; passes?: Pass[] } = {}
): MapFlowEdge {
  const color = edge.link ? LINK : KEY
  const opacity = look.dimmed ? 0.2 : look.strong ? 1 : look.quiet ? 0.45 : 0.75
  return {
    id,
    source: source.node,
    target: target.node,
    sourceHandle: `${source.side}:${source.field ?? ''}`,
    targetHandle: `${target.side}:${target.field ?? ''}`,
    // Two objects of one column: a bezier between them would be a straight line over the column.
    // Each such line goes round in its own lane.
    ...(source.side === target.side && {
      type: 'smoothstep',
      pathOptions: { offset: 12 + ((look.lane ?? 0) % 5) * 6, borderRadius: 8 },
    }),
    ...(look.passes && { type: 'routed' }),
    data: { edge, passes: look.passes },
    interactionWidth: 16,
    zIndex: look.strong ? 1 : 0,
    style: { stroke: color, strokeWidth: look.strong ? 2 : 1.25, opacity },
    markerEnd: { type: MarkerType.ArrowClosed, color, width: 14, height: 14 },
  }
}

/** All links between two groups. The more there are, the thicker the line. */
export function groupLine(line: GroupLine, name: (id: string) => string, onClick: () => void): MapFlowEdge {
  return {
    id: line.id,
    type: 'group',
    source: line.from,
    target: line.to,
    sourceHandle: 'left:',
    targetHandle: 'left:',
    ariaLabel: `${line.count} ${line.saved ? 'links' : 'foreign keys'} between ${name(line.from)} and ${name(line.to)}`,
    data: { points: line.points, onClick },
    interactionWidth: 18,
    style: {
      stroke: line.saved ? LINK : KEY,
      strokeWidth: Math.min(6, 1.25 + Math.log2(line.count) * 0.8),
      opacity: line.saved ? 0.8 : 0.45,
    },
  }
}

/** The fields of a neighbour that its lines touch. */
export function touchedFields({ node, edges }: MapNeighbour): string {
  const fields = edges.flatMap((edge) => (edge.from === node.id ? edge.fromFields : edge.toFields))
  return [...new Set(fields)].join(', ') || (node.kind === 'redis' ? 'whole key' : '')
}

const FIELDS_SHOWN = 14

/** The fields of the centre in their own order. Linked ones are never held back. */
export function centreFields(
  node: MapNode,
  edges: MapEdge[],
  columns: ColumnMeta[] | undefined,
  name: (id: string) => string,
  all: boolean
): { fields: CentreField[]; hidden: number } {
  const linked = new Map<string, Set<string>>()
  for (const edge of edges) {
    if (edge.from === node.id) {
      for (const field of edge.fromFields) linked.set(field, (linked.get(field) ?? new Set()).add(name(edge.to)))
    }
    if (edge.to === node.id) for (const field of edge.toFields) linked.set(field, linked.get(field) ?? new Set())
  }
  const known = (columns ?? []).map((column) => column.name)
  const names = [...known, ...[...linked.keys()].filter((field) => !known.includes(field))]
  const primary = new Set((columns ?? []).filter((column) => column.is_pk).map((column) => column.name))
  const kept = (field: string) => linked.has(field) || primary.has(field)
  let room = FIELDS_SHOWN - names.filter(kept).length
  const shown = names.filter((field) => all || kept(field) || room-- > 0)
  return {
    hidden: names.length - shown.length,
    fields: shown.map((field) => ({
      name: field,
      linked: linked.has(field),
      note: [...(linked.get(field) ?? [])].join(', ') || (primary.has(field) ? 'key' : ''),
    })),
  }
}

/** A selection with one more object in it, or without one that was there. */
export function toggled(current: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(current)
  if (!next.delete(id)) next.add(id)
  return next
}
