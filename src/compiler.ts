import { endpointKey, localPins, type Catalogue, type Chip, type Layout } from './world'

class Nets {
  private parents: number[] = []
  add(): number {
    const index = this.parents.length
    this.parents.push(index)
    return index
  }
  root(n: number): number {
    while (this.parents[n] !== n) {
      this.parents[n] = this.parents[this.parents[n]]
      n = this.parents[n]
    }
    return n
  }
  join(a: number, b: number) {
    this.parents[this.root(a)] = this.root(b)
  }
}

type Gate = { id: string; a: number; b: number; out: number }
export type ChipSchema = {
  count: number
  gates: readonly Readonly<Gate>[]
  access: readonly number[]
}
export type Graph = {
  count: number
  gateIds: string[]
  a: Int32Array
  b: Int32Array
  outputs: Int32Array
  levers: Map<string, number>
  contacts: Map<string, number>
  wires: Map<string, number>
  drivers: Map<number, string>
  visible: Uint8Array
  fanout: { offsets: Uint32Array; groups: Uint32Array; a: Uint32Array; b: Uint32Array }
}

function flatten(layout: Layout, catalogue: Catalogue, schemas: ReadonlyMap<string, ChipSchema>, chip?: Chip) {
  const nets = new Nets()
  const contacts = new Map<string, number>()
  const gates: Gate[] = []
  const levers = new Map<string, number>()
  const wires = new Map<string, number>()
  for (const block of layout.blocks.values()) {
    const pins = localPins(block.kind, catalogue)
    const local = pins.map(p => {
      const index = nets.add()
      contacts.set(block.id + ':' + p.id, index)
      return index
    })
    switch (block.kind) {
      case 'lever':
        levers.set(block.id, local[0])
        break
      case 'lamp':
        break
      case 'nand':
        gates.push({ id: block.id, a: local[0], b: local[1], out: local[2] })
        break
      default: {
        const child = schemas.get(block.kind)!
        const indices = Array.from({ length: child.count }, () => nets.add())
        child.access.forEach((net, i) => nets.join(indices[net], local[i]))
        for (const gate of child.gates) {
          gates.push({
            id: block.id + '/' + gate.id, a: indices[gate.a],
            b: indices[gate.b], out: indices[gate.out]
          })
        }
      }
    }
  }
  for (const id of layout.junctions.keys()) contacts.set(id, nets.add())
  for (const wire of layout.wires.values()) {
    const from = contacts.get(endpointKey(wire.from))
    const to = contacts.get(endpointKey(wire.to))
    if (from === undefined || to === undefined) throw Error('Il contatto non esiste più.')
    nets.join(from, to)
    wires.set(wire.id, from)
  }
  const compact = new Map<number, number>()
  function net(index: number) {
    const root = nets.root(index)
    let id = compact.get(root)
    if (id === undefined) {
      id = compact.size
      compact.set(root, id)
    }
    return id
  }
  for (const [id, index] of contacts) contacts.set(id, net(index))
  for (const [id, index] of wires) wires.set(id, net(index))
  for (const [id, index] of levers) levers.set(id, net(index))
  for (const gate of gates) {
    gate.a = net(gate.a)
    gate.b = net(gate.b)
    gate.out = net(gate.out)
  }
  // Project levers reserve input drivers. They disappear when the chip is instantiated.
  const drivers = new Map<number, string>()
  function drive(net: number, id: string) {
    if (drivers.has(net)) throw Error('La rete ha già un’uscita pilota.')
    drivers.set(net, id)
  }
  for (const [id, net] of levers) drive(net, id)
  for (const gate of gates) drive(gate.out, gate.id)
  const access = chip ? [
    ...chip.inputOrder.map(id => levers.get(id)!),
    ...chip.outputOrder.map(id => contacts.get(id + ':A')!)
  ] : []
  return { count: compact.size, gates, contacts, wires, levers, drivers, access }
}

export function compileChip(chip: Chip, catalogue: Catalogue, schemas: ReadonlyMap<string, ChipSchema>): ChipSchema {
  const { count, gates, access } = flatten(chip.layout, catalogue, schemas, chip)
  return { count, gates, access }
}

export function compile(layout: Layout, catalogue: Catalogue, schemas: ReadonlyMap<string, ChipSchema>): Graph {
  const { count, gates, contacts, wires, levers, drivers } = flatten(layout, catalogue, schemas)
  // A net touches a word at most once. Consecutive gates share the same record
  // even when that net drives both sides or only some of the positions.
  type Target = { group: number; a: number; b: number }
  const readers: Target[][] = Array.from({ length: count }, () => [])
  function add(net: number, group: number, bit: number, side: 'a' | 'b') {
    const targets = readers[net]
    let target = targets.at(-1)
    if (target?.group !== group) {
      target = { group, a: 0, b: 0 }
      targets.push(target)
    }
    target[side] |= bit
  }
  gates.forEach((gate, index) => {
    const group = index >>> 5
    const bit = 1 << (index & 31)
    add(gate.a, group, bit, 'a')
    add(gate.b, group, bit, 'b')
  })
  const offsets = new Uint32Array(count + 1)
  for (let net = 0; net < count; net++) offsets[net + 1] = offsets[net] + readers[net].length
  const groups = new Uint32Array(offsets[count])
  const a = new Uint32Array(groups.length)
  const b = new Uint32Array(groups.length)
  let index = 0
  for (const targets of readers) {
    for (const target of targets) {
      groups[index] = target.group
      a[index] = target.a
      b[index++] = target.b
    }
  }
  const visible = new Uint8Array(count)
  for (const net of contacts.values()) visible[net] = 1
  return {
    count, contacts, wires, levers, drivers, visible, gateIds: gates.map(g => g.id),
    a: Int32Array.from(gates, g => g.a), b: Int32Array.from(gates, g => g.b),
    outputs: Int32Array.from(gates, g => g.out),
    fanout: { offsets, groups, a, b }
  }
}
