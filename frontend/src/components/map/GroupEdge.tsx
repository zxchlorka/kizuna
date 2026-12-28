import { BaseEdge, type EdgeProps } from '@xyflow/react'
import type { MapFlowEdge } from '@/components/map/flow'

const CORNER = 28

/** A line between two groups, straight or round the corners of what stands in the way. */
export function GroupEdge({ data, style, interactionWidth }: EdgeProps<MapFlowEdge>) {
  const points = data?.points ?? []
  if (points.length < 2) return null
  let path = `M${points[0].x},${points[0].y}`
  for (let index = 1; index < points.length - 1; index += 1) {
    const at = points[index]
    // Up to the corner and away from it, along both of its sides.
    const [near, far] = [points[index - 1], points[index + 1]].map((other) => {
      const length = Math.hypot(other.x - at.x, other.y - at.y)
      const part = Math.min(CORNER, length / 2) / Math.max(1, length)
      return { x: at.x + (other.x - at.x) * part, y: at.y + (other.y - at.y) * part }
    })
    path += ` L${near.x},${near.y} Q${at.x},${at.y} ${far.x},${far.y}`
  }
  const last = points[points.length - 1]
  return <BaseEdge path={`${path} L${last.x},${last.y}`} style={style} interactionWidth={interactionWidth} />
}
