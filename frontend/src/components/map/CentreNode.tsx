import type { NodeProps } from '@xyflow/react'
import { CENTRE, centrePoints, type CentreFlowNode } from '@/components/map/flow'
import { NodeIcon } from '@/components/map/NodeIcon'
import { NodeName } from '@/components/map/NodeName'
import { TouchPoints } from '@/components/map/TouchPoints'
import { cn } from '@/lib/utils'

export function CentreNode({ data }: NodeProps<CentreFlowNode>) {
  const { node, fields, hidden, onShowAll } = data
  return (
    <>
      <div className="pointer-events-auto h-full w-full overflow-hidden rounded-[10px] border border-amber-500 bg-card">
        <div className="flex items-center gap-2.5 px-3" style={{ height: CENTRE.head }}>
          <NodeIcon connId={node.connId} />
          <NodeName node={node} className="font-medium" />
        </div>
        {(fields.length > 0 || hidden > 0) && (
          <div className="border-t border-border" style={{ paddingTop: CENTRE.pad - 1 }}>
            {fields.map((field) => (
              <div
                key={field.name}
                className="flex items-center justify-between gap-4 px-3 font-mono text-xs"
                style={{ height: CENTRE.row }}
              >
                <span
                  className={cn('min-w-0 truncate', field.linked ? 'text-foreground' : 'text-muted-foreground')}
                  title={field.name}
                >
                  {field.name}
                </span>
                <span
                  className="max-w-[55%] shrink-0 truncate font-sans text-[11px] text-muted-foreground"
                  title={field.note}
                >
                  {field.note}
                </span>
              </div>
            ))}
            {hidden > 0 && (
              <button
                type="button"
                onClick={onShowAll}
                className="flex w-full items-center px-3 text-xs text-muted-foreground hover:text-foreground"
                style={{ height: CENTRE.row }}
              >
                Show {hidden} more {hidden === 1 ? 'field' : 'fields'}
              </button>
            )}
          </div>
        )}
      </div>
      <TouchPoints points={centrePoints(fields)} />
    </>
  )
}
