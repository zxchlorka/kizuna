import { useEffect, type CSSProperties } from 'react'
import { Minus, Plus } from 'lucide-react'
import { Panel, ReactFlow, ReactFlowProvider, useReactFlow } from '@xyflow/react'
import '@xyflow/react/base.css'
import { ActionsNode } from '@/components/map/ActionsNode'
import { ButtonNode } from '@/components/map/ButtonNode'
import { CentreNode } from '@/components/map/CentreNode'
import type { MapFlowEdge, MapFlowNode } from '@/components/map/flow'
import { LabelNode } from '@/components/map/LabelNode'
import { ObjectNode } from '@/components/map/ObjectNode'
import { PanelNode } from '@/components/map/PanelNode'
import { RoutedEdge } from '@/components/map/RoutedEdge'
import type { MapEdge } from '@/lib/linkMap'

const NODE_TYPES = {
  object: ObjectNode,
  centre: CentreNode,
  panel: PanelNode,
  label: LabelNode,
  button: ButtonNode,
  actions: ActionsNode,
}
const EDGE_TYPES = { routed: RoutedEdge }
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
  onEdge: (edge: MapEdge) => void
  onOpenNode?: (id: string) => void
  onClear: () => void
}

function Canvas({ nodes, edges, layout, focus, onEdge, onOpenNode, onClear }: MapCanvasProps) {
  const { fitView, zoomIn, zoomOut, setCenter, getZoom, getNode } = useReactFlow()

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

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={NODE_TYPES}
      edgeTypes={EDGE_TYPES}
      onEdgeClick={(_, edge) => edge.data && onEdge(edge.data.edge)}
      onNodeDoubleClick={(_, node) => node.type === 'object' && onOpenNode?.(node.id)}
      onPaneClick={onClear}
      nodesDraggable={false}
      nodesConnectable={false}
      nodesFocusable={false}
      edgesFocusable={false}
      elementsSelectable={false}
      zoomOnDoubleClick={false}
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
