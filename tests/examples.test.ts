import { describe, expect, it } from 'vitest'
import { board, loadExample } from '../src/examples'
import { Lab } from '../src/lab'
import { Simulator } from '../src/simulator'
import type { Block } from '../src/world'

const advance = (lab: Lab, ticks: number) => {
  for (let i = 0; i < ticks; i++) lab.sim.step()
}
const set = (lab: Lab, lever: Block, bit: number) => {
  if ((lab.sim.levers.get(lever.id) ?? 0) !== bit) lab.sim.toggle(lever.id)
}

describe('Esempi cablati con sole NAND', () => {
  it('confronta tutti i tick della XOR originale, compressa e annidata, inclusi avvio e impulsi', () => {
    const lab = new Lab()
    const { A, B, S, C, N } = loadExample(lab, 'compare')
    const schema = lab.library.schemas.values().next().value!
    expect(schema.gates).toHaveLength(4)
    const transitions = new Map<number, [number, number]>([
      [6, [1, 1]], [7, [0, 0]], [10, [1, 0]], [11, [0, 0]],
      [16, [0, 1]], [21, [1, 1]], [24, [0, 0]]
    ])
    const trace = [0]
    for (let tick = 1; tick <= 30; tick++) {
      const pair = transitions.get(tick)
      if (pair) {
        set(lab, A, pair[0])
        set(lab, B, pair[1])
      }
      lab.sim.step()
      const bit = lab.signal(S, 'A')
      expect([lab.signal(C, 'A'), lab.signal(N, 'A')], 'tick ' + tick).toEqual([bit, bit])
      trace.push(Number(bit))
    }
    expect(trace.slice(0, 6)).toEqual([0, 1, 0, 0, 0, 0])
    expect(trace.slice(6, 11)).toEqual([0, 0, 1, 0, 0])
    expect(trace.slice(10, 15)).toEqual([0, 0, 1, 0, 0])
    expect(trace[20]).toBe(1)
    expect(trace[30]).toBe(0)
  })

  it('usa la XOR in un mezzo sommatore e due mezzi sommatori per tutte le somme', () => {
    const lab = new Lab()
    const { A, B, I, S, C } = loadExample(lab, 'full')
    const [xor, half] = [...lab.library.chips.values()]
    expect([...half.layout.blocks.values()].some(block => block.kind === xor.id)).toBe(true)
    expect([...lab.layout.blocks.values()].filter(block => block.kind === half.id)).toHaveLength(2)
    for (let i = 0; i < 8; i++) {
      set(lab, A, i & 1)
      set(lab, B, (i >> 1) & 1)
      set(lab, I, (i >> 2) & 1)
      advance(lab, 10)
      const sum = (i & 1) + ((i >> 1) & 1) + ((i >> 2) & 1)
      expect([lab.signal(S, 'A'), lab.signal(C, 'A')]).toEqual([sum & 1, sum >> 1])
    }
    const full = lab.library.create('Sommatore', lab.layout)
    expect(full.inputOrder).toEqual([A.id, B.id, I.id])
    expect(full.outputOrder).toEqual([S.id, C.id])
  })

  it('incapsula un clock autonomo con zero ingressi e zero ritardo di confine', () => {
    const project = new Lab()
    const { Q } = loadExample(project, 'clock')
    const chip = project.library.create('Clock', project.layout)
    expect(chip.inputs).toBe(0)
    const lab = new Lab(project.library)
    const { q } = board(lab, { c: [chip.id, 0, 0], q: ['lamp', 2, 0] }, [['c.O1', 'q']])
    for (let tick = 0; tick < 10; tick++) {
      expect(lab.signal(q, 'A')).toBe(tick & 1)
      expect(lab.signal(q, 'A')).toBe(project.signal(Q, 'A'))
      advance(lab, 1)
      advance(project, 1)
    }
  })

  it('stabilizza il latch D anche da un vecchio salvataggio in oscillazione e conserva le scritture', () => {
    const lab = new Lab()
    const { D, E, Q, N } = board(lab, {
      D: ['lever', 0, 0], E: ['lever', 0, 1], inv: ['nand', 1, 0],
      set: ['nand', 2, 0], reset: ['nand', 2, 1], Q: ['nand', 3, 0], N: ['nand', 3, 1]
    }, [
      ['D', 'inv.A'], ['D', 'inv.B'], ['D', 'set.A'], ['E', 'set.B'],
      ['inv', 'reset.A'], ['E', 'reset.B'], ['set', 'Q.A'], ['N', 'Q.B'],
      ['reset', 'N.A'], ['Q', 'N.B']
    ])
    const state = () => [lab.signal(Q, 'Y'), lab.signal(N, 'Y')]
    lab.sim.advance(25)
    expect(state()).toEqual([0, 1])
    expect(lab.sim.work.changed).toBe(0)
    const saved = lab.sim.checkpoint()
    saved.values[lab.sim.graph.outputs[3]] = 1
    // Both gates used to schedule a falling edge every other tick.
    saved.pending = [3 << 1, 4 << 1]
    lab.sim = new Simulator(lab.sim.graph, undefined, saved)
    lab.sim.advance(20)
    expect(state()).toEqual([0, 1])
    expect(lab.sim.checkpoint().pending).toEqual([])
    for (const bit of [1, 0]) {
      set(lab, D, bit)
      lab.sim.advance(5)
      set(lab, E, 1)
      lab.sim.advance(5)
      set(lab, E, 0)
      lab.sim.advance(5)
      set(lab, D, 1 - bit)
      lab.sim.advance(5)
      expect(state()).toEqual([bit, 1 - bit])
      expect(lab.sim.work.changed).toBe(0)
    }
  })

  it('avvia nuove copie del registro da zero e mantiene due bit indipendenti fino al fronte', () => {
    const project = new Lab()
    const original = loadExample(project, 'register')
    advance(project, 16)
    set(project, original.D, 1)
    advance(project, 12)
    set(project, original.CLK, 1)
    advance(project, 12)
    expect(project.signal(original.Q, 'A')).toBe(1)
    const chip = project.library.create('Registro', project.layout)
    const lab = new Lab(project.library)
    const { da, db, ca, cb, qa, qb } = board(lab, {
      da: ['lever', -2, 0], ca: ['lever', -2, 1], db: ['lever', -2, 4], cb: ['lever', -2, 5],
      a: [chip.id, 0, 0], b: [chip.id, 0, 4], qa: ['lamp', 2, 0], qb: ['lamp', 2, 4]
    }, [
      ['da', 'a.I1'], ['ca', 'a.I2'], ['db', 'b.I1'], ['cb', 'b.I2'], ['a.O1', 'qa'], ['b.O1', 'qb']
    ])
    const bits = () => [lab.signal(qa, 'A'), lab.signal(qb, 'A')]
    expect(bits()).toEqual([0, 0])
    advance(lab, 16)
    expect(bits()).toEqual([0, 0])
    set(lab, da, 1)
    advance(lab, 12)
    set(lab, ca, 1)
    set(lab, cb, 1)
    advance(lab, 12)
    expect(bits()).toEqual([1, 0])
    set(lab, da, 0)
    set(lab, db, 1)
    advance(lab, 12)
    expect(bits()).toEqual([1, 0])
    set(lab, ca, 0)
    set(lab, cb, 0)
    lab.place({ kind: 'lamp', pos: [47, 0, 47] })
    advance(lab, 14)
    expect(bits()).toEqual([1, 0])
    set(lab, ca, 1)
    set(lab, cb, 1)
    advance(lab, 12)
    expect(bits()).toEqual([0, 1])
    expect(project.signal(original.Q, 'A')).toBe(1)
  })
})
