import { nodeName, nodeText, type MapNode } from '@/lib/linkMap'
import { cn } from '@/lib/utils'

/** The object bright, a schema that is not public one step back. */
export function NodeName({ node, className }: { node: MapNode; className?: string }) {
  const { schema, name } = nodeName(node)
  return (
    <span className={cn('min-w-0 truncate font-mono text-[13px] text-foreground', className)} title={nodeText(node)}>
      {schema && <span className="text-muted-foreground">{schema}</span>}
      {name}
    </span>
  )
}
