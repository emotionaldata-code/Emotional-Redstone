import { partsFor, type Part } from './assets'
import {
  endpointPosition, footprint, key, localPins, plus, regionBounds, rotate,
  type Catalogue, type Endpoint, type Layout, type Vec, type Wire
} from './world'

type Bounds = { min: Vec; max: Vec }
const clearance = 0.026
const horizontal = [0, 2]
const axes = [...horizontal, 1]
const flatOrders = [[0, 2], [2, 0]]
const zFirst = [flatOrders[1], flatOrders[0]]
const orders = [[0, 2, 1], [2, 0, 1], [0, 1, 2], [2, 1, 0], [1, 0, 2], [1, 2, 0]]
const distances = (a: Vec, b: Vec) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])

function partBounds(parts: Part[]): Bounds {
  const min: Vec = [Infinity, Infinity, Infinity]
  const max: Vec = [-Infinity, -Infinity, -Infinity]
  for (const { x, y, z, w, h, d, tilt = 0 } of parts) {
    const cos = Math.abs(Math.cos(tilt))
    const sin = Math.abs(Math.sin(tilt))
    const half = [(w * cos + h * sin) / 2, (w * sin + h * cos) / 2, d / 2]
    for (const [axis, center] of [x, y, z].entries()) {
      min[axis] = Math.min(min[axis], center - half[axis] - clearance)
      max[axis] = Math.max(max[axis], center + half[axis] + clearance)
    }
  }
  return { min, max }
}

const bodyBounds = new Map<string, Bounds[]>()
for (const kind of ['lever', 'lamp', 'nand', 'chip']) {
  const parts = partsFor(kind, false)
  const moving = kind === 'lever' ? [...parts, ...partsFor(kind, true)].filter(p => p.tilt !== undefined) : []
  bodyBounds.set(kind, [partBounds(parts.filter(p => p.tilt === undefined)), ...moving.map(part => partBounds([part]))])
}

const withCoordinate = (point: Vec, axis: number, value: number): Vec => {
  const result: Vec = [...point]
  result[axis] = value
  return result
}

const bucket = (v: number) => Math.floor((v + 0.5) / 4)

function* bucketKeys([x0, y0, z0]: number[], [x1, y1, z1]: number[]) {
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) {
      for (let z = z0; z <= z1; z++) yield key([x, y, z])
    }
  }
}

function clearSegment(obstacles: Bounds[], a: Vec, b: Vec, axis: number) {
  const low = Math.min(a[axis], b[axis])
  const high = Math.max(a[axis], b[axis])
  return !obstacles.some(({ min, max }) => {
    if (high <= min[axis] || low >= max[axis]) return false
    return axes.every(i => i === axis || (a[i] > min[i] && a[i] < max[i]))
  })
}

function direct(obstacles: Bounds[], start: Vec, end: Vec, flat = flatOrders): Vec[] | undefined {
  for (const order of start[1] === end[1] ? flat : orders) {
    const path = [start]
    let point = start
    for (const axis of order) {
      if (point[axis] === end[axis]) continue
      const next = withCoordinate(point, axis, end[axis])
      if (!clearSegment(obstacles, point, next, axis)) break
      path.push(next)
      point = next
    }
    if (distances(point, end) === 0) return path
  }
}

// Prefer a single parallel run one grid step beyond the cell edge, clear of the pins.
function bypass(obstacles: Bounds[], start: Vec, end: Vec) {
  if (start[1] !== end[1]) return
  for (const axis of horizontal) {
    const row = Math.round(start[axis])
    if (row !== Math.round(end[axis])) continue
    const sign = start[axis] + end[axis] > 2 * row ? 1 : -1
    for (const offset of [0.625, -0.625, 0.5, -0.5]) {
      const lane = row + sign * offset
      const a = withCoordinate(start, axis, lane)
      const b = withCoordinate(end, axis, lane)
      if (clearSegment(obstacles, start, a, axis) && clearSegment(obstacles, a, b, 2 - axis) &&
          clearSegment(obstacles, b, end, axis)) return [start, a, b, end]
    }
  }
}

// Only turn at local obstacle faces. Height may change once, to the requested level.
function detour(obstacles: Bounds[], start: Vec, end: Vec, min: Vec, max: Vec, guard?: () => void): Vec[] | undefined {
  const tracks = axes.map(axis => {
    const values = new Set([start[axis], end[axis]])
    if (axis !== 1) {
      for (const box of obstacles) {
        if (box.min[axis] >= min[axis]) values.add(box.min[axis])
        if (box.max[axis] <= max[axis]) values.add(box.max[axis])
      }
    }
    return [...values].sort((a, b) => a - b)
  })
  // Breadth first, stopping as soon as the remaining stretch is unobstructed.
  const queue = [start]
  const previous = new Map<string, Vec | undefined>([[key(start), undefined]])
  for (const point of queue) {
    guard?.()
    for (const [i, axis] of axes.entries()) {
      if (axis === 1 && point[1] === end[1]) continue
      const values = tracks[i]
      const index = values.indexOf(point[axis])
      const step = end[axis] > point[axis] ? 1 : -1
      for (const value of [values[index + step], values[index - step]]) {
        if (value === undefined) continue
        const next = withCoordinate(point, axis, value)
        const id = key(next)
        if (previous.has(id) || !clearSegment(obstacles, point, next, axis)) continue
        const tail = direct(obstacles, next, end)
        if (tail) {
          const path: Vec[] = []
          for (let p: Vec | undefined = point; p; p = previous.get(key(p))) path.push(p)
          return path.reverse().concat(tail)
        }
        previous.set(id, point)
        queue.push(next)
      }
    }
  }
}

export class WireRoutes {
  private readonly obstacles: Bounds[] = []
  private readonly buckets = new Map<string, Bounds[]>()
  private readonly cache = new Map<Wire, Vec[]>()
  private readonly fixedLegs = new WeakMap<Vec, { path: Vec[]; turn: boolean }>()

  constructor(private layout: Layout, private catalogue: Catalogue, private guard?: () => void) {
    for (const block of layout.blocks.values()) {
      // Joined chip cells form one continuous housing across their full footprint.
      const last = footprint(block, catalogue).at(-1)!
      const kind = block.kind.startsWith('chip-') || block.kind === 'splitter' ? 'chip' : block.kind
      for (const bounds of bodyBounds.get(kind)!) {
        const [min, max] = regionBounds([
          plus(block.pos, rotate(bounds.min, block.rotation)),
          plus(last, rotate(bounds.max, block.rotation))
        ])
        const box = { min, max }
        this.obstacles.push(box)
        for (const id of bucketKeys(min.map(bucket), max.map(bucket))) {
          const list = this.buckets.get(id)
          if (list) list.push(box)
          else this.buckets.set(id, [box])
        }
      }
    }
  }

  private nearby(min: Vec, max: Vec) {
    const low = min.map(bucket)
    const high = max.map(bucket)
    const count = high.reduce((n, v, i) => n * (v - low[i] + 1), 1)
    if (count === 1) return this.buckets.get(low.join(',')) ?? []
    if (count >= this.buckets.size) return this.obstacles
    const boxes = new Set<Bounds>()
    for (const id of bucketKeys(low, high)) {
      const list = this.buckets.get(id)
      if (list) for (const box of list) boxes.add(box)
    }
    return [...boxes]
  }

  private exit(point: Vec, axis: number, sign: number): Vec {
    let result = point
    while (true) {
      let next = result[axis]
      for (const { min, max } of this.nearby(result, result)) {
        if (axes.every(i => result[i] > min[i] && result[i] < max[i])) {
          next = sign > 0 ? Math.max(next, max[axis]) : Math.min(next, min[axis])
        }
      }
      if (next === result[axis]) return result
      result = withCoordinate(result, axis, next)
    }
  }

  point(point: Vec): Vec {
    const start = point[1] >= clearance ? point : withCoordinate(point, 1, clearance)
    let best = this.exit(start, 0, -1)
    if (best === start) return start
    for (const axis of horizontal) {
      for (const sign of [-1, 1]) {
        const candidate = this.exit(start, axis, sign)
        if (distances(start, candidate) < distances(start, best)) best = candidate
      }
    }
    return best
  }

  protected anchor(end: Endpoint | Vec): [point: Vec, pin?: Vec] {
    if (Array.isArray(end)) return [this.point(end)]
    const point = endpointPosition(this.layout, this.catalogue, end)
    if (end.type === 'junction') return [this.point(point)]
    const block = this.layout.blocks.get(end.block)!
    const contact = localPins(block, this.catalogue).find(p => p.id === end.pin)!
    const dir = rotate(contact.dir, block.rotation)
    const axis = dir[0] ? 0 : 2
    const lead = withCoordinate(point, axis, point[axis] + 0.04 * dir[axis])
    const exit = this.exit(point, axis, dir[axis])
    const [min, max] = regionBounds([exit, lead])
    return [clearSegment(this.nearby(min, max), exit, lead, axis) ? lead : exit, point]
  }

  private leg(start: Vec, end: Vec, turn: boolean): Vec[] | undefined {
    // Grow the window only if a long obstacle cuts across it (e.g. a multi-cell chip).
    const [low, high] = regionBounds([start, end])
    for (let margin = 1.25; ; margin *= 2) {
      const min: Vec = [low[0] - margin, low[1], low[2] - margin]
      const max: Vec = [high[0] + margin, high[1], high[2] + margin]
      const obstacles = this.nearby(min, max).filter(box =>
        axes.every(i => box.min[i] < max[i] && box.max[i] > min[i]))
      const path = direct(obstacles, start, end, turn ? zFirst : flatOrders) ??
        bypass(obstacles, start, end) ?? detour(obstacles, start, end, min, max, this.guard)
      if (path || !obstacles.some(box => horizontal.some(i => box.min[i] < min[i] || box.max[i] > max[i]))) return path
    }
  }

  path(from: Endpoint | Vec, bends: Vec[], to: Endpoint | Vec): Vec[] {
    this.guard?.()
    const [start, startPin] = this.anchor(from)
    const [end, endPin] = this.anchor(to)
    const points: Vec[] = []
    function append(point: Vec) {
      const previous = points.at(-1)
      if (previous && distances(previous, point) < 1e-8) return
      const penultimate = points.at(-2)
      if (penultimate && previous && Math.abs(distances(penultimate, point) -
          distances(penultimate, previous) - distances(previous, point)) < 1e-8 &&
          axes.filter(axis => Math.abs(penultimate[axis] - point[axis]) > 1e-8).length === 1) points.pop()
      points.push(point)
    }
    if (startPin) append(startPin)
    append(start)
    let previous = start
    // While aiming, reuse the stretches ending at already placed bends.
    for (let i = 0; i <= bends.length; i++) {
      const bend = bends[i]
      const target = bend ? this.point(bend) : end
      // Prefer Z first when X would double back over the last fixed segment.
      const before = points.at(-2)
      const turn = !!before && (previous[0] - before[0]) * (target[0] - previous[0]) < 0
      const cached = bend && this.fixedLegs.get(bend)
      let leg = cached?.path
      if (!leg || cached?.turn !== turn || distances(leg[0], previous) || distances(leg.at(-1)!, target)) {
        leg = this.leg(previous, target, turn)
        if (!leg) return []
        if (bend) this.fixedLegs.set(bend, { path: leg, turn })
      }
      for (let j = 1; j < leg.length; j++) append(leg[j])
      previous = target
    }
    if (endPin) append(endPin)
    return points
  }

  wire(wire: Wire): Vec[] {
    let points = this.cache.get(wire)
    if (!points) {
      points = this.path(wire.from, wire.bends, wire.to)
      this.cache.set(wire, points)
    }
    return points
  }
}

// Reserve the geometry actually rendered by WireRoutes. Shared segments on the
// same electrical net are legal. Other nets need room for both wire radii.
type Segment = Bounds & { net: string; id: string }
function segments(points: Vec[], net: string, id: string): Segment[] {
  return points.slice(1).map((point, i) => {
    const [min, max] = regionBounds([points[i], point])
    return { min, max, net, id }
  })
}

export class RoutedNets extends WireRoutes {
  private reserved: Segment[] = []

  reserve(points: Vec[], net: string, id: string) {
    this.reserved.push(...segments(points, net, id))
  }

  conflict(points: Vec[], net: string) {
    for (const { min, max } of segments(points, net, '')) {
      const match = this.reserved.find(s => s.net !== net && axes.every(i =>
        max[i] + 0.11 > s.min[i] && min[i] - 0.11 < s.max[i]))
      if (match) return match.id
    }
  }

  lead(end: Endpoint) { return this.anchor(end)[0] }

  // First try a flat route. If another net crosses it, lift just the run
  // between the two leads. Stagger the risers when a lead is already crowded.
  automatic(wire: Wire, net: string) {
    const flat = this.path(wire.from, [], wire.to)
    if (flat.length && !this.conflict(flat, net)) return flat
    const a = this.lead(wire.from)
    const b = this.lead(wire.to)
    for (let lane = 1; lane <= 24; lane++) {
      const y = Math.max(a[1], b[1]) + lane * 0.125
      for (const shift of [0, 0.25, 0.5, 0.75]) {
        const rise = (p: Vec, end: Endpoint) => {
          const pin = this.anchor(end)[1]
          const axis = pin && pin[2] !== p[2] ? 2 : 0
          const sign = pin ? Math.sign(p[axis] - pin[axis]) : Math.sign(b[axis] - a[axis])
          return withCoordinate(p, axis, p[axis] + sign * shift)
        }
        const start = rise(a, wire.from)
        const end = rise(b, wire.to)
        const bends = [start, withCoordinate(start, 1, y), withCoordinate(end, 1, y), end]
        const path = this.path(wire.from, bends, wire.to)
        if (path.length && !this.conflict(path, net)) return path
      }
    }
    return []
  }
}
