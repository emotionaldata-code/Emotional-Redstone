import './datapath.mjs'
import { PROGRAM_MEMORY, PROGRAM_SIZE } from '../src/program/hardware.ts'
import { board, range } from './circuits.mjs'

const ram = n => 'RAM '+2**n+'x32'
board(ram(1),'D:32 A Scrivi','Q:32', ({ gate }) => {
  const bank = sel => gate('Registro 32 bit','D',gate('AND','Scrivi',sel))
  return [gate('MUX 32 bit',bank(gate('NOT','A')),bank('A'),'A')]
})
for (const [low,n] of [[1,4],[4,7],[7,9],[9,12]]) {
  const count = 2 ** (n-low)
  board(ram(n),'D:32 A:'+n+' Scrivi','Q:32', ({ use, gate, split }) => {
    const [addr,sel] = split('A',low,n-low)
    const banks = use('Selettore '+count,sel,'Scrivi').map(e => gate(ram(low),'D',addr,e))
    return [gate('MUX '+count+' a 1 32 bit',...banks,sel)]
  })
}
board(PROGRAM_MEMORY,'PC:16 D:32 Programma Scrivi','Q:32 FuoriProgramma', ({ gate, split }) => {
  const width = Math.log2(PROGRAM_SIZE)
  const [addr,...bits] = split('PC',width,...range(16-width).map(() => 1))
  const any = list => list.length === 1 ? list[0]
    : gate('OR',any(list.slice(0,list.length>>1)),any(list.slice(list.length>>1)))
  const invalid = any(bits)
  const write = gate('AND',gate('AND','Scrivi','Programma'),gate('NOT',invalid))
  return [gate(ram(width),'D',addr,write),invalid]
})
board('Instruction Register','D:32 CaricaIR','Q:32', ({ gate }) => [gate('Registro 32 bit','D','CaricaIR')])
for (const n of [4,16,32]) {
  board('Abilita '+n+' bit','D:'+n+' Attivo','Q:'+n, ({ gate, split, join }) => {
    const width = n === 4 ? 1 : 4
    const parts = range(n/width).map(() => width)
    return [join(split('D',...parts).map(d => gate(width===1?'AND':'Abilita 4 bit',d,'Attivo')),parts)]
  })
}
board('IO 32 bit','In:32 D:32 Disponibile FineInput RicevitorePronto LeggiIN ScriviOUT Reset',
  'Dato:32 Out:32 ProntoIN ProntoOUT ConfermaIN ConfermaOUT EOF', ({ gate }) => {
    const and = (a,b) => gate('AND',a,b), or = (a,b) => gate('OR',a,b)
    const active = gate('NOT','Reset')
    const valid = and('Disponibile',gate('NOT','FineInput'))
    const ready = and(active,or('Disponibile','FineInput'))
    const sink = and(active,'RicevitorePronto')
    const take = and(ready,'LeggiIN'), send = and(sink,'ScriviOUT')
    const eof = gate('LATCH 1 bit',and(active,'FineInput'),or('Reset',take))
    return [gate('Abilita 32 bit','In',and(active,valid)),gate('Registro 32 bit','D',send),ready,sink,take,send,eof]
  })
