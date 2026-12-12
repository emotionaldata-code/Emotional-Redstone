import assert from 'node:assert/strict'
import { Lab, Library } from '../src/lab.ts'
import { localPins, pin, sizeOf } from '../src/world.ts'
import { RoutedNets } from '../src/routing.ts'

export const range = n => Array.from({ length: n }, (_, i) => i)
export const library = new Library()
export const boards = new Map()
const kinds = new Map([['NAND', 'nand']])

// A signal is an output pin. Slice and concatenate only at word boundaries.
export function board(name, inputs, outputs, draw) {
  const lab = new Lab(library)
  const columns = [], links = [], depth = new Map()
  const signals = new Map(), positions = new Map()
  const at = (ref,x,z) => {
    positions.set(ref.block,[x,0,z])
    return ref
  }
  lab.batch((_, place, connect) => {
    function put(kind, column, settings = {}) {
      const b = place({ kind, pos: [0,0,0], ...settings })
      depth.set(b.id, column)
      columns[column] ??= []
      columns[column].push(b)
      return b
    }
    function port(spec, kind, column) {
      const [label, bits = '1'] = spec.split(':')
      const b = put(kind, column, { width: +bits })
      b.name = label
      return pin(b, kind === 'lever' ? 'Y' : 'A')
    }
    for (const spec of inputs.split(' ')) signals.set(spec.split(':')[0], port(spec, 'lever', 0))
    const resolve = ref => signals.get(ref) ?? ref
    function unit(kind, args, settings) {
      const level = Math.max(0, ...args.map(a => depth.get(resolve(a).block) ?? 0)) + 1
      const b = put(kind, level, settings)
      const pins = localPins(b, library.chips)
      const targets = pins.filter(p => !p.output)
      assert.equal(args.length, targets.length, name + ' / ' + kind)
      targets.forEach((p, i) => links.push([args[i], pin(b, p.id)]))
      return pins.filter(p => p.output).map(p => pin(b, p.id))
    }
    const use = (name, ...args) => {
      assert(kinds.has(name), name)
      return unit(kinds.get(name), args)
    }
    const gate = (...args) => use(...args)[0]
    const split = (source, ...parts) => unit('splitter', [source], { parts })
    const join = (args, parts = args.map(() => 1)) => unit('splitter', args, { parts, merge: true })[0]
    const label = (name, signal) => signals.set(name, signal)
    const result = draw({ at, use, gate, split, join, label, nand: (a,b) => gate('NAND',a,b) })
    const last = columns.length
    const names = outputs.split(' ')
    assert.equal(result.length, names.length, name)
    names.forEach((spec, i) => links.push([result[i], port(spec, 'lamp', last)]))
    let x = 0
    for (const blocks of columns) {
      const sizes = blocks.map(b => sizeOf(b, library.chips))
      let z = -Math.floor(sizes.reduce((n, size) => n + size[2] + 1, 0) / 2) + 1
      for (const [i, b] of blocks.entries()) {
        b.pos = [x, 0, z]
        z += sizes[i][2] + 1
      }
      x += Math.max(...sizes.map(s => s[0])) + 2
    }
    if (positions.size) {
      const end = Math.max(...[...positions.values()].map(([x]) => x)) + 4
      for (const b of columns.flat()) {
        if (b.kind === 'lamp') b.pos[0] = end
        else if (b.kind !== 'lever') {
          assert(positions.has(b.id), name+' / '+b.id)
          b.pos = positions.get(b.id)
        }
      }
    }
    for (const [source, target] of links) {
      assert(resolve(source)?.block, name + ' / ' + source)
      connect(resolve(source), target)
    }
  })
  route(lab)
  const chip = library.create(name, lab.layout)
  kinds.set(name, chip.id)
  boards.set(name, { chip, lab })
  return lab
}

// Reserve all risers first. Use one vertical track per source and keep short runs flat.
function route({ layout, sim }) {
  const router = new RoutedNets(layout, library.chips)
  const lines = [...layout.wires.values()].map(w => {
    const [x,y,z] = router.lead(w.from), [u,,v] = router.lead(w.to)
    const net = sim.graph.wires.get(w.id).join(',')
    const a = x + 0.25, b = u - 0.25
    router.reserve([[x,y,z],[a,y,z],[a,32,z]], net, w.id)
    router.reserve([[u,y,v],[b,y,v],[b,32,v]], net, w.id)
    return { w, a, b, y, z, v, net }
  })
  for (const { w, a, b, y, z, v, net } of lines) {
    for (let lane = 0; ; lane++) {
      if (lane > 200) throw Error('Routing ' + JSON.stringify({w,a,b,y,z,v,net}))
      const h = lane ? 0.94 + lane * 0.125 : y
      const mid = a + Math.sign(b-a) * (0.25 + lane % 3 * 0.125)
      const bends = !lane ? [[a,y,z],[mid,y,z],[mid,y,v],[b,y,v]] : [[a,y,z],[a,h,z],[a,h,z+0.125],[mid,h,z+0.125],[mid,h,v-0.125],[b,h,v-0.125],[b,h,v],[b,y,v]]
      const path = router.path(w.from, bends, w.to)
      if (!path.length || router.conflict(path, net)) continue
      router.reserve(path, net, w.id)
      w.bends = path.slice(1,-1)
      break
    }
  }
}
