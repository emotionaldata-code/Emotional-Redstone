import { describe, expect, it } from 'vitest'
import type { Graph } from '../src/compiler'
import { Simulator } from '../src/simulator'
import { fanout } from './circuits'

// A complete scan that computes the entire next NAND output vector from a single tick snapshot.
class Reference {
  values: number[]
  private next: number[]
  private desired = new Map<string, number>()

  constructor(private graph: Graph) {
    this.values = Array(graph.count).fill(0)
    this.next = Array(graph.outputs.length).fill(1)
  }

  toggle(id: string) { this.desired.set(id, 1 ^ (this.desired.get(id) ?? 0)) }

  step() {
    this.graph.outputs.forEach((net, i) => { this.values[net] = this.next[i] })
    for (const [id, value] of this.desired) this.values[this.graph.levers.get(id)!] = value
    this.next = Array.from(this.graph.a, (a, i) => 1 ^ (this.values[a] & this.values[this.graph.b[i]]))
  }
}

describe('Motore scalare e parole da 32 bit', () => {
  it.each([31, 32, 33])('riproduce il riferimento a ogni tick con %i NAND e retroazione', size => {
    const { lab, clock, local, data, osc } = fanout(size, true)
    const { graph } = lab.sim
    const reference = new Reference(graph)
    const engines = [new Simulator(graph), new Simulator(graph), new Simulator(graph)]
    const work = { scalar: 0, groups: 0 }
    for (let tick = 0; tick < 38; tick++) {
      const toggles = tick % 8 < 3 ? [clock, data[tick % size], data[(size - 1 + tick) % size]] : [local]
      for (const block of toggles) {
        reference.toggle(block.id)
        engines.forEach(sim => sim.toggle(block.id))
      }
      reference.step()
      const modes = ['auto', 'scalar', 'word'] as const
      engines.forEach((sim, i) => {
        sim.step(modes[i])
        expect([...sim.values], modes[i] + ' al tick ' + sim.tick).toEqual(reference.values)
      })
      const sim = engines[0]
      work.scalar += sim.work.scalar
      work.groups += sim.work.groups
      expect(sim.values[graph.contacts.get(osc.id + ':Y')![0]]).toBe((tick + 1) & 1)
    }
    expect(work.scalar).toBeGreaterThan(0)
    expect(work.groups).toBeGreaterThan(0)
  })

  it('aggiorna il clock condiviso tramite 125 maschere con dati indipendenti e lavoro locale', () => {
    const { lab, clock, local, data } = fanout(4000)
    const sim = lab.sim
    sim.step()
    sim.toggle(local.id)
    sim.step()
    expect(sim.work).toMatchObject({ scalar: 3, groups: 0, fanout: 2 })
    sim.toggle(clock.id)
    sim.toggle(data[3999].id)
    sim.step()
    expect(sim.work).toMatchObject({ groups: 125, packed: 4000, fanout: 127 })
    sim.step()
    const gate = sim.graph.outputs[3999]
    expect(sim.values[gate]).toBe(0)
    expect(sim.values[sim.graph.outputs[3998]]).toBe(1)
  })
})
