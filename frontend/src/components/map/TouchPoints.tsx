import { Handle, type NodeHandle } from '@xyflow/react'

const INVISIBLE = { width: 0, height: 0, minWidth: 0, minHeight: 0, border: 0, transform: 'none', opacity: 0 }

/**
 * The points of a node lines may touch. The library reads them from the page
 * once a node is drawn, whatever the node itself says.
 */
export function TouchPoints({ points }: { points: NodeHandle[] }) {
  return points.map(({ id, type, position, x, y }) => (
    <Handle
      key={`${type}:${id}`}
      id={id ?? undefined}
      type={type}
      position={position}
      isConnectable={false}
      className="pointer-events-none"
      style={{ ...INVISIBLE, left: x, right: 'auto', top: y }}
    />
  ))
}
