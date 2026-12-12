import assert from 'node:assert/strict'
import { PROGRAM_MEMORY, PROGRAM_SIZE } from '../src/program/hardware.ts'
import { run } from '../server/builder/run.ts'
import { simulate, tests } from '../server/builder/contracts.ts'
import { boards, range } from './circuits.mjs'
import { casesFor, adders } from './alu4-cases.mjs'
import { controlCases, decoderCases, branchCases } from './control.mjs'
import { clockCases, delayCases } from './clock.mjs'

let total = 0
function check(name,cases) {
  const { lab,chip } = boards.get(name)
  for (let i=0; i<cases.length; i+=1024) {
    const { results } = run(lab,tests.parse({ cases:cases.slice(i,i+1024) }),chip)
    const failed = results.find(r => !r.passed)
    assert(!failed,name+' '+JSON.stringify(failed))
    total += results.length
  }
  console.log(name,cases.length)
}
check('ADDER 4 bit',adders())
for (const name of ['ADD SUB','AND','OR','XOR','NOT','MUX','SHIFTER','FLAGS','COMPARATORE','ALU'])
  check(name+' 4 bit',casesFor(name+' 4 bit'))
check('Instruction Decoder 32 bit',decoderCases())
check('Control Unit',controlCases())
check('Salti condizionali',branchCases())
for (const n of [8,32,128,512]) check('RITARDO '+n+' tick',delayCases(n))
check('CLOCK 2 fasi',clockCases())
const words = [0, 0xffffffff, 0x55555555, 0xaaaaaaaa, ...range(32).map(i => 2 ** i)]

function aluCases() {
  const limits = [0, 1, 0x7fffffff, 0x80000000, 0xffffffff]
  const pairs = [
    ...limits.flatMap(a => limits.map(b => [a, b])),
    ...words.map(a => [a, 0xffffffff - a]),
    ...range(32).map(i => [2 ** (i + 1) - 1, 1]),
    [0x12345678, 0xafca3021], [0x5ca10004, 0xb48de672]
  ]
  return pairs.flatMap(([a, b]) => range(9).map(mode => {
    const opcode = Math.min(mode, 7)
    const result = [a + b, a - b, a & b, a | b, a ^ b, ~a, a << 1, a >>> 1, a >> 1][mode] >>> 0
    const signed = (a | 0) + (opcode ? -1 : 1) * (b | 0)
    const carry = [+(a + b > 0xffffffff), +(a >= b), 0, 0, 0, 0, a >>> 31, a & 1][opcode]
    return {
      inputs: { A:a,B:b,Op:opcode, EstendiSegno: +(mode === 8) },
      expect: {
        R:result, Zero: +(result === 0), Negativo: result >>> 31, Carry: carry,
        Overflow: +(opcode < 2 && (signed < -0x80000000 || signed > 0x7fffffff))
      }
    }
  }))
}

check('ALU 32 bit',aluCases())
check('Registro 32 bit', words.map(D => ({ inputs:{D},steps:[
  {pulse:'Carica',expect:{Q:D}}, {set:{D:~D},settle:true,expect:{Q:D}}, {pulse:'Carica',expect:{Q:~D}}
]})))
check('PC 16 bit',[0,0x5a5a,...range(16).map(i => (2<<i)-1)].map(D => ({
  inputs:{D,Jump:1,Incrementa:1,Reset:1},steps:[
    {pulse:'Prepara'},{pulse:'Avanza',expect:{Q:0}},
    {set:{Reset:0},settle:true},{pulse:'Prepara',expect:{Q:0}},
    {set:{Jump:0,D:D^65535},settle:true},{pulse:'Avanza',expect:{Q:D,Cout:+(D===65535)}},
    {pulse:'Prepara'},{pulse:'Avanza',expect:{Q:(D+1)&65535}}
  ]
})))
// Split the trace across requests while keeping the same RAM contents.
const program = range(PROGRAM_SIZE).map(i => Math.imul(i + 1, 0x9e3779b9))
const steps = [
  { set:{ Programma:1 },settle:true },
  ...program.flatMap((D,PC) => [{ set:{ PC,D },settle:true },{ pulse:'Scrivi',expect:{ Q:D,FuoriProgramma:0 } }]),
  ...[PROGRAM_SIZE,65535].flatMap(PC => [{ set:{ PC,D:0 },settle:true },{ pulse:'Scrivi',expect:{ FuoriProgramma:1 } }]),
  { set:{ PC:0,Programma:0 },settle:true },{ pulse:'Scrivi' },
  ...program.map((Q,PC) => ({ set:{ PC },settle:true,expect:{ Q,FuoriProgramma:0 } }))
]
for (let i=0; i<steps.length; i+=128) {
  const request = simulate.parse({ steps:steps.slice(i,i+128) })
  const result = run(boards.get(PROGRAM_MEMORY).lab,request)
  assert(result.passed,PROGRAM_MEMORY+' '+JSON.stringify(result))
}
console.log(PROGRAM_MEMORY,program.length,'parole verificate')
console.log(total,'casi superati')
