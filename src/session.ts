import { Lab, Library, type Edit } from './lab'
import type { Simulation } from './simulator'
import type { Attachment, ChipInfo, Layout, Placement, Region, Vec } from './world'

export type Action =
  | { type: 'place'; placement: Placement }
  | { type: 'remove' | 'rotate' | 'toggle'; id: string }
  | { type: 'rename-port'; id: string; name: string }
  | { type: 'connect'; from: Attachment; to: Attachment; bends: Vec[] }
  | { type: 'pause' | 'continue' | 'step' }
  | { type: 'create-chip'; name: string; region: Region }
  | { type: 'rate'; rate: number }
export type Command = { request: number; action: Action }
type Header = { tick: number; running: boolean; rate: number; request?: number }
export type Snapshot = Header & {
  type: 'snapshot'
  catalogue: ChipInfo[]
  placedChips: ChipInfo[]
  layout: Layout
  contacts: Map<string, number>
  wires: Map<string, number>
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
export type Checkpoint = { circuit: Edit; simulation: Simulation; running: boolean; rate: number }

export class Session {
  readonly lab: Lab
  private running: boolean
  private rate: number
  private elapsed = 0

  constructor(library = new Library(), saved?: Checkpoint) {
    this.lab = new Lab(library, saved?.circuit, saved?.simulation)
    this.running = saved?.running ?? true
    this.rate = saved?.rate ?? DEFAULT_RATE
  }

  checkpoint(): Checkpoint {
    return {
      circuit: this.lab.checkpoint(), simulation: this.lab.sim.checkpoint(),
      running: this.running, rate: this.rate
    }
  }

  status(request?: number): Header {
    return { tick: this.lab.sim.tick, running: this.running, rate: this.rate, request }
  }

  snapshot(request?: number): Snapshot {
    const { lab } = this
    const placed = new Set([...lab.layout.blocks.values()].map(block => block.kind))
    return {
      ...this.status(request), type: 'snapshot',
      catalogue: lab.library.list(),
      placedChips: lab.library.list(chip => lab.library.hidden.has(chip.id) && placed.has(chip.id)),
      layout: lab.layout, values: lab.sim.values.subarray(0, lab.sim.graph.ports),
      contacts: lab.sim.graph.contacts, wires: lab.sim.graph.wires, drivers: lab.sim.graph.drivers, levers: lab.sim.levers
    }
  }

  private advance(ticks: number, request?: number, budgetMs?: number): Update {
    const values = this.lab.sim.advance(ticks, budgetMs)
    return { ...this.status(request), type: 'signals', values }
  }

  frame(ms: number): Update | undefined {
    if (!this.running) return
    this.elapsed += Math.min(ms, 250) * this.rate / 1000
    const ticks = Math.floor(this.elapsed)
    if (!ticks) return
    this.elapsed -= ticks
    // Bound a room's share of the 25 ms server frame. Under load the
    // simulated clock slows down instead of accumulating catch-up work.
    return this.advance(ticks, undefined, 8)
  }

  command({ request, action }: Command): Update {
    const { lab } = this
    try {
      switch (action.type) {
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
          if (this.running !== running) this.elapsed = 0
          this.running = running
          return this.advance(0, request)
        }
        case 'step':
          this.running = false
          this.elapsed = 0
          return this.advance(1, request)
        case 'rate':
          if (!Number.isInteger(action.rate) || action.rate < 1 || action.rate > MAX_RATE)
            throw Error('Velocità non valida.')
          this.rate = action.rate
          this.elapsed = 0
          return this.advance(0, request)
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
