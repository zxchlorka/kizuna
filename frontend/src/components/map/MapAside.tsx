import { EdgeDetails } from '@/components/map/EdgeDetails'
import { NodeIcon } from '@/components/map/NodeIcon'
import { NodeName } from '@/components/map/NodeName'
import { ObjectActions } from '@/components/map/ObjectActions'
import { Button } from '@/components/ui/button'
import { findConnection } from '@/lib/databaseConnection'
import { neighbours, type LinkMap, type MapEdge, type MapNode } from '@/lib/linkMap'
import { cn } from '@/lib/utils'
import { useConnectionStore } from '@/stores/connections'

interface MapAsideProps {
  map: LinkMap
  node?: MapNode
  edge?: MapEdge
  onCentre: (id: string) => void
  onPick: (id: string) => void
  onEdge: (edge: MapEdge) => void
}

/** What was clicked on the map, with everything it is linked to. */
export function MapAside({ map, node, edge, onCentre, onPick, onEdge }: MapAsideProps) {
  const connection = useConnectionStore((state) => findConnection(state.connections, node?.connId))
  if (edge) return <EdgeDetails key={edge.id} map={map} edge={edge} onPick={onPick} onClose={() => onPick(edge.from)} />
  if (!node) {
    return (
      <p className="p-4 text-xs leading-5 text-muted-foreground">
        Click an object or a line to see its links. Double-click an object to put it in the centre with its fields.
      </p>
    )
  }

  const linked = neighbours(map, node.id)
  return (
    <div className="p-4">
      <h2 className="flex items-center gap-2.5">
        <NodeIcon connId={node.connId} />
        <NodeName node={node} className="text-sm font-medium" />
      </h2>
      <p className="mb-4 mt-1 text-xs text-muted-foreground">
        {connection?.name}, linked with {linked.length} {linked.length === 1 ? 'object' : 'objects'}
      </p>
      <Button size="sm" className="mb-2 w-full" onClick={() => onCentre(node.id)}>
        Show around it
      </Button>
      <ObjectActions key={node.id} node={node} />
      <ul className="mt-4">
        {linked.flatMap((item) =>
          item.edges.map((own) => (
            <li key={own.id} className="flex items-center gap-2 border-t border-border">
              <button
                type="button"
                onClick={() => onPick(item.node.id)}
                className="group flex min-w-0 flex-1 items-center gap-2.5 py-2.5 text-left"
              >
                <NodeIcon connId={item.node.connId} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <NodeName node={item.node} className="group-hover:underline" />
                  <span className="truncate font-mono text-[11px] text-muted-foreground">
                    {[own.fromFields.join(', '), own.toFields.join(', ') || 'whole key'].join(' → ')}
                  </span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => onEdge(own)}
                title={own.link ? 'Show this link' : 'Show this foreign key'}
                className={cn(
                  'rounded-sm px-1 py-0.5 text-xs hover:underline',
                  own.link ? 'text-amber-600 dark:text-amber-500' : 'text-muted-foreground'
                )}
              >
                {own.link ? 'Link' : 'Key'}
              </button>
            </li>
          ))
        )}
      </ul>
    </div>
  )
}
