import { useMemo, useState } from 'react'
import { line, place, middlePoints, type MapFlowNode } from '@/components/map/flow'
import { MapAside } from '@/components/map/MapAside'
import { MapCanvas } from '@/components/map/MapCanvas'
import { neighbours, type LinkMap, type MapEdge } from '@/lib/linkMap'
import { layerLayout, LINE_UP } from '@/lib/linkMapLayout'

interface LayersViewProps {
  map: LinkMap
  onCentre: (id: string) => void
}

/** Every linked object, one panel for every connection. */
export function LayersView({ map, onCentre }: LayersViewProps) {
  const [picked, setPicked] = useState<{ node?: string; edge?: string }>({})
  const [focus, setFocus] = useState<{ id: string } | null>(null)
  const layout = useMemo(() => layerLayout(map), [map])
  const node = picked.node ? map.nodes.get(picked.node) : undefined
  const edge = picked.edge ? map.edges.find((item) => item.id === picked.edge) : undefined

  const { nodes, edges } = useMemo(() => {
    const lit = (item: MapEdge) => (node ? item.from === node.id || item.to === node.id : item === edge)
    const busy = !!node || !!edge
    const near = new Set(
      node
        ? [node.id, ...neighbours(map, node.id).map((item) => item.node.id)]
        : edge
          ? [edge.from, edge.to]
          : map.nodes.keys()
    )
    const flowNodes: MapFlowNode[] = [
      ...layout.panels.map((panel): MapFlowNode => ({
        id: `panel:${panel.connId}`,
        type: 'panel',
        zIndex: -1,
        data: { connId: panel.connId },
        ...place(panel),
      })),
      ...[...layout.boxes].flatMap(([id, box]): MapFlowNode[] => {
        const own = map.nodes.get(id)
        if (!own) return []
        return [
          {
            id,
            type: 'object',
            zIndex: 2,
            data: {
              node: own,
              selected: id === node?.id,
              dimmed: !near.has(id),
              onClick: () => setPicked({ node: id }),
            },
            handles: middlePoints(box),
            ...place(box),
          },
        ]
      }),
    ]
    const flowEdges = map.edges.flatMap((item, index) => {
      const from = layout.boxes.get(item.from)
      const to = layout.boxes.get(item.to)
      if (!from || !to || item.from === item.to) return []
      const sides = from.x < to.x ? (['right', 'left'] as const) : (['left', from.x > to.x ? 'right' : 'left'] as const)
      return [
        line(
          item.id,
          item,
          { node: item.from, side: sides[0] },
          { node: item.to, side: sides[1] },
          {
            strong: busy && lit(item),
            dimmed: busy && !lit(item),
            lane: index,
            passes: layout.routes.get(item.id),
            quiet: map.nodes.size > LINE_UP,
          }
        ),
      ]
    })
    return { nodes: flowNodes, edges: flowEdges }
  }, [map, layout, node, edge])

  return (
    <div className="flex min-h-0 flex-1">
      <div className="relative min-w-0 flex-1">
        <MapCanvas
          nodes={nodes}
          edges={edges}
          layout={layout}
          focus={focus}
          onEdge={(item) => setPicked({ edge: item.id })}
          onOpenNode={onCentre}
          onClear={() => setPicked({})}
        />
      </div>
      <aside className="w-80 shrink-0 overflow-y-auto border-l border-border">
        <MapAside
          map={map}
          node={node}
          edge={edge}
          onCentre={onCentre}
          onEdge={(item) => setPicked({ edge: item.id })}
          onPick={(id) => {
            setPicked({ node: id })
            setFocus({ id })
          }}
        />
      </aside>
    </div>
  )
}
