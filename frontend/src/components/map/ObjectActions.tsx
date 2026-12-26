import { useState } from 'react'
import { Link2 } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { CreateLinkDialog } from '@/components/links/CreateLinkDialog'
import { Button } from '@/components/ui/button'
import type { MapNode } from '@/lib/linkMap'
import { useLinkMapStore } from '@/stores/linkMap'
import { useWorkspaceStore } from '@/stores/workspace'

const OPEN = { postgres: 'Open table', kafka: 'Open topic', redis: 'Open keys' }
const NO_COLUMNS: string[] = []

/** What can be done with an object of the map: look inside, or link it further. */
export function ObjectActions({ node }: { node: MapNode }) {
  const navigate = useNavigate()
  const columns = useLinkMapStore((state) => state.columns[node.id])
  const readColumns = useLinkMapStore((state) => state.readColumns)
  const [linking, setLinking] = useState(false)

  const open = () => {
    const { openTab, openConnection, setKeyPattern } = useWorkspaceStore.getState()
    if (node.kind === 'postgres') openTab(node.connId, node.scope, 'table')
    if (node.kind === 'kafka') openTab(node.connId, node.scope, 'kafka_topic')
    openConnection(node.connId)
    // Keys have no object of their own to open: the tree shows those of the pattern.
    if (node.kind === 'redis') void setKeyPattern(node.connId, node.scope.replace(/\{[^{}]+\}/g, '*'))
    navigate(`/connections/${node.connId}`)
  }
  const addLink = () => {
    if (node.kind === 'postgres' && !columns) void readColumns(node.id, node.connId, node.scope)
    setLinking(true)
  }

  return (
    <div className="flex items-center gap-2">
      <Button size="sm" variant="outline" onClick={open}>
        {OPEN[node.kind]}
      </Button>
      <Button size="sm" variant="outline" className="gap-1.5" onClick={addLink}>
        <Link2 className="h-3.5 w-3.5" />
        Add link
      </Button>
      <CreateLinkDialog
        open={linking}
        onOpenChange={setLinking}
        sourceConnId={node.connId}
        sourceKind={node.kind}
        sourceScope={node.scope}
        sourceFieldOptions={columns?.map((column) => column.name) ?? NO_COLUMNS}
        initialExtract="key_capture"
      />
    </div>
  )
}
