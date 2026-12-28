import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from 'react'
import { Minus, Plus } from 'lucide-react'
import { Panel, ReactFlow, ReactFlowProvider, useReactFlow } from '@xyflow/react'
import '@xyflow/react/base.css'
import { ActionsNode } from '@/components/map/ActionsNode'
import { ButtonNode } from '@/components/map/ButtonNode'
import { CentreNode } from '@/components/map/CentreNode'
import type { MapFlowEdge, MapFlowNode } from '@/components/map/flow'
import { GroupEdge } from '@/components/map/GroupEdge'
import { GroupNode } from '@/components/map/GroupNode'
import { LabelNode } from '@/components/map/LabelNode'
import { ObjectNode } from '@/components/map/ObjectNode'
import { PanelNode } from '@/components/map/PanelNode'
import { RoutedEdge } from '@/components/map/RoutedEdge'
import type { MapEdge } from '@/lib/linkMap'

const NODE_TYPES = {
  object: ObjectNode,
  group: GroupNode,
  centre: CentreNode,
  panel: PanelNode,
  label: LabelNode,
  button: ButtonNode,
  actions: ActionsNode,
}
const EDGE_TYPES = { routed: RoutedEdge, group: GroupEdge }
const FIT = { padding: '4%', maxZoom: 1 } as const
const CLEAR = {
  background: 'transparent',
  '--xy-attribution-background-color': 'transparent',
} as CSSProperties
const ZOOM_CLASS =
  'flex h-8 min-w-8 items-center justify-center rounded-md border border-border bg-background px-2 text-xs text-muted-foreground transition-colors duration-150 hover:bg-secondary hover:text-foreground'

interface MapCanvasProps {
  nodes: MapFlowNode[]
  edges: MapFlowEdge[]
  /** Changes when objects moved, and the view has to take them all in again. */
  layout: unknown
  /** Brought to the middle, when it was picked outside the drawing. */
  focus?: { id: string } | null
  onEdge?: (edge: MapEdge) => void
  onOpenNode?: (id: string) => void
  /** Objects and groups inside a frame drawn with Shift. */
  onFrame?: (ids: string[]) => void
  onClear: () => void
}

interface Frame {
  x1: number
  y1: number
  x2: number
  y2: number
}

// Less than this is a click with Shift, not a frame.
const FRAME_STARTS = 5

function Canvas({ nodes, edges, layout, focus, onEdge, onOpenNode, onFrame, onClear }: MapCanvasProps) {
  const { fitView, zoomIn, zoomOut, setCenter, getZoom, getNode, screenToFlowPosition } = useReactFlow()
  const [frame, setFrame] = useState<Frame | null>(null)
  const framed = useRef(false)

  useEffect(() => {
    void fitView(FIT)
  }, [layout, fitView])
  useEffect(() => {
    const node = focus && getNode(focus.id)
    if (!node) return
    const x = node.position.x + (node.width ?? 0) / 2
    const y = node.position.y + (node.height ?? 0) / 2
    void setCenter(x, y, { zoom: Math.max(getZoom(), 0.8), duration: 200 })
  }, [focus, getNode, getZoom, setCenter])

  // The library would move the map, so with Shift held it does not hear of the press.
  const press = (event: PointerEvent) => {
    framed.current = false
    if (!onFrame || !event.shiftKey || event.button !== 0) return
    event.stopPropagation()
    const from = { x: event.clientX, y: event.clientY }
    const area = event.currentTarget.getBoundingClientRect()
    const move = (next: globalThis.PointerEvent) => {
      if (!framed.current && Math.hypot(next.clientX - from.x, next.clientY - from.y) < FRAME_STARTS) return
      framed.current = true
      setFrame({
        x1: Math.min(from.x, next.clientX) - area.left,
        y1: Math.min(from.y, next.clientY) - area.top,
        x2: Math.max(from.x, next.clientX) - area.left,
        y2: Math.max(from.y, next.clientY) - area.top,
      })
    }
    const stop = (next: globalThis.PointerEvent) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
      setFrame(null)
      if (!framed.current || next.type === 'pointercancel') return
      const [one, other] = [from, { x: next.clientX, y: next.clientY }].map((point) => screenToFlowPosition(point))
      const inside = nodes.filter(
        ({ type, position: { x, y }, width = 0, height = 0 }) =>
          (type === 'object' || type === 'group') &&
          x < Math.max(one.x, other.x) &&
          x + width > Math.min(one.x, other.x) &&
          y < Math.max(one.y, other.y) &&
          y + height > Math.min(one.y, other.y)
      )
      onFrame(inside.map((node) => node.id))
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
  }
  const ignored = (event: MouseEvent) => onFrame && event.shiftKey && event.button === 0

  return (
    <div
      className="relative h-full w-full"
      onPointerDownCapture={press}
      onMouseDownCapture={(event) => {
        if (!ignored(event)) return
        event.stopPropagation()
        event.preventDefault()
      }}
      // Letting the button go after a frame is not a click on what is under it.
      onClickCapture={(event) => {
        if (!framed.current) return
        framed.current = false
        event.stopPropagation()
      }}
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        onEdgeClick={(_, edge) => (edge.data?.edge ? onEdge?.(edge.data.edge) : edge.data?.onClick?.())}
        onNodeDoubleClick={(_, node) => node.type === 'object' && onOpenNode?.(node.id)}
        onPaneClick={onClear}
        nodesDraggable={false}
        nodesConnectable={false}
        nodesFocusable={false}
        edgesFocusable={false}
        elementsSelectable={false}
        zoomOnDoubleClick={false}
        selectionKeyCode={null}
        deleteKeyCode={null}
        minZoom={0.1}
        maxZoom={1.6}
        attributionPosition="bottom-left"
        className="[&_.react-flow__attribution_a]:!text-muted-foreground"
        style={CLEAR}
      >
        <Panel position="bottom-right" className="flex gap-1">
          <button type="button" className={ZOOM_CLASS} onClick={() => void zoomOut()} aria-label="Zoom out">
            <Minus className="h-3.5 w-3.5" />
          </button>
          <button type="button" className={ZOOM_CLASS} onClick={() => void fitView({ ...FIT, duration: 200 })}>
            Fit
          </button>
          <button type="button" className={ZOOM_CLASS} onClick={() => void zoomIn()} aria-label="Zoom in">
            <Plus className="h-3.5 w-3.5" />
          </button>
        </Panel>
      </ReactFlow>
      {frame && (
        <div
          className="pointer-events-none absolute rounded-sm border border-amber-500 bg-amber-500/10"
          style={{ left: frame.x1, top: frame.y1, width: frame.x2 - frame.x1, height: frame.y2 - frame.y1 }}
        />
      )}
    </div>
  )
}

/** Pan, zoom and lines. What stands where is decided by the caller. */
export function MapCanvas(props: MapCanvasProps) {
  return (
    <ReactFlowProvider>
      <Canvas {...props} />
    </ReactFlowProvider>
  )
}
