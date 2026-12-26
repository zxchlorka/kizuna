import type { NodeProps } from '@xyflow/react'
import type { PanelFlowNode } from '@/components/map/flow'
import { NodeIcon } from '@/components/map/NodeIcon'
import { findConnection } from '@/lib/databaseConnection'
import { useConnectionStore } from '@/stores/connections'

/** The field a connection's objects stand on. */
export function PanelNode({ data }: NodeProps<PanelFlowNode>) {
  const name = useConnectionStore((state) => findConnection(state.connections, data.connId)?.name)
  return (
    <div className="h-full w-full rounded-lg bg-muted/60">
      <div className="flex h-14 items-center gap-2.5 px-6">
        <NodeIcon connId={data.connId} />
        <span className="truncate text-sm font-medium" title={name}>
          {name}
        </span>
      </div>
    </div>
  )
}
