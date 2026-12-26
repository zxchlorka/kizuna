import { useEffect, useMemo, useState } from 'react'
import {
  CENTRE,
  centreFields,
  centrePoints,
  line,
  middlePoints,
  place,
  touchedFields,
  type MapFlowNode,
} from '@/components/map/flow'
import { EdgeDetails } from '@/components/map/EdgeDetails'
import { MapCanvas } from '@/components/map/MapCanvas'
import { nodeName, nodeText, type LinkMap, type MapNode } from '@/lib/linkMap'
import { AROUND, aroundLayout } from '@/lib/linkMapLayout'
import { useLinkMapStore } from '@/stores/linkMap'

interface AroundViewProps {
  map: LinkMap
  centre: MapNode
  onCentre: (id: string) => void
}

/** One object with its fields, and what is linked with it on both sides. */
export function AroundView({ map, centre, onCentre }: AroundViewProps) {
  const columns = useLinkMapStore((state) => state.columns[centre.id])
  const readColumns = useLinkMapStore((state) => state.readColumns)
  const [opened, setOpened] = useState<Set<string>>(new Set())
  const [allFields, setAllFields] = useState(false)
  const [edgeId, setEdgeId] = useState<string | null>(null)
  const edge = map.edges.find((item) => item.id === edgeId)

  useEffect(() => {
    if (centre.kind === 'postgres') void readColumns(centre.id, centre.connId, centre.scope)
  }, [centre.id, centre.kind, centre.connId, centre.scope, readColumns])

  const drawing = useMemo(() => {
    const toggle = (path: string) =>
      setOpened((current) => {
        const next = new Set(current)
        if (!next.delete(path)) next.add(path)
        return next
      })
    const { name } = nodeName(centre)
    const { fields, hidden } = centreFields(
      centre,
      map.edges,
      columns,
      (id) => nodeName(map.nodes.get(id) ?? centre).name,
      allFields
    )
    const { cards, rest } = aroundLayout(map, centre.id, opened, CENTRE.width / 2, ({ edges: [edge] }) =>
      fields.findIndex((field) => field.name === (edge.from === centre.id ? edge.fromFields : edge.toFields)[0])
    )
    const rows = fields.length + (hidden > 0 ? 1 : 0)
    const height = CENTRE.head + (rows > 0 ? rows * CENTRE.row + CENTRE.pad * 2 : 0)
    const { card } = AROUND

    const nodes: MapFlowNode[] = [
      {
        id: 'centre',
        type: 'centre',
        zIndex: 2,
        data: { node: centre, fields, hidden, onShowAll: () => setAllFields(true) },
        handles: centrePoints(fields),
        ...place({ x: -CENTRE.width / 2, y: -height / 2, width: CENTRE.width, height }),
      },
      {
        id: 'actions',
        type: 'actions',
        zIndex: 2,
        data: { node: centre, empty: cards.length === 0 },
        ...place({ x: -CENTRE.width / 2, y: height / 2 + 16, width: CENTRE.width, height: 60 }),
      },
    ]
    for (const side of ['in', 'out'] as const) {
      const own = cards.filter((item) => item.side === side && item.parent === null)
      if (own.length === 0) continue
      const top = Math.min(...cards.filter((item) => item.side === side).map((item) => item.y))
      nodes.push({
        id: `label:${side}`,
        type: 'label',
        data: { text: side === 'in' ? `Lead to ${name}` : `${name} leads to` },
        ...place({ x: own[0].x - card.width / 2, y: top - card.height / 2 - 40, width: card.width, height: 24 }),
      })
    }
    for (const item of cards) {
      nodes.push({
        id: item.path,
        type: 'object',
        zIndex: 2,
        data: { node: item.node, fields: touchedFields(item), onClick: () => onCentre(item.node.id) },
        handles: middlePoints(card),
        ...place({ x: item.x - card.width / 2, y: item.y - card.height / 2, ...card }),
      })
      if (item.more === 0) continue
      const outer = item.side === 'in' ? item.x - card.width / 2 - 56 : item.x + card.width / 2 + 12
      nodes.push({
        id: `more:${item.path}`,
        type: 'button',
        zIndex: 2,
        data: {
          text: item.open ? '−' : `+${item.more}`,
          title: `${item.open ? 'Hide' : 'Show'} ${item.more} more linked with ${nodeText(item.node)}`,
          open: item.open,
          onClick: () => toggle(item.path),
        },
        handles: middlePoints({ width: 44, height: 32 }),
        ...place({ x: outer, y: item.y - 16, width: 44, height: 32 }),
      })
    }
    for (const item of rest) {
      nodes.push({
        id: item.path,
        type: 'button',
        zIndex: 2,
        data: { text: `Show ${item.count} more`, title: `Show ${item.count} more`, onClick: () => toggle(item.path) },
        ...place({ x: item.x - card.width / 2, y: item.y - 16, width: card.width, height: 32 }),
      })
    }

    const edges = cards.flatMap((item) => {
      const inner = item.side === 'in' ? 'left' : 'right'
      const outer = item.side === 'in' ? 'right' : 'left'
      return item.edges.map((link) => {
        const outward = link.from !== item.node.id
        const field = item.parent === null ? (outward ? link.fromFields : link.toFields)[0] : undefined
        // Past the button that opened this branch, or it would cover the lines.
        const near = { node: item.parent ? `more:${item.parent}` : 'centre', side: inner, field } as const
        const far = { node: item.path, side: outer } as const
        return line(`${item.path}|${link.id}`, link, outward ? near : far, outward ? far : near)
      })
    })
    return { nodes, edges }
  }, [map, centre, columns, opened, allFields, onCentre])

  return (
    <div className="relative min-h-0 flex-1">
      <MapCanvas
        nodes={drawing.nodes}
        edges={drawing.edges}
        layout={drawing}
        onEdge={(item) => setEdgeId(item.id)}
        onClear={() => setEdgeId(null)}
      />
      {edge && (
        <div className="absolute right-4 top-4 w-80 rounded-lg border border-border bg-card">
          <EdgeDetails map={map} edge={edge} onPick={onCentre} onClose={() => setEdgeId(null)} />
        </div>
      )}
    </div>
  )
}
