import { sizeOf, type Block, type Catalogue } from './world'

/** A cuboid centred at (x, y, z) in a unit grid cell. Tilt is measured around +Z. */
export interface Part {
  x: number
  y: number
  z: number
  w: number
  h: number
  d: number
  color: string
  tilt?: number
}

function box(
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  color: string,
  tilt?: number
): Part {
  return { x, y, z, w, h, d, color, tilt }
}

const iron = '#535961'
const dark = '#30343a'
const nickel = '#b2bdc3'
const copper = '#d79659'
const high = '#ff8550'
const low = '#944637'

// Pixel stencils are raised slightly above the ceramic face.
const glyphs: Record<string, string[]> = {
  nand: ['1001000', '1110110', '1110101', '1001010', '1001000'],
  chip: ['11111', '10001', '10101', '10001', '11111']
}

const coatings: Record<string, string> = { nand: '#365e5b', chip: '#485662' }

function stencil(kind: string, height: number): Part[] {
  const pattern = glyphs[kind]
  const pitch = 0.069
  const raised: Part[] = []
  pattern.forEach((row, z) => {
    for (const match of row.matchAll(/1+/g)) {
      const length = match[0].length
      const x = (match.index! + length / 2 - row.length / 2) * pitch
      raised.push(
        box(
          x,
          height,
          (z + 0.5 - pattern.length / 2) * pitch,
          length * pitch,
          0.011,
          pitch,
          '#e3e3d6'
        )
      )
    }
  })
  return raised
}

function chassis(): Part[] {
  return [
    box(0, 0.045, 0, 0.76, 0.09, 0.76, dark),
    box(0, 0.15, 0, 0.9, 0.15, 0.9, iron),
    box(0, 0.237, 0, 0.83, 0.035, 0.83, '#81898b')
  ]
}

function lamp(powered: boolean): Part[] {
  const lens = powered ? '#ffce62' : '#544d41'
  const inner = powered ? '#ffeaa1' : '#75634c'
  const parts = [
    ...chassis(),
    box(0, 0.284, 0, 0.8, 0.075, 0.8, '#505258'),
    box(0, 0.53, 0, 0.7, 0.44, 0.7, lens),
    box(0, 0.755, 0, 0.6, 0.027, 0.6, inner),
    box(0.352, 0.55, -0.07, 0.008, 0.29, 0.2, inner),
    box(-0.07, 0.55, 0.352, 0.2, 0.29, 0.008, inner)
  ]
  for (const x of [-0.35, 0.35]) {
    for (const z of [-0.35, 0.35]) {
      parts.push(box(x, 0.54, z, 0.068, 0.47, 0.068, '#62605a'))
    }
    parts.push(box(x, 0.775, 0, 0.07, 0.06, 0.76, '#646059'))
    parts.push(box(0, 0.775, x, 0.65, 0.06, 0.07, '#646059'))
  }
  return parts
}

function lever(powered: boolean): Part[] {
  const angle = powered ? -0.20 : 0.98
  const handle = (
    distance: number,
    w: number,
    h: number,
    d: number,
    color: string
  ) =>
    box(
      -Math.sin(angle) * distance,
      0.32 + Math.cos(angle) * distance,
      0,
      w,
      h,
      d,
      color,
      angle
    )
  return [
    ...chassis(),
    box(0, 0.275, 0, 0.57, 0.045, 0.33, dark),
    box(0, 0.323, -0.125, 0.22, 0.1, 0.07, nickel),
    handle(0.24, 0.085, 0.49, 0.1, nickel),
    handle(0.49, 0.145, 0.19, 0.16, '#885a3a'),
    handle(0.576, 0.151, 0.035, 0.166, '#ba8660'),
    box(0, 0.323, 0.125, 0.22, 0.1, 0.07, nickel),
    box(0.394, 0.256, 0, 0.175, 0.046, 0.15, powered ? high : copper)
  ]
}

function device(kind: string, powered: boolean): Part[] {
  const height = kind === 'chip' ? 0.48 : 0.32
  const top = 0.25 + height
  const parts = chassis()
  parts.push(
    box(0, 0.25 + height / 2, 0, 0.73, height, 0.73, dark),
    box(0, top, 0, 0.68, 0.065, 0.68, coatings[kind]),
    ...stencil(kind, top + 0.038),
    box(-0.248, top + 0.039, -0.25, 0.075, 0.017, 0.075, powered ? high : low)
  )
  // Feet descend from the package and turn onto the carrier at each edge.
  for (const side of [-1, 1]) {
    for (const offset of [-0.22, 0, 0.22]) {
      parts.push(box(offset, 0.279, side * 0.377, 0.074, 0.059, 0.1, nickel))
    }
  }
  return parts
}

export function partsFor(kind: string, powered: boolean): Part[] {
  switch (kind) {
    case 'wire':
      return [
        box(0, 0.032, 0, 0.28, 0.064, 0.28, powered ? '#ad372a' : '#72392e'),
        box(0, 0.076, 0, 0.2, 0.029, 0.2, powered ? high : low)
      ]
    case 'lever':
      return lever(powered)
    case 'lamp':
      return lamp(powered)
    default: return device(Object.hasOwn(glyphs, kind) ? kind : 'chip', powered)
  }
}

export function blockParts(block: Block, catalogue: Catalogue, index: number, powered = false): Part[] {
  const { kind } = block
  if ((kind === 'lever' || kind === 'lamp') && (block.width ?? 1) > 1)
    return [...chassis(), box(0,0.38,0,0.82,0.27,0.86,dark), box(0,0.52,0,0.78,0.02,0.8,'#122226')]
  if (kind !== 'splitter' && !catalogue.has(kind)) return partsFor(kind, powered)
  const [w,,d] = sizeOf(block, catalogue)
  const x = Math.floor(index / d), z = index % d
  const side = (x === 0 ? 1 : -1) * (w > 1 ? 0.04 : 0)
  const end = d === 1 ? 0 : z === 0 ? 0.04 : z === d-1 ? -0.04 : 0
  const width = w === 1 ? 0.82 : 0.92
  const depth = d === 1 ? 0.82 : end ? 0.92 : 1
  const face = kind === 'splitter' ? '#25645c' : '#263644'
  return [
    box(side,0.12,end,width,0.24,depth,iron),
    box(side,0.44,end,width,0.44,depth,dark),
    box(side,0.68,end,width,0.05,depth,face),
    ...(x === w-1 ? [box(0.35,0.71,end,0.035,0.016,depth,copper)] : []),
    ...(x === 0 ? [box(-0.35,0.71,end,0.035,0.016,depth,'#80dbc3')] : [])
  ]
}

type Point = [number, number, number]

function shade(hex: string, factor: number): string {
  const channels = [1, 3, 5].map((i) =>
    Math.round(parseInt(hex.slice(i, i + 2), 16) * factor)
  )
  return 'rgb(' + channels.join(' ') + ')'
}

const iconCache = new Map<string, string>()

/** The palette uses the same dimensions, in an orthographic three-quarter view. */
export function iconFor(kind: string): string {
  const cached = iconCache.get(kind)
  if (cached) return cached
  const parts = partsFor(kind, kind === 'lamp' || kind === 'wire')
  if (kind === 'wire') {
    parts.unshift(
      box(-0.24, 0.035, 0, 0.46, 0.06, 0.14, '#e45340'),
      box(0, 0.035, 0.24, 0.07, 0.06, 0.46, '#e45340')
    )
  }
  // Draw support layers first, then the near features at the same height.
  const sorted = parts.sort((a, b) => a.y - b.y || a.x + a.z - (b.x + b.z))
  const faces: string[] = []
  const projected: number[][] = []
  for (const part of sorted) {
    const angle = part.tilt ?? 0
    const cs = Math.cos(angle)
    const sn = Math.sin(angle)
    const vertex = ([x, y, z]: Point) => {
      const localX = x * part.w * 0.5
      const localY = y * part.h * 0.5
      const worldX = part.x + localX * cs - localY * sn
      const worldY = part.y + localX * sn + localY * cs
      const worldZ = part.z + z * part.d * 0.5
      const point = [
        (worldX - worldZ) * 29,
        (worldX + worldZ) * 15 - worldY * 35
      ]
      projected.push(point)
      return point.map((v) => v.toFixed(2)).join(',')
    }
    const face = (corners: Point[], factor: number) => {
      const points = corners.map(vertex).join(' ')
      faces.push(
        '<polygon points="' +
          points +
          '" fill="' +
          shade(part.color, factor) +
          '"/>'
      )
    }
    const topFacing = cs - 0.75 * sn > 0
    const rightFacing = 0.75 * cs + sn > 0
    const side = rightFacing ? 1 : -1
    face(
      [
        [side, -1, -1],
        [side, -1, 1],
        [side, 1, 1],
        [side, 1, -1]
      ],
      0.72
    )
    face(
      [
        [-1, -1, 1],
        [1, -1, 1],
        [1, 1, 1],
        [-1, 1, 1]
      ],
      0.88
    )
    if (topFacing)
      face(
        [
          [-1, 1, -1],
          [1, 1, -1],
          [1, 1, 1],
          [-1, 1, 1]
        ],
        1
      )
  }
  const xs = projected.map((p) => p[0])
  const ys = projected.map((p) => p[1])
  const size = Math.max(
    55,
    Math.max(...xs) - Math.min(...xs) + 4,
    Math.max(...ys) - Math.min(...ys) + 4
  )
  const left = (Math.min(...xs) + Math.max(...xs) - size) / 2
  const top = (Math.min(...ys) + Math.max(...ys) - size) / 2
  const svg =
    '<svg aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg" viewBox="' +
    [left, top, size, size].join(' ') +
    '">' +
    faces.join('') +
    '</svg>'
  iconCache.set(kind, svg)
  return svg
}
