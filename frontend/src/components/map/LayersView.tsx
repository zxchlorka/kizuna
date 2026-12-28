import { useCallback, useMemo, useState } from 'react'
import { line, middlePoints, place, toggled, type MapFlowNode } from '@/components/map/flow'
import { MapAside } from '@/components/map/MapAside'
import { MapCanvas } from '@/components/map/MapCanvas'
import { SelectionBar } from '@/components/map/SelectionBar'
import { neighbours, type LinkMap, type MapEdge } from '@/lib/linkMap'
import { layerLayout, LINE_UP } from '@/lib/linkMapLayout'

interface LayersViewProps {
  map: LinkMap
  /** The same map with what this view leaves out. */
  whole: LinkMap
  onCentre: (id: string) => void
  onShow: (ids: string[]) => void
}

/** Every linked object, one panel for every connection. */
export function LayersView({ map, whole, onCentre, onShow }: LayersViewProps) {
  const [picked, setPicked] = useState<{ node?: string; edge?: string }>({})
  const [focus, setFocus] = useState<{ id: string } | null>(null)
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set())
  const clearMarked = useCallback(() => setMarked(new Set()), [])
  const chosen = [...marked].filter((id) => map.nodes.has(id))
  const layout = useMemo(() => layerLayout(map), [map])
  const node = picked.node ? map.nodes.get(picked.node) : undefined
  const edge = picked.edge ? whole.edges.find((item) => item.id === picked.edge) : undefined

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
    const outside = new Map<string, Set<string>>()
    if (whole.nodes.size > map.nodes.size) {
      for (const { from, to } of whole.edges) {
        for (const [own, other] of [
          [from, to],
          [to, from],
        ]) {
          if (map.nodes.has(own) && !map.nodes.has(other)) outside.set(own, (outside.get(own) ?? new Set()).add(other))
        }
      }
    }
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
              marked: marked.has(id),
              outside: outside.get(id)?.size,
              onClick: (event) =>
                event.shiftKey ? setMarked((current) => toggled(current, id)) : setPicked({ node: id }),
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
  }, [map, whole, layout, node, edge, marked])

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
          onFrame={(ids) => setMarked((current) => new Set([...current, ...ids]))}
          onClear={() => {
            setPicked({})
            clearMarked()
          }}
        />
        {chosen.length > 0 && (
          <SelectionBar
            text={chosen.length === 1 ? '1 object selected' : `${chosen.length} objects selected`}
            onShow={() => onShow(chosen)}
            onClear={clearMarked}
          />
        )}
      </div>
      <aside className="w-80 shrink-0 overflow-y-auto border-l border-border">
        <MapAside
          map={map}
          whole={whole}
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
