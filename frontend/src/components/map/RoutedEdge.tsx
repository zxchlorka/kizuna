import { BaseEdge, type EdgeProps } from '@xyflow/react'
import type { MapFlowEdge } from '@/components/map/flow'

/** A line that runs level past the objects it is not linked with, and bends only between them. */
export function RoutedEdge({
  sourceX,
  sourceY,
  targetX,
  targetY,
  data,
  style,
  markerEnd,
  interactionWidth,
}: EdgeProps<MapFlowEdge>) {
  const passes = data?.passes ?? []
  const steps =
    sourceX <= targetX
      ? passes.map(({ x1, x2, y }) => ({ from: x1, to: x2, y }))
      : [...passes].reverse().map(({ x1, x2, y }) => ({ from: x2, to: x1, y }))
  let path = `M${sourceX},${sourceY}`
  let x = sourceX
  let y = sourceY
  for (const step of [...steps, { from: targetX, to: targetX, y: targetY }]) {
    const bend = (x + step.from) / 2
    path += ` C${bend},${y} ${bend},${step.y} ${step.from},${step.y} L${step.to},${step.y}`
    x = step.to
    y = step.y
  }
  return <BaseEdge path={path} style={style} markerEnd={markerEnd} interactionWidth={interactionWidth} />
}
