import { neighbours, nodeText, type LinkMap, type MapNeighbour, type MapNode } from '@/lib/linkMap'
import type { LinkKind } from '@/types/api'

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

export interface LayerPanel extends Box {
  connId: string
  kind: LinkKind
}

const NODE = { width: 208, height: 44 }
const ROW = 64
const COLUMN = NODE.width + 60
const PAD = 24
const HEAD = 56
const PANEL_GAP = { x: 96, y: 40 }
const BLOCK_GAP = 64
// Between two lines that run side by side.
const LANE = 6
// Above this many objects a column is packed instead of lined up with its links.
export const LINE_UP = 40
const SWEEPS = 6

/**
 * How many steps of foreign keys lead away from each table: a table stands left
 * of the ones it points to. A key that closes a circle is not counted.
 */
function keyDepth(ids: string[], targets: Map<string, string[]>): Map<string, number> {
  const depth = new Map<string, number>()
  const walking = new Set<string>()
  const visit = (id: string): number => {
    const known = depth.get(id)
    if (known !== undefined) return known
    walking.add(id)
    const next = (targets.get(id) ?? []).filter((target) => !walking.has(target)).map((target) => visit(target) + 1)
    walking.delete(id)
    const value = Math.max(0, ...next)
    depth.set(id, value)
    return value
  }
  ids.forEach(visit)
  return depth
}

/** The columns of one connection, left to right. */
function panelColumns(map: LinkMap, nodes: MapNode[]): string[][] {
  const ids = nodes.map((node) => node.id)
  const own = new Set(ids)
  const targets = new Map<string, string[]>()
  for (const edge of map.edges) {
    if (edge.from !== edge.to && own.has(edge.from) && own.has(edge.to)) {
      targets.set(edge.from, [...(targets.get(edge.from) ?? []), edge.to])
    }
  }
  const depth = keyDepth(ids, targets)
  // About as wide as it is tall on a screen, however many tables there are.
  const rows = Math.max(10, Math.ceil(Math.sqrt(ids.length * 2.9)))
  const levels: string[][] = []
  for (let level = Math.max(0, ...depth.values()); level >= 0; level -= 1) {
    levels.push(ids.filter((id) => depth.get(id) === level))
  }
  // A long chain of keys would stretch a few tables over the whole screen: the
  // two smallest neighbouring levels share a column until the panel is compact.
  const most = Math.max(2, Math.ceil(Math.sqrt(ids.length) * 0.8))
  while (levels.length > most) {
    const sizes = levels.slice(1).map((level, index) => level.length + levels[index].length)
    const at = sizes.indexOf(Math.min(...sizes))
    levels.splice(at, 2, [...levels[at], ...levels[at + 1]])
  }
  const columns: string[][] = []
  for (const column of levels) {
    for (let start = 0; start < column.length; start += rows) columns.push(column.slice(start, start + rows))
  }
  return columns
}

/** A stretch a line runs level, between the objects it has nothing to do with. */
export interface Pass {
  x1: number
  x2: number
  y: number
}

interface Panel {
  connId: string
  kind: LinkKind
  columns: string[][]
}

interface Block {
  panels: LayerPanel[]
  boxes: Map<string, Box>
  routes: Map<string, Pass[]>
}

const KINDS: LinkKind[] = ['kafka', 'postgres', 'redis']
const middle = (box: Box) => box.y + box.height / 2
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length

/** Connections that links join, directly or through others. Every group is drawn apart. */
function linkedGroups(map: LinkMap): LinkMap[] {
  const groups: Set<string>[] = []
  const join = (ids: string[]) => {
    const joined = new Set(ids)
    for (let index = groups.length - 1; index >= 0; index -= 1) {
      if (!ids.some((id) => groups[index].has(id))) continue
      groups[index].forEach((id) => joined.add(id))
      groups.splice(index, 1)
    }
    groups.push(joined)
  }
  const connection = (id: string) => map.nodes.get(id)?.connId ?? ''
  // Selected objects may have no lines between them.
  for (const node of map.nodes.values()) join([node.connId])
  for (const { from, to } of map.edges) join([connection(from), connection(to)])
  return groups.map((group) => ({
    nodes: new Map([...map.nodes].filter(([, node]) => group.has(node.connId))),
    edges: map.edges.filter((edge) => group.has(connection(edge.from))),
  }))
}

/** Kafka, Postgres and Redis side by side, one panel for every connection of a group. */
function groupLayout(map: LinkMap): Block {
  const panels: Panel[] = []
  for (const kind of KINDS) {
    const byConnection = new Map<string, MapNode[]>()
    for (const node of map.nodes.values()) {
      if (node.kind === kind) byConnection.set(node.connId, [...(byConnection.get(node.connId) ?? []), node])
    }
    for (const [connId, nodes] of byConnection) {
      nodes.sort((left, right) => nodeText(left).localeCompare(nodeText(right)))
      panels.push({ connId, kind, columns: panelColumns(map, nodes) })
    }
  }

  const linked = new Map<string, string[]>()
  for (const { from, to } of map.edges) {
    linked.set(from, [...(linked.get(from) ?? []), to])
    linked.set(to, [...(linked.get(to) ?? []), from])
  }
  const lineUp = map.nodes.size <= LINE_UP
  let boxes = new Map<string, Box>()
  let placed: LayerPanel[] = []

  for (let sweep = 0; sweep < SWEEPS; sweep += 1) {
    const before = boxes
    boxes = new Map()
    placed = []
    // Beside what it is linked with: fewer lines cross, and they are shorter.
    const wanted = (id: string) => {
      const at = (linked.get(id) ?? []).flatMap((other) => before.get(other)?.y ?? [])
      return at.length > 0 ? mean(at) : (before.get(id)?.y ?? 0)
    }
    let x = 0
    for (const kind of KINDS) {
      const stack = panels.filter((item) => item.kind === kind)
      if (stack.length === 0) continue
      const height = new Map(stack.map((panel) => [panel, mean(panel.columns.flat().map(wanted))]))
      if (sweep > 0) stack.sort((left, right) => (height.get(left) ?? 0) - (height.get(right) ?? 0))
      let free = 0
      let widest = 0
      for (const panel of stack) {
        const first = free + HEAD
        let top = Infinity
        let bottom = 0
        panel.columns.forEach((column, index) => {
          if (sweep > 0) column.sort((left, right) => wanted(left) - wanted(right))
          const rows = column.map((_, row) => first + row * ROW)
          if (lineUp && sweep > 0) {
            for (let pass = 0; pass < 2; pass += 1) {
              const shift = pass === 0 ? 0 : mean(column.map((id, row) => wanted(id) - rows[row]))
              column.forEach((id, row) => {
                const at = (pass === 0 ? wanted(id) : rows[row]) + shift
                rows[row] = Math.max(row === 0 ? first : rows[row - 1] + ROW, at)
              })
            }
          }
          column.forEach((id, row) => boxes.set(id, { x: x + PAD + index * COLUMN, y: rows[row], ...NODE }))
          top = Math.min(top, rows[0] - HEAD)
          bottom = Math.max(bottom, rows[rows.length - 1] + NODE.height + PAD)
        })
        const width = PAD * 2 + (panel.columns.length - 1) * COLUMN + NODE.width
        placed.push({ connId: panel.connId, kind, x, y: top, width, height: bottom - top })
        free = bottom + PANEL_GAP.y
        widest = Math.max(widest, width)
      }
      x += widest + PANEL_GAP.x
    }
  }
  return { panels: placed, boxes, routes: groupRoutes(map, panels, placed, boxes) }
}

/**
 * How lines get past what they are not linked with: above, below or between the
 * panels of other databases, and between the tables of their own.
 */
function groupRoutes(map: LinkMap, panels: Panel[], placed: LayerPanel[], boxes: Map<string, Box>) {
  const lanes = new Map<string, string[]>()
  // The free height nearest to the wanted one. Lines of different objects that
  // are pushed to one edge run beside each other, not over each other.
  const free = (blocks: Box[], y: number, margin: number, place: string, owner: string): number => {
    const sorted = [...blocks].sort((left, right) => left.y - right.y)
    const gaps = [...sorted, null].map((block, index) => ({
      from: index === 0 ? -Infinity : sorted[index - 1].y + sorted[index - 1].height + margin,
      to: block ? block.y - margin : Infinity,
    }))
    const near = (gap: { from: number; to: number }) => Math.min(Math.max(y, gap.from), gap.to)
    const gap = gaps
      .filter(({ from, to }) => from <= to)
      .reduce((best, item) => (Math.abs(near(item) - y) < Math.abs(near(best) - y) ? item : best))
    const at = near(gap)
    if (at === y) return y
    const key = `${place}:${at}`
    const owners = lanes.get(key) ?? []
    if (!owners.includes(owner)) lanes.set(key, [...owners, owner])
    const lane = (owners.includes(owner) ? owners.indexOf(owner) : owners.length) * LANE
    return at === gap.from ? Math.min(at + lane, gap.to) : Math.max(at - lane, gap.from)
  }
  const panelOf = (id: string) => panels.findIndex((panel) => panel.columns.some((column) => column.includes(id)))
  const kindBox = (kind: LinkKind) => {
    const stack = placed.filter((panel) => panel.kind === kind)
    return { stack, x1: stack[0]?.x ?? 0, x2: Math.max(...stack.map((panel) => panel.x + panel.width)) }
  }

  const routes = new Map<string, Pass[]>()
  for (const edge of map.edges) {
    const ends = [edge.from, edge.to].flatMap((id) => {
      const box = boxes.get(id)
      return box ? [{ id, box, panel: panels[panelOf(id)] }] : []
    })
    const [left, right] = ends.sort((one, other) => one.box.x - other.box.x)
    if (!left || !right || left.box.x === right.box.x) continue
    // ponytail: a line between two databases of one kind goes straight; give it passes when such links appear.
    if (left.panel !== right.panel && left.panel.kind === right.panel.kind) continue

    const passes: Pass[] = []
    const start = left.box.x + NODE.width
    const slope = (middle(right.box) - middle(left.box)) / (right.box.x - start)
    const line = (x: number) => middle(left.box) + slope * (x - start)
    const pastTables = (panel: Panel, from: number, to: number) => {
      for (const column of panel.columns) {
        const cards = column.flatMap((id) => boxes.get(id) ?? [])
        const x = cards[0].x
        if (x <= from || x >= to) continue
        const place = `${panel.connId}:${x}`
        const y = free(cards, line(x + NODE.width / 2), 7, place, edge.from)
        passes.push({ x1: x - 6, x2: x + NODE.width + 6, y })
      }
    }
    pastTables(left.panel, left.box.x, right.box.x)
    if (left.panel !== right.panel) {
      // A wider panel above or below must not get in the way after the own one ends.
      const own = kindBox(left.panel.kind)
      const last = passes[passes.length - 1]
      if (last) last.x2 = Math.max(last.x2, own.x2)
      else if (own.x2 > start + PAD) passes.push({ x1: start, x2: own.x2, y: middle(left.box) })

      for (const kind of KINDS.slice(KINDS.indexOf(left.panel.kind) + 1, KINDS.indexOf(right.panel.kind))) {
        const { stack, x1, x2 } = kindBox(kind)
        if (stack.length > 0) passes.push({ x1, x2, y: free(stack, line((x1 + x2) / 2), 14, kind, edge.from) })
      }
      pastTables(right.panel, -Infinity, right.box.x)
    }
    if (passes.length > 0) routes.set(edge.id, passes)
  }
  return routes
}

/** Groups of linked connections, packed in rows about as wide as a screen. */
export function layerLayout(map: LinkMap): Block {
  const blocks = linkedGroups(map).map((group) => {
    const block = groupLayout(group)
    const ys = [...block.routes.values()].flat().map((pass) => pass.y)
    const top = Math.min(...ys, ...block.panels.map((panel) => panel.y))
    return {
      ...block,
      top,
      width: Math.max(...block.panels.map((panel) => panel.x + panel.width)),
      height: Math.max(...ys, ...block.panels.map((panel) => panel.y + panel.height)) - top,
      // What links join goes first, databases with nothing but their own keys after it.
      links: group.edges.filter((edge) => edge.link).length,
    }
  })
  blocks.sort((left, right) => right.links - left.links || right.height - left.height)
  const area = blocks.reduce((sum, block) => sum + (block.width + PANEL_GAP.x) * (block.height + BLOCK_GAP), 0)
  const limit = Math.max(...blocks.map((block) => block.width), Math.sqrt(area * 1.5))

  const all: Block = { panels: [], boxes: new Map(), routes: new Map() }
  let x = 0
  let y = 0
  let row = 0
  for (const block of blocks) {
    if (x > 0 && x + block.width > limit) {
      x = 0
      y += row + BLOCK_GAP
      row = 0
    }
    const dx = x
    const dy = y - block.top
    all.panels.push(...block.panels.map((panel) => ({ ...panel, x: panel.x + dx, y: panel.y + dy })))
    block.boxes.forEach((box, id) => all.boxes.set(id, { ...box, x: box.x + dx, y: box.y + dy }))
    block.routes.forEach((passes, id) =>
      all.routes.set(
        id,
        passes.map((pass) => ({ x1: pass.x1 + dx, x2: pass.x2 + dx, y: pass.y + dy }))
      )
    )
    x += block.width + PANEL_GAP.x
    row = Math.max(row, block.height)
  }
  return all
}

export const AROUND = { card: { width: 240, height: 56 }, gap: 16, step: 240 + 136 }
/** How many neighbours show before the rest are asked for. */
const FIRST_SHOWN = 12

/** A neighbour on its side of the centre. The path tells apart two ways to one object. */
export interface AroundCard extends MapNeighbour {
  path: string
  parent: string | null
  side: 'in' | 'out'
  x: number
  y: number
  /** How many more objects open from here. */
  more: number
  open: boolean
}

/** Stands for the neighbours that are not shown yet. */
export interface AroundRest {
  path: string
  side: 'in' | 'out'
  x: number
  y: number
  count: number
}

/**
 * The neighbours of one object: what leads to it on the left, where it leads on
 * the right, and further out whatever the reader opened. y is the middle of a
 * card, 0 the middle of the centre. rank orders the nearest neighbours by the
 * fields they hang on, so that their lines do not cross.
 */
export function aroundLayout(
  map: LinkMap,
  centre: string,
  opened: Set<string>,
  half: number,
  rank: (item: MapNeighbour) => number = () => 0
) {
  const cards: AroundCard[] = []
  const rest: AroundRest[] = []
  const { card, gap, step } = AROUND

  for (const side of ['in', 'out'] as const) {
    const x = (level: number) => (side === 'in' ? -1 : 1) * (half + 136 + card.width / 2 + level * step)
    let bottom = 0
    // Returns where the middle of this branch came out.
    const place = (parent: string | null, from: string, ancestors: string[], level: number): number[] => {
      const all = (
        level === 0
          ? neighbours(map, from, side).sort((left, right) => rank(left) - rank(right))
          : neighbours(map, from)
      ).filter(({ node }) => !ancestors.includes(node.id))
      const base = parent ?? side
      const shown = opened.has(`${base}/*`) ? all : all.slice(0, FIRST_SHOWN)
      const middles = shown.map((item) => {
        const path = `${base}/${item.node.id}`
        const trail = [...ancestors, item.node.id]
        const more = neighbours(map, item.node.id).filter(({ node }) => !trail.includes(node.id)).length
        const open = more > 0 && opened.has(path)
        const own: AroundCard = { ...item, path, parent, side, x: x(level), y: 0, more, open }
        cards.push(own)
        if (open) {
          const inner = place(path, item.node.id, trail, level + 1)
          own.y = (inner[0] + inner[inner.length - 1]) / 2
        } else {
          own.y = bottom + card.height / 2
          bottom += card.height + gap
        }
        return own.y
      })
      if (shown.length < all.length) {
        rest.push({ path: `${base}/*`, side, x: x(level), y: bottom + 16, count: all.length - shown.length })
        middles.push(bottom + 16)
        bottom += 32 + gap
      }
      return middles
    }
    place(null, centre, [centre], 0)
    const shift = (bottom - gap) / 2
    for (const item of [...cards, ...rest]) if (item.side === side) item.y -= shift
  }
  return { cards, rest }
}
