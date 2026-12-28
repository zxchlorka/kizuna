import type { NodeProps } from '@xyflow/react'
import type { ActionsFlowNode } from '@/components/map/flow'
import { ObjectActions } from '@/components/map/ObjectActions'

export function ActionsNode({ data }: NodeProps<ActionsFlowNode>) {
  return (
    <div className="pointer-events-auto space-y-3">
      {data.empty && <p className="text-xs text-muted-foreground">Nothing is linked here yet.</p>}
      <ObjectActions node={data.node} />
    </div>
  )
}
