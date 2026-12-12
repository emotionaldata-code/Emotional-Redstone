import { jsonWord, readBus } from './bus'
import { compile, compileChip, type ChipSchema, type Graph } from './compiler'
import { Simulator, type Simulation } from './simulator'
import {
  cleanBends, closestPoint, emptyLayout, endpointKey, endpointPosition, key, lengthSquared,
  footprint, localPins, MAX_NAME_LENGTH, occupancy, regionBounds, turn,
  type Attachment, type Block, type Chip, type ChipInfo, type Endpoint, type Layout,
  type Vec, type Placement, type Region
} from './world'
import { WireRoutes } from './routing'

export class Library {
  readonly chips = new Map<string, Chip>()
  readonly schemas = new Map<string, ChipSchema>()
  readonly hidden = new Set<string>()

  create(name: string, layout: Layout, listed = true): Chip {
    const label = name.trim()
    if (!label || label.length > MAX_NAME_LENGTH) throw Error(`Usa un nome da 1 a ${MAX_NAME_LENGTH} caratteri.`)
    if (listed && [...this.chips.values()].some(chip => !this.hidden.has(chip.id) && chip.name.toLowerCase() === label.toLowerCase()))
      throw Error('Esiste già un chip con questo nome.')
    const inputOrder: string[] = []
    const outputOrder: string[] = []
    for (const block of layout.blocks.values()) {
      if (block.kind === 'lever') inputOrder.push(block.id)
      if (block.kind === 'lamp') outputOrder.push(block.id)
    }
    const chip: Chip = {
      id: `chip-${this.chips.size + 1}`, name: label, layout: structuredClone(layout),
      inputs: inputOrder.length, outputs: outputOrder.length, inputOrder, outputOrder,
      ports: [...inputOrder, ...outputOrder].map((id, i) => {
        const { name, width = 1 } = layout.blocks.get(id)!
        return { name: name || (i < inputOrder.length ? 'I' + (i + 1) : 'O' + (i - inputOrder.length + 1)), width }
      })
    }
    const schema = compileChip(chip, this.chips, this.schemas)
    this.chips.set(chip.id, chip)
    this.schemas.set(chip.id, schema)
    if (!listed) this.hidden.add(chip.id)
    return chip
  }

  list(include = (chip: Chip) => !this.hidden.has(chip.id)): ChipInfo[] {
    return [...this.chips.values()].filter(include).map(({ id, name, inputs, outputs, ports }) =>
      ({ id, name, inputs, outputs, ports }))
  }
}

type Validate = (layout: Layout, graph: Graph) => void
export type Edit = { layout: Layout; serial: number }

export class Lab {
  layout: Layout
  cells: Map<string, Block>
  sim: Simulator
  private serial: number

  constructor(readonly library = new Library(), saved?: Edit, simulation?: Simulation) {
    this.layout = saved?.layout ?? emptyLayout()
    this.serial = saved?.serial ?? 0
    this.cells = occupancy(this.layout.blocks.values(), library.chips)
    this.sim = new Simulator(compile(this.layout, library.chips, library.schemas), undefined, simulation)
  }

  checkpoint(): Edit { return { layout: this.layout, serial: this.serial } }

  private edit(): Edit {
    return {
      layout: {
        blocks: this.layout.blocks, wires: new Map(this.layout.wires),
        junctions: new Map(this.layout.junctions)
      },
      serial: this.serial
    }
  }

  private commit(edit: Edit, validate?: Validate) {
    const sameBlocks = edit.layout.blocks === this.layout.blocks
    const cells = sameBlocks ? this.cells : occupancy(edit.layout.blocks.values(), this.library.chips)
    const graph = compile(edit.layout, this.library.chips, this.library.schemas, sameBlocks ? this.sim.graph.plan : undefined)
    validate?.(edit.layout, graph)
    this.sim = new Simulator(graph, this.sim)
    this.layout = edit.layout
    this.cells = cells
    this.serial = edit.serial
  }

  batch<T>(build: (edit: Edit, place: (item: Placement) => Block,
    connect: (from: Attachment, to: Attachment, bends?: Vec[]) => string) => T, validate?: Validate): T {
    const edit = this.edit()
    edit.layout.blocks = new Map(this.layout.blocks)
    const result = build(edit, ({ kind, pos, rotation = 0, ...settings }) => {
      if (pos.length !== 3 || !pos.every(Number.isSafeInteger) || pos[1] < 0 || !Number.isInteger(rotation))
        throw Error('Posizione o rotazione non valida.')
      localPins({ kind, ...settings }, this.library.chips)
      const block = { ...settings, id: 'b' + ++edit.serial, kind, pos: [...pos] as Vec, rotation: turn(rotation) }
      edit.layout.blocks.set(block.id, block)
      return block
    }, (from, to, bends = []) => this.addWire(edit, from, to, bends))
    this.commit(edit, validate)
    return result
  }

  placeMany(items: Placement[]): Block[] {
    return this.batch((_edit, place) => items.map(place))
  }

  place(item: Placement): Block {
    return this.placeMany([item])[0]
  }

  capture(region: Region): Layout {
    if (region.length !== 2 || region.some(pos => pos.length !== 3 || !pos.every(Number.isSafeInteger) || pos[1] < 0))
      throw Error('Coordinate della selezione non valide.')
    const [min, max] = regionBounds(region)
    const contains = (pos: Vec) => pos.every((value, i) => value >= min[i] && value <= max[i])
    const captured = emptyLayout()
    for (const block of this.layout.blocks.values()) {
      const cells = footprint(block, this.library.chips)
      if (!cells.some(contains)) continue
      if (!cells.every(contains)) throw Error('Includi tutte le celle dei chip nella selezione.')
      captured.blocks.set(block.id, block)
    }
    if (!captured.blocks.size) throw Error('La selezione è vuota.')
    const inside = (end: Endpoint) => {
      if (end.type === 'pin') return captured.blocks.has(end.block)
      const [x, y, z] = this.layout.junctions.get(end.id)!
      return contains([Math.round(x), Math.floor(y), Math.round(z)])
    }
    for (const wire of this.layout.wires.values()) {
      if (!inside(wire.from) || !inside(wire.to)) continue
      captured.wires.set(wire.id, wire)
      for (const end of [wire.from, wire.to]) {
        if (end.type === 'junction') captured.junctions.set(end.id, this.layout.junctions.get(end.id)!)
      }
    }
    return captured
  }

  rotate(id: string) {
    const block = this.layout.blocks.get(id)
    if (!block) throw Error('Il componente non esiste più.')
    const blocks = new Map(this.layout.blocks).set(id, { ...block, rotation: turn(block.rotation + 1) })
    this.cells = occupancy(blocks.values(), this.library.chips)
    this.layout = { ...this.layout, blocks }
  }

  renamePort(id: string, value: string) {
    const block = this.layout.blocks.get(id)
    if (block?.kind !== 'lever' && block?.kind !== 'lamp') throw Error('Punta una leva o una lampada.')
    const name = value.trim()
    if (name.length > MAX_NAME_LENGTH) throw Error(`Usa al massimo ${MAX_NAME_LENGTH} caratteri.`)
    const renamed = { ...block, name: name || undefined }
    this.layout = { ...this.layout, blocks: new Map(this.layout.blocks).set(id, renamed) }
    this.cells.set(key(block.pos), renamed)
  }

  remove(id: string) {
    const edit = this.edit()
    if (this.layout.blocks.has(id)) {
      edit.layout.blocks = new Map(this.layout.blocks)
      edit.layout.blocks.delete(id)
      for (const wire of edit.layout.wires.values()) {
        if ([wire.from, wire.to].some(end => end.type === 'pin' && end.block === id))
          edit.layout.wires.delete(wire.id)
      }
    } else if (!edit.layout.wires.delete(id)) throw Error('Il collegamento non esiste più.')
    const used = new Set<string>()
    for (const wire of edit.layout.wires.values()) {
      used.add(endpointKey(wire.from))
      used.add(endpointKey(wire.to))
    }
    for (const id of edit.layout.junctions.keys()) if (!used.has(id)) edit.layout.junctions.delete(id)
    this.commit(edit)
  }

  private attach(edit: Edit, target: Attachment): Endpoint {
    const { layout } = edit
    const catalogue = this.library.chips
    if (target.type !== 'tap') {
      endpointPosition(layout, catalogue, target)
      return target
    }
    const wire = layout.wires.get(target.wire)
    if (!wire) throw Error('Il filo non esiste più.')
    const points = new WireRoutes(layout, catalogue).wire(wire)
    const a = points[target.segment]
    const b = points[target.segment + 1]
    if (!a || !b || target.pos.length !== 3 || !target.pos.every(Number.isFinite)) throw Error('Punto del filo non valido.')
    const pos = closestPoint(a, b, target.pos)
    if (target.segment === 0 && lengthSquared(pos, points[0]) < 0.0025) return wire.from
    if (target.segment === points.length - 2 && lengthSquared(pos, points[points.length - 1]) < 0.0025)
      return wire.to
    const junction: Endpoint = { type: 'junction', id: 'j' + ++edit.serial }
    layout.junctions.set(junction.id, pos)
    const left = cleanBends(points[0], points.slice(1, target.segment + 1), pos)
    const right = cleanBends(pos, points.slice(target.segment + 1, -1), points[points.length - 1])
    layout.wires.set(wire.id, { ...wire, bends: left, to: junction })
    const id = 'w' + ++edit.serial
    layout.wires.set(id, { id, from: junction, to: wire.to, bends: right })
    return junction
  }

  connect(from: Attachment, to: Attachment, bends: Vec[] = []) {
    const edit = this.edit()
    const id = this.addWire(edit, from, to, bends)
    this.commit(edit)
    return id
  }

  // Blueprints use the same checks and topology as a single player connection.
  connectMany(edges: { from: Endpoint; to: Endpoint; bends?: Vec[] }[]) {
    const edit = this.edit()
    const ids = edges.map(({ from, to, bends = [] }) => this.addWire(edit, from, to, bends))
    this.commit(edit)
    return ids
  }

  private addWire(edit: Edit, from: Attachment, to: Attachment, bends: Vec[]) {
    if (from.type === 'tap' && to.type === 'tap' && from.wire === to.wire)
      throw Error('I due punti appartengono allo stesso tratto.')
    const a = this.attach(edit, from)
    const b = this.attach(edit, to)
    if (endpointKey(a) === endpointKey(b)) throw Error('Scegli un altro contatto.')
    if (bends.some(p => p.length !== 3 || !p.every(Number.isFinite) || p[1] < 0))
      throw Error('Percorso del filo non valido.')
    const start = endpointPosition(edit.layout, this.library.chips, a)
    const end = endpointPosition(edit.layout, this.library.chips, b)
    const id = 'w' + ++edit.serial
    edit.layout.wires.set(id, { id, from: a, to: b, bends: cleanBends(start, bends, end) })
    return id
  }

  signal(block: Block, name: string) {
    const net = this.sim.graph.contacts.get(endpointKey({ type: 'pin', block: block.id, pin: name }))
    return net === undefined ? 0 : jsonWord(readBus(net, this.sim.values))
  }
}
