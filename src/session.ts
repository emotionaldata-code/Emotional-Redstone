import type { Word } from './bus'
import { Lab, Library, type Edit } from './lab'
import { isCpu, Runtime, type DebugState, type Step } from './program/runtime'
import type { ProgramFile } from './program/translate'
import type { Simulation, Simulator } from './simulator'
import type { Attachment, ChipInfo, Layout, Placement, Region, Vec } from './world'

export type Action =
  | { type: 'load'; words: number[]; input: number[]; breakpoints: number[]; run: boolean }
  | { type: 'debug'; op: 'pause' | 'continue' | Step | 'stop' | 'ram'; breakpoints?: number[]; ramStart?: number }
  | { type: 'inspect'; id?: string }
  | { type: 'set'; id: string; value: Word }
  | { type: 'place'; placement: Placement }
  | { type: 'remove' | 'rotate' | 'toggle'; id: string }
  | { type: 'rename-port'; id: string; name: string }
  | { type: 'connect'; from: Attachment; to: Attachment; bends: Vec[] }
  | { type: 'pause' | 'continue' | 'step' }
  | { type: 'create-chip'; name: string; region: Region }
  | { type: 'rate'; rate: number }
export type Command = { request: number; action: Action }
type Header = { effective: number; tick: number; running: boolean; rate: number; request?: number; debug?: DebugState }
export type Snapshot = Header & {
  type: 'snapshot'
  cpu: boolean
  demo?: ProgramFile
  catalogue: ChipInfo[]
  placedChips: ChipInfo[]
  layout: Layout
  path: string[]
  contacts: Map<string, number[]>
  wires: Map<string, number[]>
  drivers: Map<number, string>
  values: Uint8Array
  levers: Map<string, number>
}
export type Update = Snapshot | (Header & (
  | { type: 'signals'; values: [number, number][]; lever?: [string, number] }
  | { type: 'error'; message: string }
))

export const DEFAULT_RATE = 10_000
export const MAX_RATE = 1_000_000
export const rates = { debug: 2_000, normale: 50_000, veloce: 100_000, turbo: MAX_RATE }
export type Checkpoint = { demo?: ProgramFile; circuit: Edit; simulation: Simulation; running: boolean; rate: number }

export class Session {
  readonly lab: Lab
  readonly demo?: ProgramFile
  private running: boolean
  private rate: number
  private elapsed = 0
  private sampleMs = 0
  private sampleTicks = 0
  private effective = 0
  private path: string[] = []
  private lens?: { nets: number[]; values: Uint8Array }
  private debug?: { runtime: Runtime; original: Simulator; ramStart: number; outputStart: number }

  constructor(library = new Library(), saved?: Checkpoint) {
    this.demo = saved?.demo
    this.lab = new Lab(library, saved?.circuit, saved?.simulation)
    this.running = saved?.running ?? true
    this.rate = saved?.rate ?? DEFAULT_RATE
  }

  checkpoint(): Checkpoint {
    return {
      demo: this.demo, circuit: this.lab.checkpoint(), simulation: (this.debug?.original ?? this.lab.sim).checkpoint(),
      running: this.running, rate: this.rate
    }
  }

  get debugging() { return !!this.debug }
  private get active() { return this.debug?.runtime.running ?? this.running }

  status(request?: number): Header {
    const header: Header = { effective: this.effective, tick: this.lab.sim.tick, running: this.active, rate: this.rate, request }
    if (this.debug) {
      const { runtime, ramStart, outputStart } = this.debug
      header.debug = runtime.state(ramStart, outputStart)
      this.debug.outputStart = header.debug.outputStart + header.debug.output.length
    }
    return header
  }

  snapshot(request?: number): Snapshot {
    const { lab } = this
    const { sim, library } = lab
    let layout = lab.layout
    let surface: Pick<typeof sim.graph, 'instances' | 'contacts' | 'wires' | 'ports'> = sim.graph
    const path: string[] = []
    const levels: Int32Array[] = []
    for (const id of this.path) {
      const kind = layout.blocks.get(id)?.kind
      const chip = kind && library.chips.get(kind)
      if (!chip) throw Error('Punta un chip.')
      levels.unshift(surface.instances.get(id)!)
      layout = chip.layout
      surface = library.schemas.get(chip.id)!
      path.push(chip.name)
    }
    const nets = levels.length ? Array.from({ length: surface.ports }, (_, i) =>
      levels.reduce((n, indices) => indices[n], i)) : undefined
    this.lens = nets && { nets, values: Uint8Array.from(nets, n => sim.values[n]) }
    const placed = new Set([...layout.blocks.values()].map(block => block.kind))
    return {
      ...this.status(request), type: 'snapshot', path, demo: this.demo, cpu: !nets && isCpu(lab),
      catalogue: library.list(),
      placedChips: library.list(chip => library.hidden.has(chip.id) && placed.has(chip.id)),
      layout, values: this.lens?.values.slice() ?? sim.values.subarray(0, sim.graph.ports),
      contacts: surface.contacts, wires: surface.wires,
      drivers: nets ? new Map() : sim.graph.drivers, levers: nets ? new Map() : sim.levers
    }
  }

  private signals(values: [number, number][], request?: number): Update {
    if (this.lens) {
      const lens = this.lens
      values.length = 0
      lens.nets.forEach((net, i) => {
        const bit = this.lab.sim.values[net]
        if (lens.values[i] !== bit) values.push([i, lens.values[i] = bit])
      })
    }
    return { ...this.status(request), type: 'signals', values }
  }

  private resetRate() {
    this.elapsed = this.sampleMs = this.sampleTicks = this.effective = 0
  }

  frame(ms: number): Update | undefined {
    if (!this.active) return
    this.sampleMs += ms
    this.elapsed += Math.min(ms, 250) * this.rate / 1000
    const ticks = Math.floor(this.elapsed)
    if (!ticks) return
    this.elapsed -= ticks
    // Bound a room's share of the 25 ms server frame. Under load the
    // simulated clock slows down instead of accumulating catch-up work.
    const before = this.lab.sim.tick
    const update = this.signals((this.debug?.runtime ?? this.lab.sim).advance(ticks, 8))
    if (!this.active) {
      this.resetRate()
      update.effective = 0
      return update
    }
    this.sampleTicks += update.tick - before
    if (this.sampleMs >= 500) {
      this.effective = update.effective = Math.round(this.sampleTicks * 1000 / this.sampleMs)
      this.sampleTicks = this.sampleMs = 0
    }
    return update
  }

  command({ request, action }: Command): Update {
    const { lab } = this
    try {
      if (action.type === 'inspect') {
        const before = this.path
        this.path = action.id ? [...before, action.id] : before.slice(0, -1)
        try { return this.snapshot(request) } catch (error) { this.path = before; throw error }
      }
      const controls = ['pause', 'step', 'continue', 'rate', 'debug']
      if (this.path.length && !controls.includes(action.type))
        throw Error('Ispezione in sola lettura.')
      if (action.type === 'load') {
        const original = this.debug?.original ?? lab.sim
        const runtime = new Runtime(lab, action.words, action.input, action.breakpoints)
        this.debug = { runtime, original, ramStart: 0, outputStart: 0 }
        if (action.run) runtime.resume()
        this.resetRate()
        return this.snapshot(request)
      }
      if (this.debug && action.type !== 'rate') {
        const { runtime } = this.debug
        if (action.type === 'debug' && action.op === 'ram') {
          this.debug.ramStart = action.ramStart ?? 0
          return this.signals([], request)
        }
        const op = action.type === 'debug' ? action.op : action.type
        let values: [number, number][] = []
        switch (op) {
          case 'stop':
            lab.sim = this.debug.original
            this.debug = undefined
            this.resetRate()
            return this.snapshot(request)
          case 'pause': runtime.pause(); break
          case 'continue': runtime.resume(action.type === 'debug' ? action.breakpoints : undefined); break
          case 'step': values = runtime.step('tick'); break
          case 'tick': case 'cycle': case 'instruction': values = runtime.step(op); break
          default: throw Error('Ferma il programma prima di modificare il circuito.')
        }
        this.resetRate()
        return this.signals(values, request)
      }
      switch (action.type) {
        case 'debug': throw Error('Carica prima un programma.')
        case 'set':
          lab.sim.set(action.id, action.value)
          return this.snapshot(request)
        case 'place':
          if (lab.library.hidden.has(action.placement.kind)) throw Error('Chip non disponibile nell’inventario.')
          lab.place(action.placement)
          break
        case 'remove': lab.remove(action.id); break
        case 'rotate': lab.rotate(action.id); break
        case 'rename-port': lab.renamePort(action.id, action.name); break
        case 'connect': lab.connect(action.from, action.to, action.bends); break
        case 'toggle':
          lab.sim.toggle(action.id)
          return {
            ...this.status(request), type: 'signals', values: [],
            lever: [action.id, lab.sim.levers.get(action.id)!]
          }
        case 'pause':
        case 'continue': {
          const running = action.type === 'continue'
          if (this.running !== running) this.resetRate()
          this.running = running
          return this.signals([], request)
        }
        case 'step':
          this.running = false
          this.resetRate()
          return this.signals(lab.sim.advance(1), request)
        case 'rate':
          if (!Number.isInteger(action.rate) || action.rate < 1 || action.rate > MAX_RATE)
            throw Error('Velocità non valida.')
          this.rate = action.rate
          this.resetRate()
          return this.signals([], request)
        case 'create-chip':
          lab.library.create(action.name, lab.capture(action.region))
          break
      }
      return this.snapshot(request)
    } catch (error) {
      return {
        ...this.status(request), type: 'error',
        message: error instanceof Error ? error.message : 'Comando non riuscito.'
      }
    }
  }
}
