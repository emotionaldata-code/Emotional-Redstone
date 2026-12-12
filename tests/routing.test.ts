import { describe, expect, it } from 'vitest'
import { Lab } from '../src/lab'
import { WireRoutes } from '../src/routing'
import { emptyLayout, pin, type Vec } from '../src/world'

describe('Percorsi dei fili', () => {
  it('gira al punto fissato senza ripercorrere il tratto precedente', () => {
    const routes = new WireRoutes(emptyLayout(), new Map())
    const bend: Vec = [2, 0.43, 0]
    const path = routes.path([0, 0.43, 0], [bend], [1, 0.43, 1])
    expect(path).toEqual([[0, 0.43, 0], bend, [2, 0.43, 1], [1, 0.43, 1]])
  })

  it('mantiene la quota del pin anche tra file adiacenti di ostacoli', () => {
    const lab = new Lab()
    const [a, b] = lab.placeMany([
      { kind: 'lever', pos: [-4, 2, 0] }, { kind: 'lamp', pos: [4, 2, 0] }
    ])
    for (const z of [-1, 0, 1]) lab.place({ kind: 'nand', pos: [0, 2, z] })
    const routes = new WireRoutes(lab.layout, lab.library.chips)
    const points = routes.path(pin(a, 'Y'), [], pin(b, 'A'))
    expect(points.every(p => p[1] === 2.43)).toBe(true)
    expect(points.some(p => Math.abs(p[2]) === 0.5)).toBe(true)
    const bend: Vec = [0, 2.43, 0]
    const adjusted = routes.point(bend)
    expect(adjusted[1]).toBe(bend[1])
    expect(Math.max(Math.abs(adjusted[0]), Math.abs(adjusted[2]))).toBeGreaterThan(0.45)
  })

  it('aggira un chip ruotato più lungo della finestra iniziale senza cambiare quota', () => {
    const layout = emptyLayout()
    layout.blocks.set('b', { id: 'b', kind: 'chip-1', pos: [4, 0, 0], rotation: 1 })
    const routes = new WireRoutes(layout, new Map([
      ['chip-1', { id: 'chip-1', name: 'Test', inputs: 18, outputs: 1, ports: [] }]
    ]))
    const path = routes.path([0, 0.43, -2], [], [0, 0.43, 2])
    expect(path.some(p => Math.abs(p[0]) > 4.45)).toBe(true)
    expect(path.every(p => p[1] === 0.43)).toBe(true)
  })

  it('conserva i punti fissati in anteprima, nella posa e dopo una diramazione', () => {
    const lab = new Lab()
    const [a, b, c] = lab.placeMany([
      { kind: 'lever', pos: [-3, 0, 0] }, { kind: 'lamp', pos: [3, 1, 0] },
      { kind: 'lamp', pos: [2, 0, 3] }, { kind: 'nand', pos: [0, 1, 0] }
    ])
    const from = pin(a, 'Y')
    const to = pin(b, 'A')
    const bends: Vec[] = [[-2, 0.43, 1], [-2, 1.75, 1], [2.5, 1.75, 1]]
    const routes = new WireRoutes(lab.layout, lab.library.chips)
    const preview = routes.path(from, bends.slice(0, -1), bends[2])
    const final = routes.path(from, bends, to)
    expect(final.slice(0, preview.length)).toEqual(preview)
    expect([...new Set(final.map(p => p[1]))]).toEqual([0.43, 1.75, 1.43])
    const id = lab.connect(from, to, bends)
    const wire = () => new WireRoutes(lab.layout, lab.library.chips).wire(lab.layout.wires.get(id)!)
    expect(wire()).toEqual(final)
    const pos: Vec = [0, 1.75, 1]
    lab.connect({ type: 'tap', wire: id, segment: preview.length - 2, pos }, pin(c, 'A'))
    expect(wire()).toEqual([...preview.slice(0, -1), pos])
  })
})
