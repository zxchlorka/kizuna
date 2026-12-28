import { nodeText, type LinkMap, type MapEdge, type MapNode } from '@/lib/linkMap'
import { LINE_UP, type Box } from '@/lib/linkMapLayout'
import type { LinkKind } from '@/types/api'

/** Objects of one connection that belong together. */
export interface MapGroup {
  id: string
  connId: string
  kind: LinkKind
  /** Null when the group is the whole connection and is called like it. */
  name: string | null
  nodes: string[]
}

/** In an address: everything as layers, however many objects there are. */
export const ALL = 'all'
const GROUP = 'group:'
// A part with fewer tables joins the one it is linked with most, or the other small ones.
const SMALL = 6

const connected = (edges: MapEdge[], own: Set<string>) =>
  edges.filter((edge) => edge.from !== edge.to && own.has(edge.from) && own.has(edge.to))

function linkCounts(edges: MapEdge[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const edge of edges) {
    for (const id of new Set([edge.from, edge.to])) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return counts
}

/** The most linked object first. Equal ones keep one order, so a group keeps its name. */
const byLinks = (counts: Map<string, number>) => (left: string, right: string) =>
  (counts.get(right) ?? 0) - (counts.get(left) ?? 0) || left.localeCompare(right)

/**
 * Tables that are linked with each other more than with the rest: the two parts
 * that gain the most modularity are joined until nothing is gained.
 * ponytail: looks at every pair of parts on every step, a queue if thousands of tables get slow.
 */
function communities(ids: string[], edges: MapEdge[]): string[][] {
  const parts = new Map(ids.map((id) => [id, [id]]))
  const between = new Map<string, Map<string, number>>(ids.map((id) => [id, new Map<string, number>()]))
  const degree = new Map<string, number>(ids.map((id) => [id, 0]))
  const pairs = new Set(connected(edges, new Set(ids)).map((edge) => [edge.from, edge.to].sort().join('\n')))
  for (const pair of pairs) {
    const [left, right] = pair.split('\n')
    between.get(left)?.set(right, 1)
    between.get(right)?.set(left, 1)
    degree.set(left, (degree.get(left) ?? 0) + 1)
    degree.set(right, (degree.get(right) ?? 0) + 1)
  }
  const total = 2 * pairs.size
  for (;;) {
    let best: [string, string] | null = null
    let gain = 0
    for (const [left, others] of between) {
      for (const [right, count] of others) {
        if (left > right) continue
        const value = count - ((degree.get(left) ?? 0) * (degree.get(right) ?? 0)) / total
        if (value > gain + 1e-9) {
          gain = value
          best = [left, right]
        }
      }
    }
    if (!best) return [...parts.values()]
    const [kept, gone] = best
    parts.get(kept)?.push(...(parts.get(gone) ?? []))
    degree.set(kept, (degree.get(kept) ?? 0) + (degree.get(gone) ?? 0))
    for (const [other, count] of between.get(gone) ?? []) {
      between.get(other)?.delete(gone)
      if (other === kept) continue
      const sum = count + (between.get(kept)?.get(other) ?? 0)
      between.get(kept)?.set(other, sum)
      between.get(other)?.set(kept, sum)
    }
    parts.delete(gone)
    between.delete(gone)
  }
}

/** Takes small parts out of the list. Returns the tables that found no larger part to join. */
function joinSmall(parts: string[][], edges: MapEdge[]): string[] {
  const rest: string[] = []
  parts.sort((left, right) => right.length - left.length)
  while (parts.length > 0 && parts[parts.length - 1].length < SMALL) {
    const small = parts.pop() ?? []
    const own = new Set(small)
    const outside = edges.flatMap(({ from, to }) => (own.has(from) === own.has(to) ? [] : [own.has(from) ? to : from]))
    const links = parts.map((part) => outside.filter((id) => part.includes(id)).length)
    const most = Math.max(0, ...links)
    ;(most > 0 ? parts[links.indexOf(most)] : rest).push(...small)
  }
  return rest
}

/**
 * A connection is one group while it fits one screen. A larger database falls
 * into its schemas, and a larger schema into tables that are linked together.
 */
export function groupLinkMap(map: LinkMap): MapGroup[] {
  const byConnection = new Map<string, MapNode[]>()
  for (const node of map.nodes.values()) {
    byConnection.set(node.connId, [...(byConnection.get(node.connId) ?? []), node])
  }
  const counts = linkCounts(map.edges)
  const groups: MapGroup[] = []
  for (const [connId, nodes] of byConnection) {
    const { kind } = nodes[0]
    const add = (scope: string, name: string | null, ids: string[]) =>
      groups.push({ id: `${GROUP}${connId}:${scope}`, connId, kind, name, nodes: ids })
    if (kind !== 'postgres' || nodes.length <= LINE_UP) {
      add(
        '*',
        null,
        nodes.map((node) => node.id)
      )
      continue
    }
    const schemas = new Map<string, MapNode[]>()
    for (const node of nodes) {
      const schema = node.scope.slice(0, node.scope.indexOf('.'))
      schemas.set(schema, [...(schemas.get(schema) ?? []), node])
    }
    for (const [schema, tables] of schemas) {
      const ids = tables.map((node) => node.id)
      if (tables.length <= LINE_UP) {
        add(`${schema}.*`, schema, ids)
        continue
      }
      const parts = communities(ids, map.edges)
      const rest = joinSmall(parts, map.edges)
      for (const part of parts) {
        const [hub] = [...part].sort(byLinks(counts))
        const node = map.nodes.get(hub)
        if (node) add(node.scope, nodeText(node), part)
      }
      if (rest.length > 0) add(`${schema}.?`, schema === 'public' ? 'other tables' : `${schema}, other tables`, rest)
    }
  }
  return groups
}

/** What an address asks to show: groups, single objects, or everything. Null when nothing of it is on the map. */
export function shownNodes(map: LinkMap, groups: MapGroup[], show: string[]): Set<string> | null {
  if (show.includes(ALL)) return new Set(map.nodes.keys())
  const asked = new Set(show)
  const ids = [...groups.filter((group) => asked.has(group.id)).flatMap((group) => group.nodes), ...show]
  const found = ids.filter((id) => map.nodes.has(id))
  return found.length > 0 ? new Set(found) : null
}

/** Only the given objects and the lines between them. */
export function onlyNodes(map: LinkMap, shown: Set<string>): LinkMap {
  return {
    nodes: new Map([...map.nodes].filter(([id]) => shown.has(id))),
    edges: map.edges.filter((edge) => shown.has(edge.from) && shown.has(edge.to)),
  }
}

export interface Point {
  x: number
  y: number
}

export interface StarDot {
  id: string
  x: number
  y: number
  size: number
}

/** A group drawn as its objects around the most linked one. Lines are real links. */
export interface Star {
  group: MapGroup
  /** How many of its objects are on the map now. */
  count: number
  radius: number
  dots: StarDot[]
  lines: { x1: number; y1: number; x2: number; y2: number }[]
  box: Box
}

/** All links between two groups, one line for saved links and one for foreign keys. */
export interface GroupLine {
  id: string
  from: string
  to: string
  saved: boolean
  count: number
  /** Where the line goes, from the middle of one group to the middle of the other. */
  points: Point[]
}

export const STAR = { label: 60, width: 176 }
const RING = 27
const DOT_GAP = 11
const GAP = 56
// How much wider than tall the place for the map is.
const SCREEN = 1.85

function starOf(group: MapGroup, dots: StarDot[], lines: Star['lines']): Star {
  const radius = Math.max(36, ...dots.map((dot) => Math.hypot(dot.x, dot.y) + dot.size)) + 8
  const width = Math.max(radius * 2, STAR.width)
  const box = { x: 0, y: 0, width, height: radius * 2 + STAR.label }
  return { group, count: dots.length, radius, dots, lines, box }
}

function star(map: LinkMap, group: MapGroup): Star {
  const own = new Set(group.nodes.filter((id) => map.nodes.has(id)))
  const edges = connected(map.edges, own)
  // Topics and keys are not linked with each other: an even handful, with none in charge.
  if (edges.length === 0) {
    const dots = [...own].map((id, index) => {
      const away = own.size === 1 ? 0 : 11 * Math.sqrt(index + 0.6)
      return { id, x: Math.cos(index * 2.4) * away, y: Math.sin(index * 2.4) * away, size: 4.5 }
    })
    return starOf(group, dots, [])
  }
  const counts = linkCounts(edges)
  const ids = [...own].sort(byLinks(counts))
  const near = new Map<string, string[]>(ids.map((id) => [id, []]))
  for (const edge of edges) {
    near.get(edge.from)?.push(edge.to)
    near.get(edge.to)?.push(edge.from)
  }

  // Every object hangs on the one through which it is reached first.
  const children = new Map<string, string[]>(ids.map((id) => [id, []]))
  const depth = new Map([[ids[0], 0]])
  const walk = (from: string) => {
    const queue = [from]
    for (const id of queue) {
      for (const next of [...new Set(near.get(id))].sort(byLinks(counts))) {
        if (depth.has(next)) continue
        depth.set(next, (depth.get(id) ?? 0) + 1)
        children.get(id)?.push(next)
        queue.push(next)
      }
    }
  }
  walk(ids[0])
  for (const id of ids) {
    if (depth.has(id)) continue
    depth.set(id, 1)
    children.get(ids[0])?.push(id)
    walk(id)
  }

  const rings: number[] = []
  for (const value of depth.values()) rings[value] = (rings[value] ?? 0) + 1
  const radii = [0]
  // Neighbours of a ring stand on two heights, so a dot needs half of its room.
  for (let ring = 1; ring < rings.length; ring += 1) {
    radii.push(Math.max(radii[ring - 1] + RING, (rings[ring] * DOT_GAP) / 2 / Math.PI))
  }
  const leaves = new Map<string, number>()
  for (const id of [...ids].sort((left, right) => (depth.get(right) ?? 0) - (depth.get(left) ?? 0))) {
    leaves.set(
      id,
      Math.max(
        1,
        (children.get(id) ?? []).reduce((sum, next) => sum + (leaves.get(next) ?? 1), 0)
      )
    )
  }

  const most = Math.max(1, ...counts.values())
  const spot = new Map<string, StarDot>()
  const placed = rings.map(() => 0)
  const put = (id: string, from: number, to: number) => {
    const ring = depth.get(id) ?? 0
    const angle = (from + to) / 2
    const radius = ring === 0 ? 0 : radii[ring] + (placed[ring]++ % 2) * 12
    const size = ring === 0 ? 9 : 2.5 + 3 * Math.sqrt((counts.get(id) ?? 0) / most)
    spot.set(id, { id, x: Math.cos(angle) * radius, y: Math.sin(angle) * radius, size })
    let at = from
    for (const child of children.get(id) ?? []) {
      const share = ((to - from) * (leaves.get(child) ?? 1)) / (leaves.get(id) ?? 1)
      put(child, at, at + share)
      at += share
    }
  }
  put(ids[0], -Math.PI / 2, Math.PI * 1.5)

  const lines = edges.flatMap((edge) => {
    const from = spot.get(edge.from)
    const to = spot.get(edge.to)
    return from && to ? [{ x1: from.x, y1: from.y, x2: to.x, y2: to.y }] : []
  })
  return starOf(group, [...spot.values()], lines)
}

/** The middle of the star, where lines to other groups start. */
export const starCentre = ({ box, radius }: Star): Point => ({ x: box.x + box.width / 2, y: box.y + radius })

/** Whether a straight line between two points enters a box. */
export function enters(from: Point, to: Point, { x, y, width, height }: Box): boolean {
  let start = 0
  let end = 1
  const dx = to.x - from.x
  const dy = to.y - from.y
  for (const [step, room] of [
    [-dx, from.x - x],
    [dx, x + width - from.x],
    [-dy, from.y - y],
    [dy, y + height - from.y],
  ]) {
    if (step === 0 && room <= 0) return false
    if (step < 0) start = Math.max(start, room / step)
    if (step > 0) end = Math.min(end, room / step)
  }
  return start < end
}

// How far from a group a line goes round it. The second one is for a line that finds the first taken.
const ROUND = [9, 19]

/**
 * The shortest way for every line that enters no group in between: straight, or
 * round the corners of what stands in the way.
 */
function route(stars: Star[], lines: GroupLine[]): GroupLine[] {
  const boxes = stars.map((item) => item.box)
  const corners = boxes.flatMap(({ x, y, width, height }) =>
    ROUND.flatMap((away) => [
      { x: x - away, y: y - away },
      { x: x + width + away, y: y - away },
      { x: x + width + away, y: y + height + away },
      { x: x - away, y: y + height + away },
    ])
  )
  const length = (from: Point, to: Point) => Math.hypot(to.x - from.x, to.y - from.y)
  const clear = (from: Point, to: Point, except: Box[] = []) =>
    !boxes.some((box) => !except.includes(box) && enters(from, to, box))
  const seen = corners.map((from) => corners.map((to) => (clear(from, to) ? length(from, to) : Infinity)))
  const taken = corners.map(() => 0)
  const pairs = new Set<string>()

  return lines.map((line) => {
    const from = stars.find((item) => item.group.id === line.from)
    const to = stars.find((item) => item.group.id === line.to)
    if (!from || !to) return line
    const ends = [from.box, to.box]
    let [start, end] = [starCentre(from), starCentre(to)]
    const pair = `${line.from}|${line.to}`
    if (pairs.has(pair)) {
      // Foreign keys and links between the same groups run side by side.
      const side = 7 / Math.max(1, length(start, end))
      const [dx, dy] = [(start.y - end.y) * side, (end.x - start.x) * side]
      start = { x: start.x + dx, y: start.y + dy }
      end = { x: end.x + dx, y: end.y + dy }
    }
    pairs.add(pair)
    if (clear(start, end, ends)) return { ...line, points: [start, end] }

    const way = corners.map((corner) => (clear(start, corner, ends) ? length(start, corner) : Infinity))
    const before = corners.map(() => -1)
    const done = new Set<number>()
    let [total, last] = [Infinity, -1]
    for (;;) {
      let at = -1
      way.forEach((value, index) => {
        if (!done.has(index) && value < (way[at] ?? Infinity)) at = index
      })
      if (at < 0 || way[at] >= total) break
      done.add(at)
      const own = way[at] + taken[at] * 40
      if (clear(corners[at], end, ends) && own + length(corners[at], end) < total) {
        total = own + length(corners[at], end)
        last = at
      }
      seen[at].forEach((step, index) => {
        if (own + step < way[index]) {
          way[index] = own + step
          before[index] = at
        }
      })
    }
    const points = [end]
    for (let at = last; at >= 0; at = before[at]) {
      taken[at] += 1
      points.unshift(corners[at])
    }
    return { ...line, points: [start, ...points] }
  })
}

/** Pulls linked groups together and pushes all of them apart, from one of several starts. */
function settle(stars: Star[], lines: GroupLine[], turn: number): Star[] {
  const side = { kafka: -1, postgres: 0, redis: 1 }
  const spread = Math.sqrt(stars.reduce((sum, { box }) => sum + box.width * box.height, 0))
  const placed = stars.map((item, index) => {
    const angle = turn + index * 2.4
    const away = spread * 0.45 * Math.sqrt((index + 0.5) / stars.length)
    const x = Math.cos(angle) * away * 1.5 + side[item.group.kind] * spread
    return { ...item, box: { ...item.box, x, y: Math.sin(angle) * away } }
  })
  const at = new Map(placed.map((item) => [item.group.id, item]))
  const steps = 240
  for (let step = 0; step < steps; step += 1) {
    const force = 0.12 * (1 - step / steps)
    for (const line of lines) {
      const from = at.get(line.from)?.box
      const to = at.get(line.to)?.box
      if (!from || !to) continue
      const dx = to.x + to.width / 2 - from.x - from.width / 2
      const dy = to.y + to.height / 2 - from.y - from.height / 2
      const wanted = (Math.hypot(from.width, from.height) + Math.hypot(to.width, to.height)) / 2 + GAP
      const pull = Math.max(0, 1 - wanted / Math.max(1, Math.hypot(dx, dy))) * force
      from.x += dx * pull
      from.y += dy * pull
      to.x -= dx * pull
      to.y -= dy * pull
    }
    for (const { box, group } of placed) {
      box.x += side[group.kind] * spread * force * 0.03
      // A screen is wider than it is tall.
      box.x -= (box.x + box.width / 2) * force * 0.06
      box.y -= (box.y + box.height / 2) * force * 0.3
    }
    apart(placed)
  }
  for (let pass = 0; pass < 200 && apart(placed); pass += 1);
  return placed
}

/** Moves boxes that touch along the shorter way out. Says whether any did. */
function apart(stars: Star[]): boolean {
  let moved = false
  stars.forEach(({ box: one }, index) => {
    for (const { box: other } of stars.slice(index + 1)) {
      const dx = other.x + other.width / 2 - one.x - one.width / 2
      const dy = other.y + other.height / 2 - one.y - one.height / 2
      const overX = (one.width + other.width) / 2 + GAP - Math.abs(dx)
      const overY = (one.height + other.height) / 2 + GAP / 2 - Math.abs(dy)
      if (overX <= 0.5 || overY <= 0.5) continue
      moved = true
      if (overX < overY) {
        one.x -= (Math.sign(dx) || 1) * (overX / 2)
        other.x += (Math.sign(dx) || 1) * (overX / 2)
      } else {
        one.y -= (Math.sign(dy) || 1) * (overY / 2)
        other.y += (Math.sign(dy) || 1) * (overY / 2)
      }
    }
  })
  return moved
}

export interface GroupLayout {
  stars: Star[]
  lines: GroupLine[]
}

/**
 * Where groups stand. Several arrangements are tried, and the one that is
 * compact and has little in the way of its lines wins.
 */
export function groupLayout(map: LinkMap, groups: MapGroup[]): GroupLayout {
  const stars = groups.filter((group) => group.nodes.some((id) => map.nodes.has(id))).map((group) => star(map, group))
  const groupOf = new Map(stars.flatMap(({ group }) => group.nodes.map((id) => [id, group.id] as const)))
  const found = new Map<string, GroupLine>()
  for (const edge of map.edges) {
    const [from, to] = [groupOf.get(edge.from) ?? '', groupOf.get(edge.to) ?? ''].sort()
    if (!from || from === to) continue
    const saved = !!edge.link
    const id = `${saved ? 'links' : 'keys'}|${from}|${to}`
    const line = found.get(id) ?? { id, from, to, saved, count: 0, points: [] }
    line.count += 1
    found.set(id, line)
  }
  const lines = [...found.values()]

  let best = stars
  let least = Infinity
  const starts = stars.length > 15 ? 12 : 48
  for (let start = 0; start < starts; start += 1) {
    const placed = settle(stars, lines, (start * 2 * Math.PI) / starts)
    const at = new Map(placed.map((item) => [item.group.id, item]))
    const boxes = placed.map((item) => item.box)
    const width = Math.max(...boxes.map((box) => box.x + box.width)) - Math.min(...boxes.map((box) => box.x))
    const height = Math.max(...boxes.map((box) => box.y + box.height)) - Math.min(...boxes.map((box) => box.y))
    // How small it gets on a screen, and for every line how long it is and what it has to go round.
    let cost = Math.max(width / SCREEN, height)
    for (const line of lines) {
      const from = at.get(line.from)
      const to = at.get(line.to)
      if (!from || !to) continue
      const [one, other] = [starCentre(from), starCentre(to)]
      const around = placed.filter((item) => item !== from && item !== to && enters(one, other, item.box)).length
      cost += (Math.hypot(other.x - one.x, other.y - one.y) + around * 600) / lines.length
    }
    if (cost < least) {
      least = cost
      best = placed
    }
  }
  return { stars: best, lines: route(best, lines) }
}

/** "3 groups", or the name of the only one. */
export function shownLabel(show: string[], groups: MapGroup[], connectionName: (id: string) => string): string {
  if (show.includes(ALL)) return 'All objects'
  const objects = show.filter((id) => !id.startsWith(GROUP)).length
  const only = show.length === 1 && groups.find((group) => group.id === show[0])
  if (only) return only.name ?? connectionName(only.connId)
  if (objects === 0) return show.length === 1 ? '1 group' : `${show.length} groups`
  return `${objects} selected ${objects === 1 ? 'object' : 'objects'}`
}

/** What the objects of a kind are called when they are counted. */
export function countText(kind: LinkKind, count: number): string {
  const word = { postgres: 'table', kafka: 'topic', redis: 'key pattern' }[kind]
  return `${count} ${word}${count === 1 ? '' : 's'}`
}
