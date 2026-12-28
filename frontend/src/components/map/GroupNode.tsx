import { useViewport, type NodeProps } from '@xyflow/react'
import { middlePoints, type GroupFlowNode } from '@/components/map/flow'
import { NodeIcon } from '@/components/map/NodeIcon'
import { TouchPoints } from '@/components/map/TouchPoints'
import { connectionKind, type ConnectionKind } from '@/lib/connectionKind'
import { findConnection } from '@/lib/databaseConnection'
import { countText } from '@/lib/linkMapGroups'
import { cn } from '@/lib/utils'
import { useConnectionStore } from '@/stores/connections'

const COLOR: Record<ConnectionKind, string> = {
  postgres: 'text-blue-500 dark:text-blue-400',
  kafka: 'text-orange-500 dark:text-orange-400',
  redis: 'text-red-500 dark:text-red-400',
  dragonfly: 'text-violet-500 dark:text-violet-400',
}

/** A group as its objects around the most linked one, with its name under them. */
export function GroupNode({ data, width = 0, height = 0 }: NodeProps<GroupFlowNode>) {
  const { star, marked, onClick } = data
  const { group, radius, dots, lines, count } = star
  const connection = useConnectionStore((state) => findConnection(state.connections, group.connId))
  const name = group.name ?? connection?.name
  // Names shrink less than the map does, or a large one could not be read.
  const scale = Math.min(1.7, Math.max(1, 0.85 / useViewport().zoom))
  return (
    <>
      <button
        type="button"
        onClick={onClick}
        aria-pressed={marked}
        title={`${connection?.name}: ${name}, ${countText(group.kind, count)}`}
        className="group pointer-events-auto flex h-full w-full flex-col items-center rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <svg
          aria-hidden
          width={radius * 2}
          height={radius * 2}
          viewBox={`${-radius} ${-radius} ${radius * 2} ${radius * 2}`}
          className={cn('shrink-0', COLOR[connectionKind(connection ?? {})])}
        >
          <circle
            r={radius - 1}
            className={cn(
              'transition-[fill,stroke] duration-150',
              marked
                ? 'fill-amber-500/10 stroke-amber-500'
                : 'fill-muted/50 stroke-transparent group-hover:stroke-foreground/30'
            )}
          />
          {lines.map((line, index) => (
            <line key={index} {...line} stroke="currentColor" strokeWidth={0.75} opacity={0.4} />
          ))}
          {dots.map(({ id, x, y, size }) => (
            <circle key={id} cx={x} cy={y} r={size} fill="currentColor" opacity={size > 4 ? 1 : 0.75} />
          ))}
        </svg>
        {/* Its own background, so lines that leave the group do not cross the name. */}
        <span
          style={{ transform: `scale(${scale})` }}
          className="mt-1.5 flex max-w-full origin-top flex-col items-center rounded-md bg-background px-2 py-0.5"
        >
          <span className="flex max-w-full items-center gap-1.5 text-sm font-medium leading-5">
            <NodeIcon connId={group.connId} className="h-3.5 w-3.5" />
            <span className="truncate">{name}</span>
          </span>
          <span className="text-xs text-muted-foreground">{countText(group.kind, count)}</span>
        </span>
      </button>
      <TouchPoints points={middlePoints({ width, height })} />
    </>
  )
}
