import type { NodeProps } from '@xyflow/react'
import { middlePoints, type ButtonFlowNode } from '@/components/map/flow'
import { TouchPoints } from '@/components/map/TouchPoints'
import { cn } from '@/lib/utils'

/** Opens more of the map: the neighbours of a neighbour, or the rest of a list. */
export function ButtonNode({ data, width = 0, height = 0 }: NodeProps<ButtonFlowNode>) {
  return (
    <>
      <button
        type="button"
        onClick={data.onClick}
        title={data.title}
        aria-label={data.title}
        aria-expanded={data.open}
        className={cn(
          'pointer-events-auto flex h-full w-full items-center justify-center rounded-md border border-border bg-background text-xs tabular-nums text-muted-foreground transition-colors duration-150',
          'hover:border-foreground/30 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          data.open && 'bg-secondary text-foreground'
        )}
      >
        {data.text}
      </button>
      <TouchPoints points={middlePoints({ width, height })} />
    </>
  )
}
