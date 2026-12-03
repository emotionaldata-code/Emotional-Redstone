import { partsFor, type Part } from './assets'
import {
  endpointPosition, footprint, key, localPins, plus, rotate,
  type Catalogue, type Endpoint, type Layout, type Vec, type Wire
} from './world'

type Bounds = { min: Vec; max: Vec }
const clearance = 0.026
const axes = [0, 2, 1]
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
for (const kind of ['lever', 'lamp', 'nand', 'chip', 'joined chip']) {
  const parts = partsFor(kind, false, kind === 'joined chip')
  const moving = kind === 'lever' ? [...parts, ...partsFor(kind, true)].filter(p => p.tilt !== undefined) : []
  bodyBounds.set(kind, [partBounds(parts.filter(p => p.tilt === undefined)), ...moving.map(part => partBounds([part]))])
}

const withCoordinate = (point: Vec, axis: number, value: number): Vec => {
  const result: Vec = [...point]
  result[axis] = value
  return result
}

type Node = { point: Vec; axis: number; cost: number; score: number; previous?: Node }

export class WireRoutes {
  private readonly obstacles: Bounds[] = []
  private readonly cache = new Map<Wire, Vec[]>()
  private tracks?: number[][]

  constructor(private layout: Layout, private catalogue: Catalogue) {
    for (const block of layout.blocks.values()) {
      const cells = footprint(block, catalogue)
      for (const [index, cell] of cells.entries()) {
        const kind = block.kind.startsWith('chip-') ? (index < cells.length - 1 ? 'joined chip' : 'chip') : block.kind
        for (const bounds of bodyBounds.get(kind)!) {
          const a = plus(cell, rotate(bounds.min, block.rotation))
          const b = plus(cell, rotate(bounds.max, block.rotation))
          this.obstacles.push({
            min: [Math.min(a[0], b[0]), a[1], Math.min(a[2], b[2])],
            max: [Math.max(a[0], b[0]), b[1], Math.max(a[2], b[2])]
          })
        }
      }
    }
  }

  private clearSegment(a: Vec, b: Vec, axis: number) {
    const low = Math.min(a[axis], b[axis])
    const high = Math.max(a[axis], b[axis])
    return !this.obstacles.some(({ min, max }) => {
      if (high <= min[axis] || low >= max[axis]) return false
      return axes.every(i => i === axis || (a[i] > min[i] && a[i] < max[i]))
    })
  }

  private exit(point: Vec, axis: number, sign: number): Vec {
    let result = point
    while (true) {
      let next = result[axis]
      for (const { min, max } of this.obstacles) {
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
    for (const axis of axes) {
      for (const sign of [-1, 1]) {
        const candidate = this.exit(start, axis, sign)
        if (candidate[1] >= clearance && distances(start, candidate) < distances(start, best)) best = candidate
      }
    }
    return best
  }

  private anchor(end: Endpoint | Vec): [point: Vec, pin?: Vec] {
    if (Array.isArray(end)) return [this.point(end)]
    const point = endpointPosition(this.layout, this.catalogue, end)
    if (end.type === 'junction') return [this.point(point)]
    const block = this.layout.blocks.get(end.block)!
    const contact = localPins(block.kind, this.catalogue).find(p => p.id === end.pin)!
    const dir = rotate(contact.dir, block.rotation)
    const axis = dir[0] ? 0 : 2
    const lead = withCoordinate(point, axis, point[axis] + 0.04 * dir[axis])
    const exit = this.exit(point, axis, dir[axis])
    return [this.clearSegment(exit, lead, axis) ? lead : exit, point]
  }

  private leg(start: Vec, end: Vec): Vec[] | undefined {
    // Try the shortest right-angle routes before exploring obstacle faces.
    for (const order of orders) {
      const path = [start]
      let point = start
      for (const axis of order) {
        if (point[axis] === end[axis]) continue
        const next = withCoordinate(point, axis, end[axis])
        if (!this.clearSegment(point, next, axis)) break
        path.push(next)
        point = next
      }
      if (distances(point, end) === 0) return path
    }
    return this.detour(start, end)
  }

  private detour(start: Vec, end: Vec): Vec[] | undefined {
    // A rectilinear path can turn at an endpoint coordinate or at an obstacle face.
    this.tracks ??= [0, 1, 2].map(axis => [...new Set(this.obstacles.flatMap(({ min, max }) =>
      [min[axis], max[axis]]).filter(value => axis !== 1 || value >= clearance))])
    const tracks = this.tracks.map((values, axis) => [...new Set([
      ...values, start[axis], end[axis], ...(axis === 1 ? [clearance] : [])
    ])].sort((a, b) => a - b))
    const indices = tracks.map(values => new Map(values.map((value, i) => [value, i])))
    const first = { point: start, axis: -1, cost: 0, score: distances(start, end) }
    const pending = new Map<string, Node>([[key(start), first]])
    const costs = new Map<string, number>([[key(start), 0]])
    while (pending.size) {
      let current: Node | undefined
      let id = ''
      for (const [candidate, node] of pending) {
        if (!current || node.score < current.score || (node.score === current.score && node.cost > current.cost)) {
          current = node
          id = candidate
        }
      }
      pending.delete(id)
      const { point, axis: previousAxis, cost } = current!
      if (distances(point, end) === 0) {
        const path: Vec[] = []
        for (let node = current; node; node = node.previous) path.push(node.point)
        return path.reverse()
      }
      for (const axis of axes) {
        const i = indices[axis].get(point[axis])!
        for (const value of [tracks[axis][i - 1], tracks[axis][i + 1]]) {
          if (value === undefined) continue
          const next = withCoordinate(point, axis, value)
          const id = key(next) + '/' + axis
          const distance = Math.abs(value - point[axis])
          const total = cost + distance + (previousAxis !== -1 && previousAxis !== axis ? 0.15 : 0)
          if (total >= (costs.get(id) ?? Infinity) || !this.clearSegment(point, next, axis)) continue
          costs.set(id, total)
          pending.set(id, { point: next, axis, cost: total, score: total + distances(next, end), previous: current })
        }
      }
    }
  }

  path(from: Endpoint | Vec, bends: Vec[], to: Endpoint | Vec): Vec[] {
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
    for (const target of [...bends.map(point => this.point(point)), end]) {
      const leg = this.leg(previous, target)
      if (!leg) return []
      for (const point of leg.slice(1)) append(point)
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
