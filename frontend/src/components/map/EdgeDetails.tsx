import { useState } from 'react'
import { Pencil, X } from 'lucide-react'
import { CreateLinkDialog } from '@/components/links/CreateLinkDialog'
import { NodeIcon } from '@/components/map/NodeIcon'
import { NodeName } from '@/components/map/NodeName'
import { Button } from '@/components/ui/button'
import type { LinkMap, MapEdge } from '@/lib/linkMap'

interface EdgeDetailsProps {
  map: LinkMap
  edge: MapEdge
  onPick: (id: string) => void
  onClose: () => void
}

/** One line of the map: what it joins, by which fields, and where it comes from. */
export function EdgeDetails({ map, edge, onPick, onClose }: EdgeDetailsProps) {
  const [editing, setEditing] = useState(false)
  const end = (label: string, id: string, fields: string[]) => {
    const node = map.nodes.get(id)
    if (!node) return null
    return (
      <div className="border-t border-border py-3">
        <p className="mb-1 text-[11px] text-muted-foreground">{label}</p>
        <button type="button" onClick={() => onPick(id)} className="flex w-full items-center gap-2.5 text-left">
          <NodeIcon connId={node.connId} />
          <NodeName node={node} className="hover:underline" />
        </button>
        <p className="mt-0.5 break-all pl-[26px] font-mono text-[11px] text-muted-foreground">
          {fields.join(', ') || (node.kind === 'redis' ? 'whole key' : '')}
        </p>
      </div>
    )
  }

  return (
    <div className="p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-sm font-medium">{edge.link ? 'Link' : 'Foreign key'}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="rounded-sm p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      {end('From', edge.from, edge.fromFields)}
      {end('To', edge.to, edge.toFields)}
      {edge.link ? (
        <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setEditing(true)}>
          <Pencil className="h-3.5 w-3.5" />
          Edit link
        </Button>
      ) : (
        <p className="break-all border-t border-border pt-3 font-mono text-[11px] text-muted-foreground">{edge.key}</p>
      )}
      <CreateLinkDialog open={editing} onOpenChange={setEditing} editLink={editing ? edge.link : undefined} />
    </div>
  )
}
