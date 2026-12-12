import { expect, it } from 'vitest'
import { build } from '../server/builder/blueprint'
import { blueprint, simulate } from '../server/builder/contracts'
import { run } from '../server/builder/run'
import { display, parseWord, readBus } from '../src/bus'
import { Lab } from '../src/lab'
import { Session } from '../src/session'
import { dimensions, footprint, pin } from '../src/world'

it('separa e ricompone una parola a 64 bit senza NAND né tick aggiuntivi', () => {
  const lab = new Lab()
  build(lab, blueprint.parse({
    mode:'append',
    components:[
      { id:'a', kind:'lever', name:'D', width:64, pos:[0,0,0] },
      { id:'s', kind:'splitter', parts:[4,12,16,32], pos:[3,0,0] },
      { id:'m', kind:'splitter', parts:[4,12,16,32], merge:true, pos:[7,0,0] },
      { id:'q', kind:'lamp', name:'Q', width:64, pos:[10,0,0] }
    ],
    connections:[['a.Y','s.Bus'], ...[0,1,2,3].map(i => ['s.P'+i,'m.P'+i]), ['m.Bus','q.A']]
  }))
  expect(lab.sim.graph.outputs.length).toBe(0)
  expect(run(lab,simulate.parse({ steps:[
    { set:{ D:'0xfedcba9876543210' }, ticks:1, expect:{ 'b2.P1':0x321, 'b2.P3':0xfedcba98, Q:'0xfedcba9876543210' } },
    { set:{ D:-1 }, ticks:1, expect:{ Q:'18446744073709551615' } }
  ] }))).toMatchObject({ passed:true, ticks:2 })
  expect(display(parseWord(-1,64),64,'DEC',true)).toBe('-1')
  expect(() => parseWord(256,8)).toThrow()
  expect(() => parseWord(-129,8)).toThrow()
  expect(() => parseWord(2**54,64)).toThrow()
})

it('annulla una diramazione di larghezza errata e conserva i bit pendenti', () => {
  const lab = new Lab()
  const [a,b,c] = lab.placeMany([
    { kind:'lever', width:32, pos:[0,0,0] }, { kind:'lamp', width:32, pos:[4,0,0] },
    { kind:'lamp', width:16, pos:[4,0,2] }
  ])
  const wire = lab.connect(pin(a,'Y'),pin(b,'A'))
  lab.sim.set(a.id,0x80000001)
  expect(() => lab.connect({ type:'tap',wire,segment:0,pos:[2,0.43,0] },pin(c,'A'))).toThrow('incompatibili')
  expect(lab.layout.junctions.size).toBe(0)
  const restored = new Lab(lab.library,lab.checkpoint(),lab.sim.checkpoint())
  restored.sim.step()
  expect(restored.signal(b,'A')).toBe(0x80000001)
})

it('calcola le dimensioni dai soli pin e ruota anche la seconda colonna', () => {
  expect(dimensions(2,1)).toEqual([1,1,1])
  expect(dimensions(3,1)).toEqual([2,1,2])
  expect(dimensions(4,5)).toEqual([2,1,3])
  const lab = new Lab()
  const b = lab.place({kind:'splitter', parts:[4,4,4,4,16],pos:[0,0,0],rotation:1})
  expect(footprint(b,lab.library.chips)).toHaveLength(6)
  expect(lab.cells.get('-2,0,1')).toBe(b)
  expect(() => lab.capture([[-1,0,0],[0,0,1]])).toThrow('tutte le celle')
  expect(() => lab.place({kind:'splitter',parts:[32,33],pos:[4,0,0]})).toThrow()
})

it('mostra le reti interne della sola istanza selezionata e continua la simulazione', () => {
  const inner = new Lab()
  const [a,n,m,y] = inner.placeMany([
    {kind:'lever',pos:[0,0,0]}, {kind:'nand',pos:[2,0,0]}, {kind:'nand',pos:[4,0,0]}, {kind:'lamp',pos:[6,0,0]}
  ])
  for (const [source, dest] of [[a,n],[n,m]]) for (const p of ['A','B']) inner.connect(pin(source,'Y'),pin(dest,p))
  inner.connect(pin(m,'Y'),pin(y,'A'))
  const unit = inner.library.create('Buffer',inner.layout)
  const outer = new Lab(inner.library)
  const [input,inst] = outer.placeMany([{kind:'lever',pos:[0,0,0]},{kind:unit.id,pos:[3,0,0]}])
  outer.connect(pin(input,'Y'),pin(inst,'I1'))
  const chip = outer.library.create('Scatola',outer.layout)
  const session = new Session(inner.library)
  const { lab } = session
  const [src,,right] = lab.placeMany([
    {kind:'lever',pos:[0,0,0]}, {kind:chip.id,pos:[2,0,0]}, {kind:chip.id,pos:[4,0,0]}
  ])
  lab.connect(pin(src,'Y'),pin(right,'I1'))
  lab.sim.advance(10)
  lab.sim.toggle(src.id)
  const inspect = (id?: string) => session.command({ request:1,action:{type:'inspect',id} })
  inspect(right.id)
  inspect(inst.id)
  const value = () => {
    const s = session.snapshot()
    return readBus(s.contacts.get(n.id+':Y')!,s.values)
  }
  expect(value()).toBe(1n)
  expect(session.command({request:2,action:{type:'remove',id:a.id}}).type).toBe('error')
  expect(session.frame(10)).toMatchObject({type:'signals',values:expect.arrayContaining([[expect.any(Number),0]])})
  expect(value()).toBe(0n)
  inspect()
  expect(inspect()).toMatchObject({path:[]})
})
