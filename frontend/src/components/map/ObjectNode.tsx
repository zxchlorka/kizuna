import type { NodeProps } from '@xyflow/react'
import { middlePoints, type ObjectFlowNode } from '@/components/map/flow'
import { NodeIcon } from '@/components/map/NodeIcon'
import { NodeName } from '@/components/map/NodeName'
import { TouchPoints } from '@/components/map/TouchPoints'
import { cn } from '@/lib/utils'

export function ObjectNode({ data, width = 0, height = 0 }: NodeProps<ObjectFlowNode>) {
  const { node, fields, selected, marked, dimmed, outside, onClick } = data
  return (
    <>
      <button
        type="button"
        onClick={onClick}
        aria-pressed={selected || marked}
        className={cn(
          'pointer-events-auto flex h-full w-full items-center gap-2.5 rounded-[10px] border bg-background px-3 text-left transition-[opacity,border-color,background-color] duration-150',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          selected ? 'border-amber-500 !bg-amber-50 dark:!bg-[#2b2313]' : 'border-border hover:border-foreground/30',
          marked && 'border-amber-500 ring-1 ring-amber-500',
          dimmed && !marked && 'opacity-40'
        )}
      >
        <NodeIcon connId={node.connId} />
        <span className="flex min-w-0 flex-col">
          <NodeName node={node} className="leading-5" />
          {fields && (
            <span className="truncate font-mono text-[11px] leading-4 text-muted-foreground" title={fields}>
              {fields}
            </span>
          )}
        </span>
        {!!outside && (
          <span
            className="ml-auto shrink-0 text-[11px] tabular-nums text-muted-foreground"
            title={`Linked with ${outside} more outside this view`}
          >
            +{outside}
          </span>
        )}
      </button>
      <TouchPoints points={middlePoints({ width, height })} />
    </>
  )
}
