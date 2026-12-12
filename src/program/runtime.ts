import { readBus, type Bus } from '../bus'
import type { Lab } from '../lab'
import { Simulator } from '../simulator'
import { localPins, type Block } from '../world'
import { CLOCK_PERIOD, PROGRAM_MEMORY, PROGRAM_SIZE } from './hardware'

type Status = 'paused' | 'running' | 'breakpoint' | 'halted' | 'fault' | 'limit'
export type DebugState = ReturnType<Runtime['state']>
export type Step = 'tick' | 'cycle' | 'instruction'

const inputs = { Abilita: 1, Reset: 1, Programma: 1, Indirizzo: 16, Codice: 32, Scrivi: 1,
  In: 32, Disponibile: 1, FineInput: 1, RicevitorePronto: 1 }
const outputs = { PC: 16, Istruzione: 32, Out: 32, ConfermaIN: 1, ConfermaOUT: 1, Attesa: 1, Fermo: 1, Errore: 1 }
const required = [PROGRAM_MEMORY, 'Banco 8 registri', 'Salti condizionali', 'Control Unit',
  'CLOCK 2 fasi', 'PC 16 bit', 'IO 32 bit', 'ALU 32 bit', 'Instruction Register', 'Instruction Decoder 32 bit']

export function isCpu({ layout, library }: Pick<Lab, 'layout' | 'library'>) {
  const blocks = [...layout.blocks.values()]
  const ports = (kind: string, widths: Record<string, number>) =>
    Object.entries(widths).every(([name, width]) => blocks.some(b =>
      b.kind === kind && b.name === name && (b.width ?? 1) === width))
  const chips = new Set(blocks.map(b => library.chips.get(b.kind)?.name))
  return required.every(name => chips.has(name)) && (chips.has('RAM 4096x32') || chips.has('RAM 16x32'))
    && ports('lever', inputs) && ports('lamp', outputs)
}

// The register bank and each RAM level place their children in address order.
// Resolve their Q pins through the same instance maps used by chip inspection.
function probes({ layout, library, sim: { graph } }: Lab) {
  const blocks = [...layout.blocks.values()]
  const chip = (b: Block) => library.chips.get(b.kind)
  const find = (name: string) => blocks.find(b => chip(b)?.name === name)!
  const ports = new Map(blocks.map(b => [b.name, b.id]))
  const lamp = (name: string) => graph.contacts.get(ports.get(name) + ':A')!
  const pin = (name: string, port: string) => {
    const b = find(name)
    const p = localPins(b, library.chips).find(p => p.name === port)!
    return graph.contacts.get(b.id + ':' + p.id)!
  }
  function words(b: Block, indices: Int32Array[]): Bus[] {
    const schema = library.schemas.get(b.kind)!
    const result: Bus[] = []
    for (const child of chip(b)!.layout.blocks.values()) {
      const name = chip(child)?.name
      if (name === 'Registro 32 bit') {
        result.push(schema.contacts.get(child.id + ':O1')!.map(n => indices.reduce((i, map) => map[i], n)))
      } else if (name?.startsWith('RAM ')) {
        result.push(...words(child, [schema.instances.get(child.id)!, ...indices]))
      }
    }
    return result
  }
  const bank = (b: Block) => words(b, [graph.instances.get(b.id)!])
  const flag = (name: string) => pin('Salti condizionali', name)[0]
  return {
    ports, pc: lamp('PC'), ir: lamp('Istruzione'), out: lamp('Out'), code: pin(PROGRAM_MEMORY, 'Q'),
    take: lamp('ConfermaIN')[0], send: lamp('ConfermaOUT')[0], halt: lamp('Fermo')[0], error: lamp('Errore')[0],
    execute: pin('Control Unit', 'Esecuzione')[0],
    zero: flag('Zero'), negative: flag('Negativo'), carry: flag('Carry'), overflow: flag('Overflow'), eof: flag('EOF'),
    registers: bank(find('Banco 8 registri')), ram: bank(blocks.find(b => chip(b)?.name.startsWith('RAM '))!)
  }
}

export class Runtime {
  private readonly sim: Simulator
  private readonly pins: ReturnType<typeof probes>
  private status: Status = 'paused'
  private offset = 0
  private executing = false
  private take = false
  private send = false
  private consumed = 0
  private instructions = 0
  private readonly output: number[] = []
  private discarded = 0

  constructor(lab: Lab, words: number[], private input: number[] = [], private breakpoints: number[] = []) {
    if (!isCpu(lab)) throw Error('Apri il mondo CPU 32 bit.')
    if (!words.length || words.length > PROGRAM_SIZE) throw Error('Programma da 1 a ' + PROGRAM_SIZE + ' istruzioni.')
    const invalid = (n: number) => !Number.isInteger(n) || n < -2147483648 || n > 0xffffffff
    if (words.some(invalid) || input.length > 65536 || input.some(invalid)) throw Error('Usa fino a 65536 interi da 32 bit.')

    this.pins = probes(lab)
    const sim = this.sim = new Simulator(lab.sim.graph)
    const settle = () => {
      for (let i = 0; i < 2048 && !sim.stable; i++) sim.step()
      if (!sim.stable) throw Error('Circuito instabile durante il caricamento.')
    }
    this.set('Reset', 1)
    settle()
    this.set('Abilita', 1)
    sim.advance(CLOCK_PERIOD)
    this.set('Abilita', 0)
    this.set('Programma', 1)
    settle()
    words.forEach((value, i) => {
      this.set('Indirizzo', i)
      this.set('Codice', value)
      settle()
      this.set('Scrivi', 1)
      settle()
      this.set('Scrivi', 0)
      settle()
      if (this.word(this.pins.code) !== (value | 0)) throw Error('Errore di scrittura all’indirizzo ' + i)
    })
    this.set('Programma', 0)
    this.set('Reset', 0)
    this.set('RicevitorePronto', 1)
    this.feed()
    settle()
    this.set('Abilita', 1)
    lab.sim = sim
  }

  private set(name: keyof typeof inputs, value: number) { this.sim.set(this.pins.ports.get(name)!, value) }
  private word(bus: Bus) { return Number(readBus(bus, this.sim.values)) | 0 }

  private feed() {
    const eof = this.consumed === this.input.length
    this.set('In', eof ? 0 : this.input[this.consumed])
    this.set('Disponibile', +!eof)
    this.set('FineInput', +eof)
  }

  get running() { return this.status === 'running' }
  private get stopped() { return this.status === 'halted' || this.status === 'fault' }

  resume(breakpoints = this.breakpoints) {
    this.breakpoints = breakpoints
    if (this.stopped || this.running) return
    this.status = this.status !== 'breakpoint' && !this.offset && !this.executing
      && breakpoints.includes(this.word(this.pins.pc)) ? 'breakpoint' : 'running'
  }

  pause() { if (this.running) this.status = 'paused' }

  step(unit: Step) {
    if (this.stopped) return []
    this.status = 'paused'
    const cycles = unit === 'instruction' && !this.executing ? 2 : 1
    return this.run(unit === 'tick' ? 1 : cycles * CLOCK_PERIOD - this.offset)
  }

  advance(ticks: number, budgetMs?: number): [number, number][] {
    return this.running ? this.run(ticks, budgetMs) : []
  }

  private run(ticks: number, budgetMs?: number): [number, number][] {
    const { sim, pins } = this
    const changes = new Map<number, number>()
    const collect = (net: number, bit: number) => {
      if (net >= sim.graph.ports) return
      changes.set(net, bit)
      if (bit && net === pins.take) this.take = true
      if (bit && net === pins.send) this.send = true
    }
    const deadline = budgetMs === undefined ? Infinity : performance.now() + budgetMs
    for (let i = 0; i < ticks && !this.stopped; i++) {
      sim.step('auto', collect)
      if (++this.offset === CLOCK_PERIOD && !this.boundary()) break
      if (budgetMs !== undefined && ((i & 15) === 15 || sim.work.fanout > 512) && performance.now() >= deadline) break
    }
    return [...changes]
  }

  // Read only after Avanza has settled. Acknowledge each peripheral strobe
  // once, even when a frame ends in the middle of its high interval.
  private boundary() {
    const { pins, sim: { values } } = this
    this.offset = 0
    const executed = this.executing
    this.executing = !!values[pins.execute]
    if (this.take) {
      if (this.consumed < this.input.length) this.consumed++
      this.feed()
    }
    if (this.send) {
      this.output.push(this.word(pins.out))
      if (this.output.length > 1024) { this.output.shift(); this.discarded++ }
    }
    this.take = this.send = false
    if (executed) this.instructions++
    if (values[pins.error] || executed === this.executing) this.status = 'fault'
    else if (values[pins.halt]) this.status = 'halted'
    else if (executed && this.running && this.breakpoints.includes(this.word(pins.pc))) this.status = 'breakpoint'
    else if (executed && this.instructions % 1_000_000 === 0) this.status = 'limit'
    else return true
    return false
  }

  state(ramStart = 0, outputStart = 0) {
    const { pins: p, sim: { values } } = this
    ramStart = Math.max(0, Math.min(ramStart, p.ram.length - 16))
    outputStart = Math.max(this.discarded, Math.min(outputStart, this.discarded + this.output.length))
    return {
      status: this.status, phase: this.executing ? 'execute' as const : 'fetch' as const,
      pc: this.word(p.pc), ir: this.word(p.ir) >>> 0, instructions: this.instructions,
      registers: p.registers.map(bus => this.word(bus)),
      flags: { zero: !!values[p.zero], negative: !!values[p.negative], carry: !!values[p.carry],
        overflow: !!values[p.overflow], eof: !!values[p.eof] },
      ramStart, ram: p.ram.slice(ramStart, ramStart + 16).map(bus => this.word(bus)),
      consumed: this.consumed, outputStart, output: this.output.slice(outputStart - this.discarded)
    }
  }
}
