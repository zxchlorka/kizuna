import { useCallback, useMemo, useState } from 'react'
import { groupLine, middlePoints, place, toggled, type MapFlowNode } from '@/components/map/flow'
import { MapCanvas } from '@/components/map/MapCanvas'
import { SelectionBar } from '@/components/map/SelectionBar'
import { findConnection } from '@/lib/databaseConnection'
import type { LinkMap } from '@/lib/linkMap'
import { groupLayout, type MapGroup } from '@/lib/linkMapGroups'
import { useConnectionStore } from '@/stores/connections'

interface GroupsViewProps {
  map: LinkMap
  groups: MapGroup[]
  /** Opens groups as layers. */
  onShow: (ids: string[]) => void
}

/** A large map at first sight: groups of objects, and how much links them. */
export function GroupsView({ map, groups, onShow }: GroupsViewProps) {
  const connections = useConnectionStore((state) => state.connections)
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set())
  const layout = useMemo(() => groupLayout(map, groups), [map, groups])
  const picked = layout.stars.map(({ group }) => group.id).filter((id) => marked.has(id))
  const clear = useCallback(() => setMarked(new Set()), [])

  const { nodes, edges } = useMemo(() => {
    const name = (id: string) => {
      const group = groups.find((item) => item.id === id)
      return group?.name ?? findConnection(connections, group?.connId)?.name ?? ''
    }
    const flowNodes = layout.stars.map((star): MapFlowNode => ({
      id: star.group.id,
      type: 'group',
      zIndex: 2,
      data: {
        star,
        marked: marked.has(star.group.id),
        onClick: (event) =>
          event.shiftKey ? setMarked((current) => toggled(current, star.group.id)) : onShow([star.group.id]),
      },
      handles: middlePoints(star.box),
      ...place(star.box),
    }))
    return {
      nodes: flowNodes,
      edges: layout.lines.map((line) => groupLine(line, name, () => onShow([line.from, line.to]))),
    }
  }, [layout, groups, connections, marked, onShow])

  return (
    <div className="relative min-h-0 flex-1">
      <MapCanvas
        nodes={nodes}
        edges={edges}
        layout={layout}
        onFrame={(ids) => setMarked((current) => new Set([...current, ...ids]))}
        onClear={clear}
      />
      {picked.length > 0 && (
        <SelectionBar
          text={picked.length === 1 ? '1 group selected' : `${picked.length} groups selected`}
          onShow={() => onShow(picked)}
          onClear={clear}
        />
      )}
    </div>
  )
}
