import './build-alu4.mjs'
import { board, range } from './circuits.mjs'

const octet = range(8), widths = octet.map(() => 4)
const reg = 'Registro 32 bit', mux = 'MUX 32 bit'
board(reg,'D:32 Carica','Q:32', ({ split, join, gate }) => [
  join(split('D',...widths).map(x => gate('Registro 4 bit',x,'Carica')),widths)
])
board(mux,'A:32 B:32 SelezionaB','R:32', ({ split, join, gate }) => {
  const b = split('B',...widths), inverse = gate('NOT','SelezionaB')
  return [join(split('A',...widths).map((a,i) => gate('MUX 4 linee',a,b[i],'SelezionaB',inverse)),widths)]
})
board('MUX 4 a 1 32 bit','A:32 B:32 C:32 D:32 Sel:2','R:32', ({ split, gate }) => {
  const [s,t] = split('Sel',1,1)
  return [gate(mux,gate(mux,'A','B',s),gate(mux,'C','D',s),t)]
})
board('MUX 8 a 1 32 bit',octet.map(i => 'D'+i+':32').join(' ')+' Sel:3','R:32', ({ split, gate }) => {
  const [s,t] = split('Sel',2,1)
  const half = i => gate('MUX 4 a 1 32 bit',...range(4).map(n => 'D'+(i+n)),s)
  return [gate(mux,half(0),half(4),t)]
})
board('PC 16 bit','D:16 Incrementa Jump Reset Prepara Avanza','Q:16 Cout', ({ use, split, join }) => {
  let carry = 'Incrementa'
  const result = split('D',4,4,4,4).map(d => {
    const [q,c] = use('PC 4 bit',d,carry,'Jump','Reset','Prepara','Avanza')
    carry = c
    return q
  })
  return [join(result,[4,4,4,4]),carry]
})
board('ALU 32 bit','A:32 B:32 Op:3 EstendiSegno','R:32 Zero Negativo Carry Overflow', ({ use, gate, split, join, label }) => {
  const a = split('A',...widths), b = split('B',...widths)
  const edge = a.map(x => split(x,1,2,1))
  const inverse = gate('NOT','EstendiSegno')
  const one = gate('OR','EstendiSegno',inverse), zero = gate('AND','EstendiSegno',inverse)
  const sign = gate('AND','EstendiSegno',edge[7][2])
  const slices = []
  for (const i of octet) {
    slices.push(use('ALU 4 bit',a[i],b[i],'Op',i ? one : zero,
    i ? 'carry'+i : zero,edge[i-1]?.[2] ?? zero,edge[i+1]?.[0] ?? sign))
  }
  slices.forEach((s,i) => label('carry'+(i+1),s[3]))
  const [s,t,u] = split('Op',1,1,1)
  const right = gate('AND',s,gate('AND',t,u))
  const carry = gate('MULTIPLEXER 2 a 1',slices[7][3],slices[0][3],right)
  let zeros = slices.map(x => x[1])
  while (zeros.length > 1) zeros = range(zeros.length / 2).map(i => gate('AND',zeros[2*i],zeros[2*i+1]))
  return [join(slices.map(x => x[0]),widths),zeros[0],slices[7][2],carry,slices[7][4]]
})
for (const n of [2,3]) {
  const count = 2 ** n
  board('Selettore '+count,'A:'+n+' Scrivi',range(count).map(i => 'E'+i).join(' '), ({ use, gate, split }) => {
    const [a,b,c] = split('A',...range(n).map(() => 1))
    const y = use('DECODER 2 a 4',a,b)
    const en = n===2 ? ['Scrivi'] : [gate('AND','Scrivi',gate('NOT',c)),gate('AND','Scrivi',c)]
    return en.flatMap(e => y.map(bit => gate('AND',bit,e)))
  })
}
board('Banco 8 registri','D:32 LeggiA:3 LeggiB:3 Dest:3 Scrivi','A:32 B:32', ({ use, gate }) => {
  const regs = use('Selettore 8','Dest','Scrivi').map(e => gate(reg,'D',e))
  return ['LeggiA','LeggiB'].map(s => gate('MUX 8 a 1 32 bit',...regs,s))
})
