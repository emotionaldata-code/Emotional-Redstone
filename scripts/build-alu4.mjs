import { board, range } from './circuits.mjs'

const four = [1,1,1,1]
const op = 'A:4 B:4'
const flags = 'Zero Negativo Carry Overflow'
const mux = 'MULTIPLEXER 2 a 1'
const reg = 'Registro 4 bit'

board('NOT','A','Y', ({ nand }) => [nand('A','A')])
board('AND','A B','Y', ({ nand, gate }) => [gate('NOT', nand('A','B'))])
board('OR','A B','Y', ({ nand, gate }) => [nand(gate('NOT','A'), gate('NOT','B'))])
function xor(nand, a, b) {
  const ab = nand(a,b)
  return [nand(nand(a,ab), nand(b,ab)), ab]
}
board('XOR','A B','Y', ({ nand }) => [xor(nand,'A','B')[0]])
board('HALF ADDER','A B','S Cout', ({ nand, gate }) => {
  const [s, ab] = xor(nand,'A','B')
  return [s,gate('NOT',ab)]
})
board('FULL ADDER','A B Cin','S Cout', ({ nand }) => {
  const [p, ab] = xor(nand,'A','B')
  const [s, pc] = xor(nand,p,'Cin')
  return [s,nand(ab,pc)]
})
board('ADDER 4 bit',op+' Cin','S:4 Cout', ({ use, split, join }) => {
  const a = split('A',...four), b = split('B',...four)
  let c = 'Cin'
  const sums = a.map((bit,i) => {
    const [s, carry] = use('FULL ADDER',bit,b[i],c)
    c = carry
    return s
  })
  return [join(sums), c]
})
board('DECODER 2 a 4','A B','Y0 Y1 Y2 Y3', ({ gate }) => {
  const a = gate('NOT','A'), b = gate('NOT','B')
  return range(4).map(i => gate('AND',i&1 ? 'A' : a,i&2 ? 'B' : b))
})
board('LATCH 1 bit','D Carica','Q', ({ nand, label }) => {
  const set = nand('D','Carica'), reset = nand(set,'Carica')
  const q = nand(set,'nQ')
  label('nQ',nand(reset,q))
  return [q]
})
board(reg,'D:4 Carica','Q:4', ({ gate, split, join }) => [
  join(split('D',...four).map(d => gate('LATCH 1 bit',d,'Carica')))
])
board(mux,'A B S','R', ({ nand, gate }) =>
  [nand(nand('A',gate('NOT','S')),nand('B','S'))])
board('MUX 4 linee',op+' S nS','R:4', ({ nand, split, join }) => {
  const b = split('B',...four)
  return [join(split('A',...four).map((a,i) => nand(nand(a,'nS'),nand(b[i],'S'))))]
})
board('MUX 4 bit',op+' SelezionaB','R:4', ({ gate }) =>
  [gate('MUX 4 linee','A','B','SelezionaB',gate('NOT','SelezionaB'))])
for (const name of ['NOT','AND','OR','XOR']) {
  board(name+' 4 bit',name==='NOT'?'A:4':op,'R:4', ({ gate, split, join }) => {
    const a = split('A',...four), b = name==='NOT'?[]:split('B',...four)
    return [join(a.map((x,i) => b.length ? gate(name,x,b[i]) : gate(name,x)))]
  })
}
board('ADD SUB 4 bit',op+' SUB Cin','R:4 Cout', ({ use, gate, split, join }) => {
  const b = split('B',...four).map(bit => gate('XOR',bit,'SUB'))
  return use('ADDER 4 bit','A',join(b),'Cin')
})
board('SHIFTER 4 bit','A:4 Destra In0 In3','R:4 Uscente', ({ split, join, gate }) => {
  const [a,b,c,d] = split('A',...four)
  return [gate('MUX 4 bit',join(['In0',a,b,c]),join([b,c,d,'In3']),'Destra'),gate(mux,d,a,'Destra')]
})
board('FLAGS 4 bit','R:4 A3 B3 SUB Aritmetica Riporto',flags, ({ gate, split }) => {
  const [a,b,c,d] = split('R',...four)
  const or = (a,b) => gate('OR',a,b), xor = (a,b) => gate('XOR',a,b)
  const same = gate('NOT',xor('A3',xor('B3','SUB')))
  return [gate('NOT',or(or(a,b),or(c,d))), d, 'Riporto',gate('AND','Aritmetica',gate('AND',same,xor('A3',d)))]
})
board('COMPARATORE 4 bit',op+' ConSegno','Minore Uguale Maggiore', ({ use, gate, split }) => {
  const one = gate('OR','ConSegno',gate('NOT','ConSegno'))
  const [diff,carry] = use('ADD SUB 4 bit','A','B',one,one)
  const [eq,n,c,v] = use('FLAGS 4 bit',diff,split('A',3,1)[1],split('B',3,1)[1],one,one,carry)
  const lt = gate(mux,gate('NOT',c),gate('XOR',n,v),'ConSegno')
  return [lt,eq,gate('NOT',gate('OR',lt,eq))]
})
board('ALU 4 bit',op+' Op:3 Cascata Cin In0 In3','R:4 '+flags, ({ use, gate, split }) => {
  const [s,t,u] = split('Op',1,1,1)
  const [sum,carry] = use('ADD SUB 4 bit','A','B',s,gate(mux,s,'Cin','Cascata'))
  const logic = name => gate(name+' 4 bit','A','B')
  const [shift,out] = use('SHIFTER 4 bit','A',s,'In0','In3')
  const select = (...args) => gate('MUX 4 bit',...args)
  const lo = select(sum,select(logic('AND'),logic('OR'),s),t)
  const hi = select(select(logic('XOR'),gate('NOT 4 bit','A'),s),shift,t)
  const result = select(lo,hi,u)
  const arithmetic = gate('NOT',gate('OR',t,u))
  const c = gate('OR',gate('AND',arithmetic,carry),gate('AND',gate('AND',t,u),out))
  return [result,...use('FLAGS 4 bit',result,split('A',3,1)[1],split('B',3,1)[1],s,arithmetic,c)]
})
board('PC 4 bit','D:4 Cin Jump Reset Prepara Avanza','Q:4 Cout', ({ use, gate, join, label }) => {
  const zero = gate('AND','Reset',gate('NOT','Reset'))
  const zeros = join(four.map(() => zero))
  const [sum,c] = use('ADDER 4 bit','current',zeros,'Cin')
  const next = gate('MUX 4 bit',gate('MUX 4 bit',sum,'D','Jump'),zeros,'Reset')
  const q = gate(reg,gate(reg,next,'Prepara'),'Avanza')
  label('current',q)
  return [q,c]
})
board('RAM 2x4','D:4 A Scrivi','Q:4', ({ gate }) => {
  const bank = sel => gate(reg,'D',gate('AND','Scrivi',sel))
  return [gate('MUX 4 bit',bank(gate('NOT','A')),bank('A'),'A')]
})
