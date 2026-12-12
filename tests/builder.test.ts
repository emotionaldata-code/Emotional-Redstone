import { expect, it } from 'vitest'
import { Lab } from '../src/lab'
import { build, route } from '../server/builder/blueprint'
import { blueprint, simulate } from '../server/builder/contracts'
import { inspect } from '../server/builder/inspect'
import { run } from '../server/builder/run'

const components = [
  { id: 'a', kind: 'lever', pos: [0, 0, 0] }, { id: 'y', kind: 'lamp', pos: [6, 0, 0] },
  { id: 'b', kind: 'lever', pos: [3, 0, -3], rotation: 1 }, { id: 'z', kind: 'lamp', pos: [3, 0, 3], rotation: 1 }
]
function connect(connections: unknown[]) {
  const lab = new Lab()
  build(lab, blueprint.parse({ mode: 'append', components, connections }))
  return lab
}

it('separa gli incroci in quota e conserva i percorsi nel checkpoint', () => {
  const lab = connect([['a.Y', 'y.A'], ['b.Y', 'z.A']])
  const restored = new Lab(lab.library, lab.checkpoint(), lab.sim.checkpoint())
  route(restored.layout, restored.library, restored.sim.graph)
  const { connections } = inspect(restored)
  expect(connections[0].path).toHaveLength(2)
  expect(connections[1].path.some(p => p[1] > 0.43)).toBe(true)
  expect(() => connect([
    { from: 'a.Y', to: 'y.A', bends: [[3, 0.43, 0]] }, { from: 'b.Y', to: 'z.A', bends: [[3, 0.43, 0]] }
  ])).toThrow('reti distinte')
  expect(() => connect([{ from: 'a.Y', to: 'y.A', bends: [[3, 0.43, 3]] }])).toThrow('Percorso')
})

it('dirama un percorso manuale tramite ID simbolico e legge pin, filo e rete', () => {
  const lab = connect([
    { id: 'line', from: 'a.Y', to: 'y.A', bends: [[2, 0.43, 0]] },
    { from: { wire: 'line', segment: 0, pos: [3, 0.43, 0] }, to: 'z.A' }
  ])
  expect([...lab.layout.junctions.values()]).toEqual([[3, 0.43, 0]])
  expect(run(lab, simulate.parse({ steps: [
    { set: { b1: 1 }, expect: { b2: 0 } },
    { ticks: 1, expect: { b2: 1, 'b4.A': 1, w5: 1, 'net:0': 1 } },
    { ticks: 10 }
  ] }))).toMatchObject({ passed: true, ticks: 11 })
})

it('segnala feedback, pin liberi, oscillazione e budget senza vietare il circuito', () => {
  const lab = new Lab()
  const { warnings } = build(lab, blueprint.parse({
    mode: 'replace', components: [...components, { id: 'osc', kind: 'nand', pos: [10, 0, 1] }],
    connections: [['osc.Y', 'osc.A'], ['osc.Y', 'osc.B']]
  }))
  expect(warnings.map(w => w.code)).toEqual(expect.arrayContaining(['feedback', 'floating', 'unused']))
  expect(run(lab, simulate.parse({ settleTicks: 7, steps: [{ settle: true }] })))
    .toMatchObject({ passed: false, reason: 'unstable', step: 0, ticks: 7, stable: false })
  expect(run(lab, simulate.parse({ maxTicks: 2, steps: [{ pulse: 'b1' }] })))
    .toMatchObject({ passed: false, reason: 'tick_limit', ticks: 2 })
})

it('rifiuta pin sconosciuti, ingressi come sorgente e celle occupate', () => {
  expect(() => connect([['a.X', 'y.A']])).toThrow('Pin inesistente')
  expect(() => connect([['z.A', 'y.A']])).toThrow('incompatibile')
  const lab = connect([])
  expect(() => build(lab, blueprint.parse({ mode: 'append', components: [components[0]] }))).toThrow('occupata')
})

it('un percorso impossibile annulla l’intero batch prima del commit', () => {
  const lab = connect([['a.Y', 'y.A']])
  const before = lab.checkpoint()
  const original = lab.sim
  expect(() => build(lab, blueprint.parse({
    mode: 'append', components: [{ id: 'extra', kind: 'lever', pos: [8, 0, 0] }],
    connections: [{ from: 'b3.Y', to: 'b4.A', bends: [[3, 0.43, 0]] }]
  }))).toThrow('reti distinte')
  expect(lab.checkpoint()).toEqual(before)
  expect(lab.sim).toBe(original)
})

it('produce un impulso completo anche partendo da una leva già alta', () => {
  const lab = connect([['a.Y', 'y.A']])
  expect(run(lab, simulate.parse({ steps: [
    { set: { b1: 1 }, settle: true }, { pulse: 'b1', expect: { b2: 0 } }
  ] }))).toMatchObject({ passed: true, ticks: 4, stable: true })
})
