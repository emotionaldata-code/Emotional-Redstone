import { Lab, type Library } from './lab'
import { pin, type Block, type Endpoint, type Kind, type Placement, type Vec } from './world'

export type Example = 'nand' | 'xor' | 'half' | 'full' | 'clock' | 'register' | 'compare'
type Parts = Record<string, Block>
type Link = [from: string, to: string, ...bends: Vec[]]
type Piece = [kind: Kind, x: number, z: number]

export function board(lab: Lab, pieces: Record<string, Piece>, links: Link[]): Parts {
  const placements: Placement[] = Object.values(pieces).map(([kind, x, z]) => ({ kind, pos: [x, 0, z] }))
  const blocks = lab.placeMany(placements)
  const parts: Parts = Object.fromEntries(Object.keys(pieces).map((id, i) => [id, blocks[i]]))
  function contact(address: string): Endpoint {
    const [part, name] = address.split('.')
    const block = parts[part]
    return pin(block, name ?? (block.kind === 'lamp' ? 'A' : 'Y'))
  }
  lab.connectMany(links.map(([from, to, ...bends]) => ({ from: contact(from), to: contact(to), bends })))
  return parts
}

export function xor(lab: Lab, x = 0, z = 0): Parts {
  const p = (kind: Kind, dx: number, dz: number): Piece => [kind, x + dx, z + dz]
  const at = (dx: number, dz: number): Vec => [x + dx, 0.43, z + dz]
  return board(lab, {
    A: p('lever', -4, 2), B: p('lever', -4, -2), S: p('lamp', 6, 0),
    n: p('nand', -1, 0), a: p('nand', 2, 2), b: p('nand', 2, -2), s: p('nand', 4, 0)
  }, [
    ['A', 'n.A', at(-2, 2), at(-2, 0.24)], ['B', 'n.B', at(-2, -2), at(-2, -0.24)],
    ['A', 'a.A', at(1, 2.24)], ['B', 'b.B', at(1, -2.24)],
    ['n', 'a.B', at(0, 0), at(0, 1.76)], ['n', 'b.A', at(0, 0), at(0, -1.76)],
    ['a', 's.A', at(3, 2), at(3, 0.24)], ['b', 's.B', at(3, -2), at(3, -0.24)],
    ['s', 'S']
  ])
}

function half(lab: Lab, child: Kind) {
  return board(lab, {
    A: ['lever', -3, 1], B: ['lever', -3, 2], S: ['lamp', 5, 1], C: ['lamp', 5, 4],
    x: [child, 0, 1], n: ['nand', 0, 4], i: ['nand', 3, 4]
  }, [
    ['A', 'x.I1'], ['B', 'x.I2'], ['x.O1', 'S'], ['A', 'n.A'], ['B', 'n.B'],
    ['n', 'i.A'], ['n', 'i.B'], ['i', 'C']
  ])
}

function full(lab: Lab, child: Kind) {
  return board(lab, {
    A: ['lever', -3, -1], B: ['lever', -3, 0], I: ['lever', 0, 4],
    S: ['lamp', 8, 3], C: ['lamp', 8, 0],
    l: [child, 0, -1], r: [child, 3, 3],
    invL: ['nand', 2, 0], invR: ['nand', 5, 4], or: ['nand', 6, 0]
  }, [
    ['A', 'l.I1'], ['B', 'l.I2'], ['I', 'r.I2'], ['l.O1', 'r.I1'], ['r.O1', 'S'],
    ['l.O2', 'invL.A'], ['l.O2', 'invL.B'], ['r.O2', 'invR.A'], ['r.O2', 'invR.B'],
    ['invL', 'or.A'], ['invR', 'or.B'], ['or', 'C']
  ])
}

export function clock(lab: Lab) {
  return board(lab, { osc: ['nand', 0, 0], Q: ['lamp', 3, 0] }, [
    ['osc', 'osc.A', [0.8, 0.43, 1], [-0.8, 0.43, 1]], ['osc', 'osc.B', [0.8, 0.43, -1], [-0.8, 0.43, -1]], ['osc', 'Q']
  ])
}

export function register(lab: Lab) {
  // A low-transparent master and high-transparent slave with NAND storage.
  return board(lab, {
    D: ['lever', -5, 1], CLK: ['lever', -5, -1], Q: ['lamp', 10, 0],
    notC: ['nand', -3, -1], notD: ['nand', -3, 1],
    ms: ['nand', -1, 0], mr: ['nand', -1, 2],
    m: ['nand', 1, 0], mn: ['nand', 1, 2],
    ss: ['nand', 3, 0], sr: ['nand', 3, 2], s: ['nand', 6, 0], sn: ['nand', 6, 2]
  }, [
    ['CLK', 'notC.A'], ['CLK', 'notC.B'], ['D', 'notD.A'], ['D', 'notD.B'],
    ['D', 'ms.A'], ['notD', 'mr.A'], ['notC', 'ms.B'], ['notC', 'mr.B'],
    ['ms', 'm.A'], ['mr', 'mn.A'], ['m', 'mn.B'], ['mn', 'm.B'],
    ['m', 'ss.A'], ['mn', 'sr.A'], ['CLK', 'ss.B'], ['CLK', 'sr.B'],
    ['ss', 's.A'], ['sr', 'sn.A'], ['s', 'sn.B'], ['sn', 's.B'], ['s', 'Q']
  ])
}

const definitions = new WeakMap<Library, Map<Example, Kind>>()
function definition(library: Library, example: Example, name: string): Kind {
  let known = definitions.get(library)
  if (!known) {
    known = new Map()
    definitions.set(library, known)
  }
  const id = known.get(example)
  if (id) return id
  const project = new Lab(library)
  loadExample(project, example)
  let label = name
  const names = new Set(library.list().map(chip => chip.name.toLowerCase()))
  for (let i = 2; names.has(label.toLowerCase()); i++) label = name + ' ' + i
  const chip = library.create(label, project.layout)
  known.set(example, chip.id)
  return chip.id
}

export function loadExample(lab: Lab, example: Example): Parts {
  switch (example) {
    case 'nand': return board(lab, {
      A: ['lever', -3, 1], B: ['lever', -3, -1], N: ['nand', 0, 0], S: ['lamp', 3, 0]
    }, [
      ['A', 'N.A', [-1.6, 0.43, 1], [-1.6, 0.43, 0.24]],
      ['B', 'N.B', [-1.6, 0.43, -1], [-1.6, 0.43, -0.24]], ['N', 'S']
    ])
    case 'xor': return xor(lab)
    case 'half': return half(lab, definition(lab.library, 'xor', 'XOR'))
    case 'full': return full(lab, definition(lab.library, 'half', 'Mezzo sommatore'))
    case 'clock': return clock(lab)
    case 'register': return register(lab)
    case 'compare': {
      const child = definition(lab.library, 'xor', 'XOR')
      const project = new Lab(lab.library)
      board(project, { A: ['lever', -2, 0], B: ['lever', -2, 1], S: ['lamp', 2, 0], x: [child, 0, 0] },
        [['A', 'x.I1'], ['B', 'x.I2'], ['x.O1', 'S']])
      const nested = lab.library.create('XOR annidata', project.layout)
      const base = xor(lab)
      const copies = board(lab, {
        x: [child, 3, 4], nest: [nested.id, 3, 7], c: ['lamp', 6, 4], n: ['lamp', 6, 7]
      }, [['x.O1', 'c'], ['nest.O1', 'n']])
      lab.connectMany([
        { from: pin(base.A, 'Y'), to: pin(copies.x, 'I1') },
        { from: pin(base.B, 'Y'), to: pin(copies.x, 'I2') },
        { from: pin(base.A, 'Y'), to: pin(copies.nest, 'I1') },
        { from: pin(base.B, 'Y'), to: pin(copies.nest, 'I2') }
      ])
      return { A: base.A, B: base.B, S: base.S, C: copies.c, N: copies.n }
    }
  }
}
