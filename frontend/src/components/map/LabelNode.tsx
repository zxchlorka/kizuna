import type { NodeProps } from '@xyflow/react'
import type { LabelFlowNode } from '@/components/map/flow'

export function LabelNode({ data }: NodeProps<LabelFlowNode>) {
  return (
    <span className="block truncate text-sm font-medium" title={data.text}>
      {data.text}
    </span>
  )
}
