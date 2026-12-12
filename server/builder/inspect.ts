import { jsonWord, readBus } from '../../src/bus'
import type { Graph } from '../../src/compiler'
import { Lab, type Library } from '../../src/lab'
import { WireRoutes } from '../../src/routing'
import {
  dimensions, endpointKey, localPins, pin, pinPosition, type Block, type Chip, type Layout
} from '../../src/world'
import { fail, type CreateChip, type Issue } from './contracts'

export function resolve<T extends { id: string; name?: string }>(items: Iterable<T>, ref: string, type: string): T {
  let found: T | undefined
  let ambiguous = false
  for (const item of items) {
    if (item.id === ref) return item
    if (item.name === ref) {
      ambiguous ||= !!found
      found = item
    }
  }
  if (ambiguous) fail('ambiguous', type + ' ambiguo.', [ref], 'Usa un ID univoco.')
  return found ?? fail('unknown', type + ' inesistente.', [ref], 'Controlla gli ID del mondo o dell’inventario.')
}

export function describe(library: Library, chip: Chip) {
  const { id, name, inputs, outputs, inputOrder, outputOrder } = chip
  const ports = [...inputOrder, ...outputOrder]
  return {
    id, name, inputs, outputs, dimensions: dimensions(inputs, outputs),
    pins: localPins({ kind: id }, library.chips).map((p, i) => ({ ...p, block: ports[i] })),
    nands: library.schemas.get(id)!.gates.length,
    dependencies: [...new Set([...chip.layout.blocks.values()].map(b => b.kind).filter(k => library.chips.has(k)))]
  }
}

export function inspect({ layout, library, sim }: Lab) {
  const routes = new WireRoutes(layout, library.chips)
  const { graph } = sim
  const signal = (nets: number[]) => ({ nets, width: nets.length, value: jsonWord(readBus(nets, sim.values)) })
  return {
    components: [...layout.blocks.values()].map(block => ({
      ...block, state: block.kind === 'lever' ? sim.desired(block.id) : undefined,
      pins: localPins(block, library.chips).map(p => ({
        ...p, pos: pinPosition(block, p), ...signal(graph.contacts.get(endpointKey(pin(block, p.id)))!)
      }))
    })),
    connections: [...layout.wires.values()].map(w => ({ ...w, path: routes.wire(w), ...signal(graph.wires.get(w.id)!) })),
    junctions: [...layout.junctions].map(([id, pos]) => ({ id, pos, ...signal(graph.contacts.get(id)!) })),
    nets: { count: graph.count, visible: graph.ports },
    gates: graph.plan.gateIds.map((id, i) => ({ id, a: graph.a[i], b: graph.b[i], out: graph.outputs[i] }))
  }
}

// Iterative DFS over flattened NAND dependencies, including nested feedback.
function feedback(graph: Graph) {
  const driver = new Int32Array(graph.count).fill(-1)
  graph.outputs.forEach((net, i) => { driver[net] = i })
  const mark = new Uint8Array(graph.outputs.length)
  for (let i = 0; i < mark.length; i++) {
    if (mark[i]) continue
    const stack = [i]
    while (stack.length) {
      const gate = stack.at(-1)!
      const side = mark[gate]++
      if (side >= 2) { stack.pop(); continue }
      const next = driver[(side ? graph.b : graph.a)[gate]]
      if (next < 0 || mark[next] === 3) continue
      if (mark[next]) return graph.plan.gateIds[next]
      stack.push(next)
    }
  }
}

export function warnings(layout: Layout, library: Library, graph: Graph): Issue[] {
  const result: Issue[] = []
  const connected = new Set<string>()
  for (const { from, to } of layout.wires.values()) {
    connected.add(endpointKey(from))
    connected.add(endpointKey(to))
  }
  const sinks = new Set<number>()
  for (const block of layout.blocks.values()) {
    for (const p of localPins(block, library.chips)) {
      if (p.output) continue
      const key = endpointKey(pin(block, p.id))
      const net = graph.contacts.get(key)!
      net.forEach(n => sinks.add(n))
      if (!connected.has(key) || net.some(n => !graph.drivers.has(n))) result.push({
        code: 'floating', message: 'Ingresso senza pilota.', refs: [block.id + '.' + p.id],
        hint: 'Collegalo a un’uscita se non è intenzionale.'
      })
    }
  }
  for (const block of layout.blocks.values()) {
    for (const p of localPins(block, library.chips)) {
      const key = endpointKey(pin(block, p.id))
      if (p.output && (!connected.has(key) || graph.contacts.get(key)!.some(n => !sinks.has(n)))) result.push({
        code: 'unused', message: 'Uscita inutilizzata.', refs: [block.id + '.' + p.id],
        hint: 'Collegala a un ingresso o a una lampada.'
      })
    }
  }
  const loop = feedback(graph)
  if (loop) result.push({
    code: 'feedback', message: 'Retroazione con possibile oscillazione.', refs: [loop],
    hint: 'Verifica la stabilizzazione con una sequenza di reset e impulsi.'
  })
  return result
}

export function capture(lab: Lab, request: CreateChip) {
  const { library } = lab
  const layout = request.region ? lab.capture(request.region) : { ...lab.layout }
  if (!layout.blocks.size) fail('empty', 'Selezione vuota.', [], 'Includi almeno un componente.')
  const blocks = [...layout.blocks.values()]
  function ports(kind: Block['kind'], order: CreateChip['inputs']) {
    const group = blocks.filter(b => b.kind === kind)
    if (!order) return group
    const sorted = order.map(entry => {
      if (typeof entry === 'string') return resolve(group, entry, kind)
      return { ...resolve(group, entry.id, kind), name: entry.name }
    })
    if (sorted.length !== group.length || new Set(sorted.map(p => p.id)).size !== group.length)
      fail('order', 'Ordine non valido.', [kind], 'Elenca tutte le porte del tipo una sola volta.')
    return sorted
  }
  // Library.create reconstructs the interface from block insertion order on every load.
  const sorted = [...ports('lever', request.inputs), ...ports('lamp', request.outputs),
    ...blocks.filter(b => b.kind !== 'lever' && b.kind !== 'lamp')]
  layout.blocks = new Map(sorted.map(b => [b.id, b]))
  return new Lab(library, { layout, serial: 0 })
}
