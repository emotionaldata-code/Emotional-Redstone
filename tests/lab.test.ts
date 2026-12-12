import { describe, expect, it } from 'vitest'
import { Lab } from '../src/lab'
import { packVisit } from '../src/protocol'
import { WireRoutes } from '../src/routing'
import { DEFAULT_RATE, MAX_RATE, Session, type Action } from '../src/session'
import { startVisit } from '../src/visit'
import { pin, footprint, key, localPins, pinPosition, type Vec } from '../src/world'

const at = (x: number, z = 0): Vec => [x, 0, z]
const midpoint = (a: Vec, b: Vec): Vec => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]

describe('Geometria e reti esplicite', () => {
  it('mantiene distinti i pin adiacenti e le tracce sovrapposte, fino a una giunzione intenzionale', () => {
    const lab = new Lab()
    const [a, b, x, y, branch, screen, other] = lab.placeMany([
      { kind: 'lever', pos: at(0) }, { kind: 'lever', pos: at(0, 1) },
      { kind: 'lamp', pos: at(4) }, { kind: 'lamp', pos: at(4, 1) },
      { kind: 'lamp', pos: at(3, -2) }, { kind: 'lamp', pos: at(1) },
      { kind: 'lamp', pos: at(5, 1) }
    ])
    lab.sim.toggle(a.id)
    lab.sim.step()
    expect(lab.signal(screen, 'A')).toBe(0)
    const plan = lab.sim.graph.plan
    const main = lab.connect(pin(a, 'Y'), pin(x, 'A'), [[2, 0.43, 0]])
    expect(lab.sim.graph.plan).toBe(plan)
    const crossing = lab.connect(pin(b, 'Y'), pin(y, 'A'), [[2, 0.43, 0]])
    expect(lab.signal(x, 'A')).toBe(1)
    expect(lab.signal(y, 'A')).toBe(0)
    const points = new WireRoutes(lab.layout, lab.library.chips).wire(lab.layout.wires.get(main)!)
    const tap = { type: 'tap', wire: main, segment: 1, pos: midpoint(points[1], points[2]) } as const
    const wire = lab.connect(tap, pin(branch, 'A'))
    expect(lab.layout.junctions.size).toBe(1)
    expect([...lab.layout.junctions.values()][0]).toEqual(tap.pos)
    expect(lab.layout.wires.size).toBe(4)
    expect([lab.signal(x, 'A'), lab.signal(branch, 'A'), lab.signal(y, 'A')]).toEqual([1, 1, 0])
    const snapshot = lab.layout
    const simulator = lab.sim
    expect(() => lab.connect(
      { type: 'tap', wire: crossing, segment: 1, pos: [2.4, 0.43, 0.3] }, pin(a, 'Y')
    )).toThrow('pilota')
    expect(lab.layout).toBe(snapshot)
    expect(lab.sim).toBe(simulator)
    lab.remove(wire)
    expect(lab.sim.graph.plan).toBe(plan)
    expect([lab.signal(x, 'A'), lab.signal(branch, 'A')]).toEqual([1, 0])
    lab.connect(pin(y, 'A'), pin(other, 'A'))
    lab.sim.toggle(b.id)
    lab.sim.step()
    lab.remove(b.id)
    expect([lab.signal(other, 'A'), lab.signal(y, 'A'), lab.signal(x, 'A')]).toEqual([0, 0, 1])
  })

  it('ricalcola il percorso ortogonale quando un blocco viene posato o rimosso', () => {
    const lab = new Lab()
    const [lever, lamp] = lab.placeMany([{ kind: 'lever', pos: at(0) }, { kind: 'lamp', pos: at(4) }])
    const id = lab.connect(pin(lever, 'Y'), pin(lamp, 'A'))
    const route = () => new WireRoutes(lab.layout, lab.library.chips).wire(lab.layout.wires.get(id)!)
    const direct = route()
    expect(direct).toEqual([[0.46, 0.43, 0], [3.54, 0.43, 0]])
    const blocker = lab.place({ kind: 'nand', pos: at(2) })
    const detour = route()
    expect(detour.length).toBeGreaterThan(2)
    expect(detour[0]).toEqual(direct[0])
    expect(detour.at(-1)).toEqual(direct.at(-1))
    for (const [i, a] of detour.slice(0, -1).entries()) {
      const b = detour[i + 1]
      expect(a.filter((coordinate, axis) => coordinate !== b[axis])).toHaveLength(1)
      const crossesBody = Math.max(a[0], b[0]) > 1.55 && Math.min(a[0], b[0]) < 2.45 &&
        Math.min(a[1], b[1]) < 0.6 && Math.max(a[2], b[2]) > -0.45 && Math.min(a[2], b[2]) < 0.45
      expect(crossesBody).toBe(false)
    }
    lab.remove(blocker.id)
    expect(route()).toEqual(direct)
  })

  it('salva l’ordine di posa, allinea pin indipendenti e ruota l’intera impronta', () => {
    const project = new Lab()
    const [first, second, q1, q2] = project.placeMany([
      { kind: 'lever', pos: at(2) }, { kind: 'lever', pos: at(-3) },
      { kind: 'lamp', pos: at(5, 1) }, { kind: 'lamp', pos: at(5) }
    ])
    project.remove(first.id)
    const last = project.place({ kind: 'lever', pos: at(2) })
    project.connect(pin(second, 'Y'), pin(q1, 'A'))
    project.connect(pin(last, 'Y'), pin(q2, 'A'))
    project.renamePort(second.id, '  Dato  ')
    project.renamePort(q2.id, 'Risultato')
    const chip = project.library.create('Due linee', project.layout)
    expect(chip.inputOrder).toEqual([second.id, last.id])
    expect(chip.outputOrder).toEqual([q1.id, q2.id])
    const lab = new Lab(project.library)
    const b = lab.place({ kind: chip.id, pos: at(1, 1), rotation: 1 })
    expect(footprint(b, lab.library.chips).map(key)).toEqual(['1,0,1'])
    expect(lab.cells.get('1,0,1')).toBe(b)
    expect(() => lab.place({ kind: 'lamp', pos: at(1, 1) })).toThrow('occupata')
    const [a, c, x, y] = lab.placeMany([
      { kind: 'lever', pos: at(2, -2) }, { kind: 'lever', pos: at(-1, -2) },
      { kind: 'lamp', pos: at(2, 3) }, { kind: 'lamp', pos: at(-1, 3) }
    ])
    const [i1, i2] = localPins({ kind: chip.id }, lab.library.chips)
    expect(localPins({ kind: chip.id }, lab.library.chips).map(p => [p.id, p.name])).toEqual([
      ['I1', 'Dato'], ['I2', 'I2'], ['O1', 'O1'], ['O2', 'Risultato']
    ])
    expect(pinPosition(b, i1)).toEqual([1.25, 0.43, 0.54])
    expect(pinPosition(b, i2)).toEqual([0.75, 0.43, 0.54])
    lab.connectMany([
      { from: pin(a, 'Y'), to: pin(b, 'I1') }, { from: pin(c, 'Y'), to: pin(b, 'I2') },
      { from: pin(b, 'O1'), to: pin(x, 'A') }, { from: pin(b, 'O2'), to: pin(y, 'A') }
    ])
    lab.sim.toggle(c.id)
    lab.sim.step()
    expect([lab.signal(x, 'A'), lab.signal(y, 'A')]).toEqual([0, 1])
    const sim = lab.sim
    lab.rotate(b.id)
    expect(lab.sim).toBe(sim)
    expect(lab.cells.get('1,0,1')?.id).toBe(b.id)
    expect(lab.cells.get('0,0,1')).toBeUndefined()
    expect(lab.capture([at(1,1), at(1,1)]).blocks.size).toBe(1)
    expect([lab.signal(x, 'A'), lab.signal(y, 'A')]).toEqual([0, 1])
    lab.remove(lab.cells.get('1,0,1')!.id)
    expect(lab.layout.wires.size).toBe(0)
  })

  it('preserva valori, eventi pendenti e tick quando si piazza lontano', () => {
    const lab = new Lab()
    const [a, n, q] = lab.placeMany([
      { kind: 'lever', pos: at(0) }, { kind: 'nand', pos: at(2) }, { kind: 'lamp', pos: at(4) }
    ])
    lab.connectMany([
      { from: pin(a, 'Y'), to: pin(n, 'A') }, { from: pin(a, 'Y'), to: pin(n, 'B') },
      { from: pin(n, 'Y'), to: pin(q, 'A') }
    ])
    lab.sim.step()
    expect(lab.signal(q, 'A')).toBe(1)
    lab.sim.toggle(a.id)
    lab.sim.step()
    expect(lab.signal(q, 'A')).toBe(1)
    lab.place({ kind: 'lamp', pos: at(54, 15) })
    expect(lab.sim.tick).toBe(2)
    lab.sim.step()
    expect(lab.signal(q, 'A')).toBe(0)
    lab.sim.step()
    expect(lab.sim.work.changed).toBe(0)
  })
})

describe('Sessione', () => {
  it('conserva sorgente e input della demo nel salvataggio e in visita', () => {
    const demo = { name: 'Eco', language: 'red' as const, source: 'fn main() { print(read()) }', input: '42', text: false }
    const session = new Session(undefined, { ...new Session().checkpoint(), demo })
    const restored = new Session(undefined, session.checkpoint())
    const preview = packVisit({ id: '1', name: 'Esempio' }, restored)
    const received: unknown[] = []
    startVisit(preview, update => { if (update.type === 'snapshot') received.push(update.demo) })
    expect(received).toEqual([demo])
    expect(new Session().snapshot().demo).toBeUndefined()
  })

  it('avanza a riposo alla frequenza richiesta e rispetta quella dei vecchi mondi', () => {
    const session = new Session()
    expect(session.frame(25)).toMatchObject({ tick: DEFAULT_RATE / 40 })
    const saved = session.checkpoint()
    saved.rate = 8
    expect(new Session(undefined, saved).frame(125)).toMatchObject({ rate: 8, tick: saved.simulation.tick + 1 })
    const rate = (rate: number) => session.command({ request: 1, action: { type: 'rate', rate } })
    expect(rate(MAX_RATE)).toMatchObject({ rate: MAX_RATE })
    expect(rate(MAX_RATE + 1)).toMatchObject({ type: 'error' })
    expect(session.frame(250)).toMatchObject({ tick: saved.simulation.tick + MAX_RATE / 4 })
  })

  it('misura i tick eseguiti sul tempo reale anche dopo uno stallo e azzera il campione in pausa', () => {
    const session = new Session()
    expect(session.frame(500)).toMatchObject({ effective: DEFAULT_RATE / 2 })
    expect(session.frame(250)).toMatchObject({ effective: DEFAULT_RATE / 2 })
    expect(session.frame(250)).toMatchObject({ effective: DEFAULT_RATE })
    expect(session.command({ request: 1, action: { type: 'pause' } })).toMatchObject({ effective: 0 })
  })

  it('imposta la frequenza e controlla i tick con pausa, passo singolo e ripresa', () => {
    const session = new Session()
    let request = 0
    const send = (action: Action) => session.command({ request: ++request, action })
    expect(send({ type: 'rate', rate: 12.5 })).toMatchObject({ type: 'error', rate: DEFAULT_RATE })
    expect(send({ type: 'rate', rate: 16 })).toMatchObject({ rate: 16 })
    expect(send({ type: 'pause' })).toMatchObject({ tick: 0, running: false })
    expect(send({ type: 'pause' })).toMatchObject({ tick: 0, running: false })
    expect(session.frame(250)).toBeUndefined()
    expect(send({ type: 'step' })).toMatchObject({ tick: 1, running: false })
    expect(send({ type: 'continue' })).toMatchObject({ tick: 1, running: true })
    expect(send({ type: 'continue' })).toMatchObject({ tick: 1, running: true })
    expect(session.frame(250)).toMatchObject({ tick: 5, running: true })
  })

  it('estrae solo componenti e collegamenti selezionati senza alterare il circuito sul banco', () => {
    const lab = new Lab()
    const [a, q, outside, extra] = lab.placeMany([
      { kind: 'lever', pos: at(-2) }, { kind: 'lamp', pos: at(2) },
      { kind: 'lamp', pos: at(2, 1) }, { kind: 'lamp', pos: [2, 1, 0] }
    ])
    lab.renamePort(a.id, 'Dato')
    lab.renamePort(q.id, 'Risultato')
    const trunk = lab.connect(pin(a, 'Y'), pin(q, 'A'))
    const points = new WireRoutes(lab.layout, lab.library.chips).wire(lab.layout.wires.get(trunk)!)
    const branch = lab.connect({ type: 'tap', wire: trunk, segment: 0, pos: midpoint(points[0], points[1]) }, pin(outside, 'A'))
    lab.sim.toggle(a.id)
    lab.sim.step()
    const layout = lab.capture([at(2), at(-2)])
    const chip = lab.library.create('Linea', layout)
    expect([...layout.blocks.keys()]).toEqual([a.id, q.id])
    expect(layout.junctions.size).toBe(1)
    expect(layout.wires.size).toBe(2)
    expect(layout.wires.has(branch)).toBe(false)
    expect(chip.ports.slice(0,1).map(p => p.name)).toEqual(['Dato'])
    expect(chip.ports.slice(1).map(p => p.name)).toEqual(['Risultato'])
    expect(lab.layout.blocks.has(extra.id)).toBe(true)
    expect(lab.signal(outside, 'A')).toBe(1)
    expect(lab.sim.tick).toBe(1)
    expect(() => lab.capture([at(10), at(11)])).toThrow('vuota')
  })
})
