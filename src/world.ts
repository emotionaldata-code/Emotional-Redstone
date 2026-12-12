export type Vec = [number, number, number]
export type Region = [Vec, Vec]
export type Kind = 'lever' | 'lamp' | 'nand' | `chip-${number}`
export type Block = { id: string; kind: Kind; pos: Vec; rotation: number; name?: string }
export type Placement = Pick<Block, 'kind' | 'pos'> & { rotation?: number }
export type PinRef = { type: 'pin'; block: string; pin: string }
export type JunctionRef = { type: 'junction'; id: string }
export type Endpoint = PinRef | JunctionRef
export type Tap = { type: 'tap'; wire: string; segment: number; pos: Vec }
export type Attachment = Endpoint | Tap
export type Wire = { id: string; from: Endpoint; to: Endpoint; bends: Vec[] }
export type Layout = {
  blocks: Map<string, Block>
  wires: Map<string, Wire>
  junctions: Map<string, Vec>
}
export type ChipInfo = {
  id: `chip-${number}`; name: string; inputs: number; outputs: number
  inputNames?: string[]; outputNames?: string[]
}
export type Chip = ChipInfo & { layout: Layout; inputOrder: string[]; outputOrder: string[] }
export type Catalogue = ReadonlyMap<string, ChipInfo>
export type Pin = { id: string; name?: string; output: boolean; offset: Vec; dir: Vec }

export const MAX_NAME_LENGTH = 48

export const emptyLayout = (): Layout => ({
  blocks: new Map(), wires: new Map(), junctions: new Map()
})
export const key = (v: Vec) => v.join(',')
export function regionBounds([a, b]: Region): Region {
  return [
    [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])],
    [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])]
  ]
}
export const plus = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const lengthSquared = (a: Vec, b: Vec) =>
  (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2
export const turn = (rotation: number) => ((rotation % 4) + 4) % 4

export function rotate([x, y, z]: Vec, rotation: number): Vec {
  switch (rotation) {
    case 1: return [-z, y, x]
    case 2: return [-x, y, -z]
    case 3: return [z, y, -x]
    default: return [x, y, z]
  }
}

export const pin = (block: Block, id: string): PinRef => ({ type: 'pin', block: block.id, pin: id })
export const endpointKey = (end: Endpoint) =>
  end.type === 'pin' ? end.block + ':' + end.pin : end.id

const input = (id: string, z = 0): Pin => ({ id, output: false, offset: [-0.46, 0.43, z], dir: [-1, 0, 0] })
const output = (id: string, z = 0): Pin => ({ id, output: true, offset: [0.46, 0.43, z], dir: [1, 0, 0] })
const nativePins = {
  lever: [output('Y')],
  lamp: [input('A')],
  nand: [input('A', 0.24), input('B', -0.24), output('Y')]
}
const chipPins = new WeakMap<ChipInfo, Pin[]>()

export function localPins(kind: Kind, catalogue: Catalogue): Pin[] {
  if (kind === 'lever' || kind === 'lamp' || kind === 'nand') return nativePins[kind]
  const chip = catalogue.get(kind)
  if (!chip) throw Error('Componente sconosciuto.')
  let pins = chipPins.get(chip)
  if (!pins) {
    pins = [
      ...Array.from({ length: chip.inputs }, (_, i) => ({ ...input('I' + (i + 1), i), name: chip.inputNames?.[i] })),
      ...Array.from({ length: chip.outputs }, (_, i) => ({ ...output('O' + (i + 1), i), name: chip.outputNames?.[i] }))
    ]
    chipPins.set(chip, pins)
  }
  return pins
}

export function footprint(block: Pick<Block, 'kind' | 'pos' | 'rotation'>, catalogue: Catalogue): Vec[] {
  const chip = catalogue.get(block.kind)
  const size = chip ? Math.max(1, chip.inputs, chip.outputs) : 1
  return Array.from({ length: size }, (_, i) => plus(block.pos, rotate([0, 0, i], block.rotation)))
}

export class OccupiedCell extends Error {
  constructor(readonly first: string, readonly second: string, readonly address: string) {
    super('Una cella dell’impronta è occupata.')
  }
}

export function occupancy(blocks: Iterable<Block>, catalogue: Catalogue): Map<string, Block> {
  const cells = new Map<string, Block>()
  for (const block of blocks) {
    for (const cell of footprint(block, catalogue)) {
      const address = key(cell)
      const other = cells.get(address)
      if (other) throw new OccupiedCell(other.id, block.id, address)
      cells.set(address, block)
    }
  }
  return cells
}

export function pinPosition(block: Block, contact: Pin): Vec {
  return plus(block.pos, rotate(contact.offset, block.rotation))
}

export function endpointPosition(layout: Layout, catalogue: Catalogue, end: Endpoint): Vec {
  if (end.type === 'junction') {
    const pos = layout.junctions.get(end.id)
    if (pos) return pos
  } else {
    const block = layout.blocks.get(end.block)
    const contact = block && localPins(block.kind, catalogue).find(p => p.id === end.pin)
    if (block && contact) return pinPosition(block, contact)
  }
  throw Error('Il contatto non esiste più.')
}

export function closestPoint(a: Vec, b: Vec, p: Vec): Vec {
  const d: Vec = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
  const t = Math.max(0, Math.min(1, (
    (p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1] + (p[2] - a[2]) * d[2]
  ) / (lengthSquared(a, b) || 1)))
  return [a[0] + t * d[0], a[1] + t * d[1], a[2] + t * d[2]]
}

export function cleanBends(from: Vec, bends: Vec[], to: Vec): Vec[] {
  const points: Vec[] = []
  let previous = from
  for (const point of bends) {
    if (lengthSquared(previous, point) < 1e-8) continue
    points.push(point)
    previous = point
  }
  if (points.length && lengthSquared(previous, to) < 1e-8) points.pop()
  return points
}
