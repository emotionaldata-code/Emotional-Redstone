import { endpointKey, localPins, type Catalogue, type Chip, type Layout } from './world'

export class DriverConflict extends Error {
  constructor(readonly first: string, readonly second: string) {
    super('La rete ha già un’uscita pilota.')
  }
}

class Nets {
  private parents: Int32Array
  constructor(size: number) {
    this.parents = new Int32Array(size)
    for (let i = 0; i < size; i++) this.parents[i] = i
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
type Surface = {
  contacts: Map<string, number[]>
  wires: Map<string, number[]>
  instances: Map<string, Int32Array>
  ports: number
}
export type ChipSchema = Surface & {
  count: number
  gates: readonly Readonly<Gate>[]
  access: readonly number[]
}
type Gates = { a: Int32Array; b: Int32Array; outputs: Int32Array }
type Plan = Gates & {
  pins: Map<string, number[]>
  instances: Map<string, Int32Array>
  levers: Map<string, number>
  ranges: Map<string, { start: number; end: number }>
  gateIds: string[]
  ports: number
  internal: number
}
export type Graph = Gates & Surface & {
  plan: Plan
  count: number
  levers: Map<string, number>
  drivers: Map<number, string>
  latchControl: Int32Array
  fanout: { offsets: Uint32Array; groups: Uint32Array; a: Uint32Array; b: Uint32Array }
}

// A wire edit only changes port connectivity. Keep internal nets as negative
// offsets so they can follow the visible nets in the original checkpoint order.
function prepare(layout: Layout, catalogue: Catalogue, schemas: ReadonlyMap<string, ChipSchema>): Plan {
  let size = 0
  for (const { kind } of layout.blocks.values()) {
    size += kind === 'nand' ? 1 : schemas.get(kind)?.gates.length ?? 0
  }
  const a = new Int32Array(size)
  const b = new Int32Array(size)
  const outputs = new Int32Array(size)
  const pins = new Map<string, number[]>()
  const instances = new Map<string, Int32Array>()
  const levers = new Map<string, number>()
  const ranges: Plan['ranges'] = new Map()
  const gateIds: string[] = []
  let ports = 0
  let internal = 0
  const empty = new Int32Array(0)
  for (const block of layout.blocks.values()) {
    const { id, kind } = block
    const child = schemas.get(kind)
    const indices = child ? new Int32Array(child.count) : empty
    let cursor = 0
    const local = localPins(block, catalogue).flatMap(pin => {
      const bits = Array.from({ length: pin.width }, () => {
        if (child) return indices[child.access[cursor++]] ||= ++ports
        if (kind === 'splitter' && pin.id !== 'Bus') return pins.get(id + ':Bus')![cursor++]
        return ++ports
      })
      pins.set(id + ':' + pin.id, bits)
      return bits
    })
    if (kind === 'lever') local.forEach((net, i) => levers.set(bitId(id, i), net))
    const start = gateIds.length
    if (kind === 'nand') {
      a[start] = local[0]
      b[start] = local[1]
      outputs[start] = local[2]
      gateIds.push(id)
    } else if (child) {
      // A nested pin can refer to an internal net in any ancestor.
      for (let n = 0; n < indices.length; n++) indices[n] ||= --internal
      instances.set(id, indices)
      for (const gate of child.gates) {
        const i = gateIds.length
        a[i] = indices[gate.a]
        b[i] = indices[gate.b]
        outputs[i] = indices[gate.out]
        gateIds.push(id + '/' + gate.id)
      }
    }
    if (gateIds.length > start) ranges.set(id, { start, end: gateIds.length })
  }
  return { pins, instances, levers, ranges, gateIds, ports, internal: -internal, a, b, outputs }
}

export const bitId = (id: string, bit: number) => bit ? id + '#' + bit : id

function wire(layout: Layout, plan: Plan) {
  // Resolve widths across chains of untyped junctions before joining individual bits.
  const contacts = new Map(plan.pins)
  const links = [...layout.wires.values()].map(w => [endpointKey(w.from), endpointKey(w.to), w.id])
  const neighbours = new Map<string, string[]>()
  for (const [a, b] of links) {
    for (const [from, to] of [[a, b], [b, a]]) {
      if (!layout.junctions.has(from)) continue
      if (!neighbours.has(from)) neighbours.set(from, [])
      neighbours.get(from)!.push(to)
    }
  }
  let size = plan.ports
  for (const id of layout.junctions.keys()) {
    if (contacts.has(id)) continue
    const group = new Set([id])
    let width = 1
    for (const key of group) for (const other of neighbours.get(key) ?? []) {
      if (layout.junctions.has(other)) group.add(other)
      else width = contacts.get(other)?.length ?? width
    }
    const bus = Array.from({ length: width }, () => ++size)
    for (const key of group) contacts.set(key, bus)
  }
  const nets = new Nets(size + 1)
  const wires = new Map<string, number[]>()
  for (const [a, b, id] of links) {
    const from = contacts.get(a), to = contacts.get(b)
    if (!from || !to) throw Error('Il contatto non esiste più.')
    if (from.length !== to.length) throw Error('Larghezze incompatibili, ' + from.length + ' e ' + to.length + ' bit.')
    for (let i = 0; i < from.length; i++) nets.join(from[i], to[i])
  }
  const compact = new Int32Array(size + 1).fill(-1)
  let ports = 0
  for (let i = 1; i <= size; i++) {
    const root = nets.root(i)
    if (compact[root] < 0) compact[root] = ports++
    compact[i] = compact[root]
  }
  for (const [id, bus] of contacts) contacts.set(id, bus.map(n => compact[n]))
  for (const [a, , id] of links) wires.set(id, contacts.get(a)!)
  const levers = new Map<string, number>()
  const drivers = new Map<number, string>()
  function drive(net: number, id: string) {
    if (drivers.has(net)) throw new DriverConflict(drivers.get(net)!, id)
    drivers.set(net, id)
  }
  for (const [id, index] of plan.levers) {
    levers.set(id, compact[index])
    drive(compact[index], id)
  }
  // Internal drivers were already checked when compiling the child.
  const a = new Int32Array(plan.a.length)
  const b = new Int32Array(plan.b.length)
  const outputs = new Int32Array(plan.outputs.length)
  const net = (index: number) => index < 0 ? ports - 1 - index : compact[index]
  for (let i = 0; i < outputs.length; i++) {
    a[i] = net(plan.a[i])
    b[i] = net(plan.b[i])
    outputs[i] = net(plan.outputs[i])
    if (outputs[i] < ports) drive(outputs[i], plan.gateIds[i])
  }
  const instances = new Map([...plan.instances].map(([id, bus]) => [id, bus.map(net)]))
  return { instances, count: ports + plan.internal, ports, a, b, outputs, contacts, wires, levers, drivers }
}

export function compileChip(chip: Chip, catalogue: Catalogue, schemas: ReadonlyMap<string, ChipSchema>): ChipSchema {
  const plan = prepare(chip.layout, catalogue, schemas)
  const { count, a, b, outputs, contacts, wires, ports, instances } = wire(chip.layout, plan)
  const access = [
    ...chip.inputOrder.flatMap(id => contacts.get(id + ':Y')!),
    ...chip.outputOrder.flatMap(id => contacts.get(id + ':A')!)
  ]
  const gates = plan.gateIds.map((id, i) => ({ id, a: a[i], b: b[i], out: outputs[i] }))
  return { count, gates, access, contacts, wires, ports, instances }
}

// Count distinct 32-gate words per net, then fill their masks in place.
function fanout(count: number, { a, b }: Gates) {
  const offsets = new Uint32Array(count + 1)
  const last = new Int32Array(count).fill(-1)
  for (let i = 0; i < a.length; i++) {
    const group = i >>> 5
    if (last[a[i]] !== group) {
      last[a[i]] = group
      offsets[a[i] + 1]++
    }
    if (last[b[i]] !== group) {
      last[b[i]] = group
      offsets[b[i] + 1]++
    }
  }
  for (let net = 0; net < count; net++) offsets[net + 1] += offsets[net]
  const groups = new Uint32Array(offsets[count])
  const left = new Uint32Array(groups.length)
  const right = new Uint32Array(groups.length)
  last.set(offsets.subarray(0, count))
  function add(net: number, gate: number, side: Uint32Array) {
    const group = gate >>> 5
    if (last[net] === offsets[net] || groups[last[net] - 1] !== group) groups[last[net]++] = group
    side[last[net] - 1] |= 1 << (gate & 31)
  }
  for (let i = 0; i < a.length; i++) {
    add(a[i], i, left)
    add(b[i], i, right)
  }
  return { offsets, groups, a: left, b: right }
}

// Identify reciprocal NANDs with two independent controls. Only the second
// gate needs a tie-breaker, and only when both controls are inactive (high).
function latchControls(count: number, { a, b, outputs }: Gates) {
  const driver = new Int32Array(count).fill(-1)
  const control = new Int32Array(outputs.length).fill(-1)
  for (let i = 0; i < outputs.length; i++) {
    if (a[i] !== b[i]) {
      check(i, driver[a[i]], b[i])
      check(i, driver[b[i]], a[i])
    }
    driver[outputs[i]] = i
  }
  function check(i: number, peer: number, input: number) {
    if (peer < 0 || a[peer] === b[peer]) return
    const out = outputs[i]
    const other = a[peer] === out ? b[peer] : b[peer] === out ? a[peer] : -1
    if (other >= 0 && other !== input && other !== outputs[peer] && input !== out) control[i] = other
  }
  return control
}

export function compile(
  layout: Layout, catalogue: Catalogue, schemas: ReadonlyMap<string, ChipSchema>,
  plan = prepare(layout, catalogue, schemas)
): Graph {
  const graph = wire(layout, plan)
  return {
    ...graph, plan, fanout: fanout(graph.count, graph),
    latchControl: latchControls(graph.count, graph)
  }
}
