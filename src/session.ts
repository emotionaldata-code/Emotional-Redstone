import { loadExample, type Example } from './examples'
import { Lab, Library } from './lab'
import type { Attachment, ChipInfo, Layout, Placement, Vec } from './world'

export type Action =
  | { type: 'place'; placement: Placement }
  | { type: 'remove' | 'rotate' | 'toggle'; id: string }
  | { type: 'rename-port'; id: string; name: string }
  | { type: 'connect'; from: Attachment; to: Attachment; bends: Vec[] }
  | { type: 'run' | 'step' | 'project' | 'discard' }
  | { type: 'save'; name: string }
  | { type: 'rate'; rate: number }
  | { type: 'example'; example: Example }
export type Command = { world: number; request: number; action: Action }
type Header = { world: number; tick: number; running: boolean; rate: number; request?: number }
export type Snapshot = Header & {
  type: 'snapshot'
  project: boolean
  catalogue: ChipInfo[]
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

type World = { id: number; lab: Lab; running: boolean; rate: number }
export const MAX_RATE = 1000

export class Session {
  private library = new Library()
  private main: World = { id: 1, lab: new Lab(this.library), running: true, rate: 8 }
  private active = this.main
  private nextWorld = 1
  private elapsed = 0

  private header(request?: number): Header {
    const { id, lab, running, rate } = this.active
    return { world: id, tick: lab.sim.tick, running, rate, request }
  }

  snapshot(request?: number): Snapshot {
    const { lab } = this.active
    return {
      ...this.header(request), type: 'snapshot', project: this.active !== this.main,
      catalogue: this.library.list(), layout: lab.layout, values: lab.sim.values,
      contacts: lab.sim.graph.contacts, wires: lab.sim.graph.wires, drivers: lab.sim.graph.drivers, levers: lab.sim.levers
    }
  }

  private advance(ticks: number, request?: number): Update {
    const values = new Map<number, number>()
    const { sim } = this.active.lab
    const { visible } = sim.graph
    const dirty = (net: number, value: number) => { if (visible[net]) values.set(net, value) }
    for (let i = 0; i < ticks; i++) sim.step('auto', dirty)
    return { ...this.header(request), type: 'signals', values: [...values] }
  }

  frame(ms: number): Update | undefined {
    if (!this.active.running) return
    this.elapsed += Math.min(ms, 250) * this.active.rate / 1000
    const ticks = Math.floor(this.elapsed)
    if (!ticks) return
    this.elapsed -= ticks
    return this.advance(ticks)
  }

  command({ world, request, action }: Command): Update | undefined {
    if (world !== this.active.id) return
    const { lab } = this.active
    try {
      switch (action.type) {
        case 'place': lab.place(action.placement); break
        case 'remove': lab.remove(action.id); break
        case 'rotate': lab.rotate(action.id); break
        case 'rename-port':
          if (this.active === this.main) throw Error('Apri prima un progetto chip.')
          lab.renamePort(action.id, action.name)
          break
        case 'connect': lab.connect(action.from, action.to, action.bends); break
        case 'toggle':
          lab.sim.toggle(action.id)
          return {
            ...this.header(request), type: 'signals', values: [],
            lever: [action.id, lab.sim.levers.get(action.id)!]
          }
        case 'run':
          this.active.running = !this.active.running
          this.elapsed = 0
          return this.advance(0, request)
        case 'step':
          this.active.running = false
          this.elapsed = 0
          return this.advance(1, request)
        case 'rate':
          if (!Number.isInteger(action.rate) || action.rate < 1 || action.rate > MAX_RATE)
            throw Error('Velocità non valida.')
          this.active.rate = action.rate
          this.elapsed = 0
          return this.advance(0, request)
        case 'project':
          if (this.active !== this.main) throw Error('Un progetto è già aperto.')
          this.active = { id: ++this.nextWorld, lab: new Lab(this.library), running: this.main.running, rate: this.main.rate }
          this.elapsed = 0
          break
        case 'save':
        case 'discard':
          if (this.active === this.main) throw Error('Apri prima un progetto.')
          if (action.type === 'save') this.library.create(action.name, lab.layout)
          this.active = this.main
          this.elapsed = 0
          break
        case 'example':
          if (lab.layout.blocks.size || lab.layout.wires.size)
            throw Error('Carica l’esempio su un banco vuoto.')
          loadExample(lab, action.example)
          break
      }
      return this.snapshot(request)
    } catch (error) {
      return {
        ...this.header(request), type: 'error',
        message: error instanceof Error ? error.message : 'Comando non riuscito.'
      }
    }
  }
}
