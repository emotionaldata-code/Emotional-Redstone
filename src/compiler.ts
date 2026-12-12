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
export type ChipSchema = {
  count: number
  gates: readonly Readonly<Gate>[]
  access: readonly number[]
}
type Gates = { a: Int32Array; b: Int32Array; outputs: Int32Array }
type Plan = Gates & {
  pins: Map<string, number>
  levers: Map<string, number>
  ranges: Map<string, { start: number; end: number }>
  gateIds: string[]
  ports: number
  internal: number
}
export type Graph = Gates & {
  plan: Plan
  count: number
  levers: Map<string, number>
  contacts: Map<string, number>
  wires: Map<string, number>
  drivers: Map<number, string>
  ports: number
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
  const pins = new Map<string, number>()
  const levers = new Map<string, number>()
  const ranges: Plan['ranges'] = new Map()
  const gateIds: string[] = []
  let ports = 0
  let internal = 0
  const empty = new Int32Array(0)
  for (const { id, kind } of layout.blocks.values()) {
    const child = schemas.get(kind)
    const indices = child ? new Int32Array(child.count) : empty
    const local = localPins(kind, catalogue).map((pin, i) => {
      // A pass-through chip may expose the same net on multiple pins.
      const net = child ? (indices[child.access[i]] ||= ++ports) : ++ports
      pins.set(id + ':' + pin.id, net)
      return net
    })
    if (kind === 'lever') levers.set(id, local[0])
    const start = gateIds.length
    if (kind === 'nand') {
      a[start] = local[0]
      b[start] = local[1]
      outputs[start] = local[2]
      gateIds.push(id)
    } else if (child) {
      for (const gate of child.gates) {
        const i = gateIds.length
        a[i] = (indices[gate.a] ||= --internal)
        b[i] = (indices[gate.b] ||= --internal)
        outputs[i] = (indices[gate.out] ||= --internal)
        gateIds.push(id + '/' + gate.id)
      }
    }
    if (gateIds.length > start) ranges.set(id, { start, end: gateIds.length })
  }
  return { pins, levers, ranges, gateIds, ports, internal: -internal, a, b, outputs }
}

function wire(layout: Layout, plan: Plan) {
  const size = plan.ports + layout.junctions.size + 1
  const nets = new Nets(size)
  const contacts = new Map(plan.pins)
  const wires = new Map<string, number>()
  let junction = plan.ports
  for (const id of layout.junctions.keys()) contacts.set(id, ++junction)
  for (const wire of layout.wires.values()) {
    const from = contacts.get(endpointKey(wire.from))
    const to = contacts.get(endpointKey(wire.to))
    if (from === undefined || to === undefined) throw Error('Il contatto non esiste più.')
    nets.join(from, to)
    wires.set(wire.id, from)
  }
  const compact = new Int32Array(size).fill(-1)
  let ports = 0
  for (const [id, index] of contacts) {
    const root = nets.root(index)
    if (compact[root] < 0) compact[root] = ports++
    compact[index] = compact[root]
    contacts.set(id, compact[index])
  }
  for (const [id, index] of wires) wires.set(id, compact[index])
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
  return { count: ports + plan.internal, ports, a, b, outputs, contacts, wires, levers, drivers }
}

export function compileChip(chip: Chip, catalogue: Catalogue, schemas: ReadonlyMap<string, ChipSchema>): ChipSchema {
  const plan = prepare(chip.layout, catalogue, schemas)
  const { count, a, b, outputs, levers, contacts } = wire(chip.layout, plan)
  const access = [
    ...chip.inputOrder.map(id => levers.get(id)!),
    ...chip.outputOrder.map(id => contacts.get(id + ':A')!)
  ]
  const gates = plan.gateIds.map((id, i) => ({ id, a: a[i], b: b[i], out: outputs[i] }))
  return { count, gates, access }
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
