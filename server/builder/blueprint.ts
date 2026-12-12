import type { Graph } from '../../src/compiler'
import type { Lab, Library } from '../../src/lab'
import { RoutedNets } from '../../src/routing'
import {
  endpointKey, localPins, pin, type Attachment, type Endpoint, type Layout, type Wire
} from '../../src/world'
import { fail, Failure, type Blueprint } from './contracts'
import { resolve, warnings } from './inspect'

function checkSize(lab: Lab, blocks: typeof lab.layout.blocks) {
  let size = 0
  for (const { kind } of blocks.values()) {
    const schema = lab.library.schemas.get(kind)
    size += schema ? schema.gates.length + schema.count : 4
    if (size > 500_000) fail('limit', 'Circuito troppo grande.', [kind], 'Riduci le istanze o le reti interne.', 413)
  }
}

export function route(layout: Layout, library: Library, graph: Graph, automatic = new Set<string>()) {
  const deadline = performance.now() + 4000
  const guard = () => {
    if (performance.now() > deadline) fail('limit', 'Tempo di routing esaurito.', [], 'Riduci il batch.', 413)
  }
  const routes = new RoutedNets(layout, library.chips, guard)
  // Reserve pin exits before routing to avoid enclosing a later wire.
  for (const block of layout.blocks.values()) {
    for (const p of localPins(block, library.chips)) {
      const end = pin(block, p.id)
      const id = endpointKey(end)
      const lead = routes.lead(end)
      routes.reserve([lead, lead], graph.contacts.get(id)!.join(), id)
    }
  }
  function draw(w: Wire, auto: boolean) {
    guard()
    const net = graph.wires.get(w.id)!.join()
    const refs = [w.id, endpointKey(w.from), endpointKey(w.to)]
    const path = auto ? routes.automatic(w, net) : routes.wire(w)
    if (path.length < 2 || (!auto && w.bends.some(p => routes.point(p) !== p)))
      fail('route', 'Percorso non realizzabile.', refs, 'Lascia spazio ai pin e sposta le curve fuori dai componenti.')
    const conflict = routes.conflict(path, net)
    if (conflict) fail('crossing', 'Contatto fra reti distinte.', [...refs, conflict], 'Separa i percorsi in quota.')
    if (auto) layout.wires.set(w.id, { ...w, bends: path.slice(1, -1) })
    routes.reserve(path, net, w.id)
  }
  for (const w of layout.wires.values()) if (!automatic.has(w.id)) draw(w, false)
  for (const id of automatic) draw(layout.wires.get(id)!, true)
}

export function build(lab: Lab, request: Blueprint) {
  const { library } = lab
  const ids = new Map<string, string>()
  const wires = new Map<string, string[]>()
  const automatic = new Set<string>()
  const catalogue = library.list()
  lab.batch((edit, place, connect) => {
    const { layout } = edit
    const { blocks, junctions } = layout
    if (request.mode === 'replace') {
      blocks.clear()
      layout.wires.clear()
      junctions.clear()
    }
    const removed = new Set<string>()
    for (const id of request.remove) {
      if (blocks.delete(id)) removed.add(id)
      else if (!layout.wires.delete(id)) fail('unknown', 'Elemento da rimuovere inesistente.', [id], 'Usa un ID reale.')
    }
    const used = new Set<string>()
    for (const w of layout.wires.values()) {
      if ([w.from, w.to].some(e => e.type === 'pin' && removed.has(e.block))) layout.wires.delete(w.id)
      else { used.add(endpointKey(w.from)); used.add(endpointKey(w.to)) }
    }
    for (const id of junctions.keys()) if (!used.has(id)) junctions.delete(id)
    for (const change of request.update) {
      const b = blocks.get(change.id)
      if (!b) fail('unknown', 'Componente inesistente.', [change.id], 'Usa un ID reale.')
      if (change.name && b.kind !== 'lever' && b.kind !== 'lamp')
        fail('name', 'Componente non rinominabile.', [b.id], 'Rinomina solo leve o lampade.')
      blocks.set(b.id, { ...b, ...change })
    }
    for (const item of request.components) {
      if (ids.has(item.id) || (request.mode === 'append' && lab.layout.blocks.has(item.id)))
        fail('duplicate', 'ID duplicato.', [item.id], 'Scegli un simbolo libero.')
      const kind = 'chip' in item ? resolve(catalogue, item.chip, 'Chip').id : item.kind
      const { id, ...placement } = item
      const block = place('chip' in placement ? { kind, pos: item.pos, rotation: item.rotation } : placement)
      if ('name' in item) block.name = item.name
      ids.set(item.id, block.id)
    }
    checkSize(lab, blocks)
    const routes = new RoutedNets(layout, library.chips)
    function contact(ref: string, output: boolean): Endpoint {
      if (output && junctions.has(ref)) return { type: 'junction', id: ref }
      const dot = ref.indexOf('.')
      const symbol = ref.slice(0, dot)
      const block = blocks.get(ids.get(symbol) ?? symbol)
      if (!block || dot < 1) fail('unknown', 'Componente inesistente.', [ref], 'Usa componente.pin.')
      const p = resolve(localPins(block, library.chips), ref.slice(dot + 1), 'Pin')
      if (p.output !== output) fail('direction', 'Direzione del pin incompatibile.', [ref], 'Collega uscita a ingresso.')
      return pin(block, p.id)
    }

    // Group fan-out before placing wires so all destinations share one trunk.
    const edges = request.connections.flatMap((entry, index) => {
      const { id, from, to, bends } = Array.isArray(entry) ? { from: entry[0], to: entry[1] } : entry
      if (id) {
        if (wires.has(id) || layout.wires.has(id)) fail('duplicate', 'Filo duplicato.', [id], 'Usa un ID libero.')
        wires.set(id, [])
      }
      return (Array.isArray(to) ? to : [to]).map(target => ({ id, from, target, bends, index }))
    })
    if (edges.length > 4096) fail('limit', 'Troppi collegamenti.', [], 'Riduci il batch.', 413)
    const count = new Map<string, number>()
    for (const e of edges) if (typeof e.from === 'string' && !e.bends?.length)
      count.set(e.from, (count.get(e.from) ?? 0) + 1)
    const branches = new Map<string, Endpoint>()
    for (const { id, from, target, bends, index } of edges) {
      try {
        let start: Attachment
        if (typeof from === 'string') {
          start = contact(from, true)
          if (start.type === 'pin' && !bends?.length && count.get(from)! > 1) {
            if (!branches.has(from)) {
              const joint = { type: 'junction', id: 'j' + ++edit.serial } as const
              junctions.set(joint.id, routes.lead(start))
              connect(start, joint)
              branches.set(from, joint)
            }
            start = branches.get(from)!
          }
        } else {
          const wire = wires.get(from.wire)?.[0] ?? from.wire
          automatic.delete(wire)
          start = { type: 'tap', ...from, wire }
        }
        const wire = connect(start, contact(target, false), bends)
        if (!bends?.length) automatic.add(wire)
        if (id) wires.get(id)!.push(wire)
      } catch (error) {
        const path = 'connections.' + index
        if (error instanceof Failure) throw new Failure({ ...error.issue, path, refs: [typeof from === 'string' ? from : from.wire, target] })
        throw new Failure({ code: 'connection', message: (error as Error).message, refs: [target], path,
          hint: 'Verifica il segmento e i contatti.' })
      }
    }
  }, (layout, graph) => route(layout, library, graph, automatic))
  return {
    ids: Object.fromEntries(ids), wires: Object.fromEntries(wires),
    warnings: warnings(lab.layout, library, lab.sim.graph)
  }
}
