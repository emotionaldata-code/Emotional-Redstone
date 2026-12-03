import { Lab } from '../src/lab'
import { pin, type Placement, type Vec } from '../src/world'

export function fanout(count: number, nest = false, receive = false) {
  const lab = new Lab()
  let kind: Placement['kind'] = 'nand'
  if (nest) {
    const project = new Lab(lab.library)
    const [a, b, gate, q] = project.placeMany([
      { kind: 'lever', pos: [-2, 0, 0] }, { kind: 'lever', pos: [-2, 0, 1] },
      { kind: 'nand', pos: [0, 0, 0] }, { kind: 'lamp', pos: [2, 0, 0] }
    ])
    project.connectMany([
      { from: pin(a, 'Y'), to: pin(gate, 'A') }, { from: pin(b, 'Y'), to: pin(gate, 'B') },
      { from: pin(gate, 'Y'), to: pin(q, 'A') }
    ])
    kind = lab.library.create('NAND incapsulata', project.layout).id
  }
  const clock = lab.place({ kind: 'lever', pos: [-4, 0, 0] })
  const local = lab.place({ kind: 'lever', pos: [-4, 0, 2] })
  const position = (i: number, offset: number): Vec => [i % 80 * 3 + offset, 0, Math.floor(i / 80) * 2]
  const gates = lab.placeMany(Array.from({ length: count }, (_, i) => ({ kind, pos: position(i, 1) })))
  const data = lab.placeMany(Array.from({ length: count }, (_, i) => ({ kind: 'lever', pos: position(i, 0) })))
  const osc = lab.place({ kind: 'nand', pos: [-4, 0, 4] })
  const receivers = receive
    ? lab.placeMany(Array.from({ length: count }, (_, i) => ({ kind: 'nand', pos: position(i, 2) })))
    : []
  const localGates = lab.placeMany([{ kind: 'nand', pos: [-3, 0, 5] }, { kind: 'nand', pos: [-3, 0, 6] }])
  lab.connectMany([
    ...gates.flatMap((gate, i) => [
      { from: pin(clock, 'Y'), to: pin(gate, nest ? 'I1' : 'A') },
      { from: pin(data[i], 'Y'), to: pin(gate, nest ? 'I2' : 'B') }
    ]),
    ...receivers.flatMap((receiver, i) => [
      { from: pin(gates[i], nest ? 'O1' : 'Y'), to: pin(receiver, 'A') },
      { from: pin(gates[i], nest ? 'O1' : 'Y'), to: pin(receiver, 'B') }
    ]),
    ...localGates.flatMap(gate => [
      { from: pin(local, 'Y'), to: pin(gate, 'A') }, { from: pin(local, 'Y'), to: pin(gate, 'B') }
    ]),
    { from: pin(osc, 'Y'), to: pin(osc, 'A') }, { from: pin(osc, 'Y'), to: pin(osc, 'B') }
  ])
  return { lab, clock, local, osc, data, gates }
}
