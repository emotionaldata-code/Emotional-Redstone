import './memory.mjs'
import './clock.mjs'
import { board } from './circuits.mjs'
const range = n => Array.from({ length: n }, (_, i) => i)
const bits = (name, value, n = 3) => ({ [name]: value & (2**n - 1) })
const oneHot = (names, active) => Object.fromEntries(names.map(name => [name, +(name === active)]))
const command = op => commands.includes(op) ? 2 ** commands.indexOf(op) : 0

const alu = ['ADD', 'SUB', 'AND', 'OR', 'XOR', 'NOT', 'SHL', 'SHR']
const jumps = ['JMP', 'JZ', 'JNZ', 'JLT', 'JLTU', 'JR', 'JEOF']
const instructions = [
  'NOP', 'HALT', 'MOV', 'LDI', 'LUI', 'CMP', 'SAR', null, ...alu,
  'LOAD', 'STORE', 'IN', 'OUT', null, null, null, null, ...jumps
]
export const commands = [...instructions.filter(Boolean), 'Illegale']

function logic(make) {
  function or(...inputs) {
    if (inputs.length === 1) return inputs[0]
    const mid = Math.floor(inputs.length / 2)
    return make('OR', or(...inputs.slice(0, mid)), or(...inputs.slice(mid)))
  }
  return { make, or, and: (a, b) => make('AND', a, b), not: a => make('NOT', a) }
}

board('Instruction Decoder 32 bit','D:32',
  'Dest:3 SrcA:3 SrcB:3 Imm:16 Comandi:'+commands.length+' Op:3 Costante:32', ({ gate, use, join, split }) => {
  const { or, and, not } = logic(gate)
  const [imm,reserved,b,a,d,p,q,r,s,t,u] = split('D',16,1,3,3,3,1,1,1,1,1,1)
  const low = use('DECODER 2 a 4',p,q), mid = use('DECODER 2 a 4',r,s)
  const valid = not(or(u,reserved))
  const high = [and(valid, not(t)), and(valid,t)]
  const groups = range(8).map(i => i === 5 ? null : and(high[i >> 2], mid[i & 3]))
  const lines = {}
  instructions.forEach((op, code) => {
    if (op) lines[op] = and(groups[code >> 2], low[code & 3])
  })
  lines.Illegale = not(or(...Object.values(lines)))
  const opBits = range(3).map(i => or(...alu.filter((_, n) => n >> i & 1).map(op => lines[op]),
    lines.SAR, ...(i === 0 ? [lines.CMP] : [])))
  const constant = ['LDI','LUI'].map(code => gate('Abilita 16 bit',imm,lines[code]))
  return [d,a,b,imm,join(commands.map(op => lines[op])),join(opBits),join(constant,[16,16])]
})

export function decoderCases() {
  const words = range(64).flatMap(code => [0, 1].map(reserved =>
    code << 26 | (Math.imul(code + 1, 0x9e3779b9) & 0x3feffff) | reserved << 16))
  for (const code of [3, 4]) for (const i of range(16)) words.push(code << 26 | 1 << i)
  return words.map(w => {
    const op = w & 0x10000 ? 'Illegale' : instructions[w >>> 26] ?? 'Illegale'
    const aluOp = op === 'CMP' ? 1 : op === 'SAR' ? 7 : Math.max(0, alu.indexOf(op))
    const constant = op === 'LDI' ? w & 65535 : op === 'LUI' ? w << 16 : 0
    return { inputs: bits('D', w, 32), expect: {
      ...bits('Dest', w >>> 23), ...bits('SrcA', w >>> 20), ...bits('SrcB', w >>> 17),
      ...bits('Imm', w, 16), Comandi: command(op), ...bits('Op', aluOp), ...bits('Costante', constant, 32)
    } }
  })
}

board('Salti condizionali',jumps.join(' ')+' Zero Negativo Carry Overflow EOF','Jump DaRegistro', ({ gate }) => {
  const { make, and, not, or } = logic(gate)
  return [or('JMP', 'JR', and('JZ', 'Zero'), and('JNZ', not('Zero')),
    and('JLT', make('XOR', 'Negativo', 'Overflow')), and('JLTU', not('Carry')), and('JEOF', 'EOF')), 'JR']
})

export function branchCases() {
  return range(32).flatMap(n => {
    const [Zero, Negativo, Carry, Overflow, EOF] = range(5).map(i => n >> i & 1)
    const take = [1, Zero, 1 - Zero, +(Negativo !== Overflow), 1 - Carry, 1, EOF, 0]
    return [...jumps, null].map((op, i) => ({
      inputs: { ...oneHot(jumps, op), Zero, Negativo, Carry, Overflow, EOF },
      expect: { Jump: take[i], DaRegistro: +(op === 'JR') }
    }))
  })
}

const inputs = ['Prepara', 'Avanza', 'Reset', 'FuoriProgramma', 'ProntoIN', 'ProntoOUT', 'Jump', 'Comandi:'+commands.length]
const strobes = ['CaricaIR', 'Campiona', 'CaricaBanco', 'CaricaFlag', 'ScriviRAM',
  'LeggiIN', 'ScriviOUT', 'PreparaPC', 'AvanzaPC']
const outputs = [...strobes, 'IncrementaPC', 'SaltaPC', 'ResetPC', 'Attesa', 'Fermo', 'Errore',
  'Fonte:3', 'Esecuzione']

board('Control Unit',inputs.join(' '),outputs.join(' '), ({ gate, label, join, split }) => {
    split('Comandi',...commands.map(() => 1)).forEach((pin,i) => label(commands[i],pin))
    const { make, and, or, not } = logic(gate)
    const enabled = not(or('Reset', 'FuoriProgramma'))
    const bad = or('Illegale', not(or(...instructions.filter(Boolean))))
    const blocked = or(and('IN', not('ProntoIN')), and('OUT', not('ProntoOUT')))
    const stopped = or('HALT', bad)
    const fetch = not('state.Q')
    const running = and(enabled, and('state.Q', not(stopped)))
    const ready = and(running, not(blocked))
    const hold = or(stopped, blocked)
    const next = and(enabled, or(fetch, hold))
    // Master/slave phase bit. Latch permission separately so a changing PC,
    // a phase change or an I/O acknowledgement cannot truncate a write.
    const master = make('LATCH 1 bit', next, 'Prepara')
    const execution = make('LATCH 1 bit', master, 'Avanza')
    label('state.Q', execution)
    const permission = make('LATCH 1 bit', ready, 'Prepara')
    const commit = and(and('Avanza', not('Reset')), permission)
    const arithmetic = or(...alu, 'SAR')
    const immediate = or('LDI', 'LUI')
    const write = or(arithmetic, 'MOV', immediate, 'LOAD', 'IN')
    const flags = or(arithmetic, 'CMP')
    const error = and(not('Reset'), or('FuoriProgramma', and('state.Q', bad)))
    const halt = or(error, and(and(enabled, 'state.Q'), 'HALT'))
    return [
      and('Prepara', and(enabled, fetch)), and('Prepara', ready),
      and(commit, write), and(commit, flags), and(commit, 'STORE'),
      and(commit, 'IN'), and(commit, 'OUT'),
      and('Prepara', or('Reset', ready)), and('Avanza', or('Reset', permission)),
      and(ready, not('Jump')), and(ready, 'Jump'), 'Reset',
      and(running, blocked), halt, error,
      join([or('MOV', 'LOAD'), or(immediate, 'LOAD'), 'IN']), execution
    ]
  })

export function controlCases() {
  const idle = oneHot(strobes, null)
  return [...commands, 'FuoriProgramma', 'Nessuna'].flatMap(op => {
    const outside = op === 'FuoriProgramma'
    const error = +(outside || op === 'Illegale' || op === 'Nessuna')
    const halt = +(error || op === 'HALT')
    const io = op === 'IN' || op === 'OUT'
    const src = { MOV: 1, LDI: 2, LUI: 2, LOAD: 3, IN: 4 }[op] ?? 0
    const flag = [...alu, 'SAR', 'CMP'].includes(op)
    const write = src || flag && op !== 'CMP'
    const step = (set, expect) => ({ set, settle: true, expect: { ...idle, ...expect } })
    const reset = [
      step({ Reset: 1 }, { ResetPC: 1, Fermo: 0, Errore: 0 }),
      step({ Prepara: 1 }, { PreparaPC: 1 }), step({ Prepara: 0 }),
      step({ Avanza: 1 }, { AvanzaPC: 1, Esecuzione: 0 }), step({ Avanza: 0 })
    ]
    return (jumps.includes(op) && !['JR', 'JMP'].includes(op) ? [0, 1] : [+jumps.includes(op)]).map(Jump => {
      const steps = [...reset,
        step({ Reset: 0 }, { ...bits('Fonte', src), ResetPC: 0, Fermo: +outside, Errore: +outside }),
        step({ Prepara: 1 }, { CaricaIR: +!outside }), step({ Prepara: 0 }),
        step({ Avanza: 1 }, { Esecuzione: +!outside, Fermo: halt, Errore: error, Attesa: +io }),
        step({ Avanza: 0 })]
      if (io) steps.push(
        step({ Prepara: 1 }, { Attesa: 1 }), step({ Prepara: 0 }),
        step({ Avanza: 1 }, { Attesa: 1, Esecuzione: 1 }), step({ Avanza: 0 }),
        step({ ['Pronto' + op]: 1 }, { Attesa: 0 }))
      const exec = { Campiona: 1, PreparaPC: 1, IncrementaPC: 1 - Jump, SaltaPC: Jump }
      const commit = {
        Esecuzione: 0, CaricaBanco: +!!write, CaricaFlag: +flag, ScriviRAM: +(op === 'STORE'),
        LeggiIN: +(op === 'IN'), ScriviOUT: +(op === 'OUT'), AvanzaPC: 1
      }
      const stop = { Fermo: 1, Errore: error, Esecuzione: +!outside }
      steps.push(step({ Prepara: 1 }, halt ? stop : exec), step({ Prepara: 0 }),
        step({ Avanza: 1 }, halt ? stop : commit))
      if (io) steps.push(step({ ['Pronto' + op]: 0 }, commit))
      steps.push(step({ Avanza: 0 }), step({ Prepara: 1 }, halt ? stop : { CaricaIR: 1 }),
        step({ Prepara: 0 }), ...reset)
      return { inputs: { Comandi: command(op), FuoriProgramma: +outside, Jump }, steps }
    })
  })
}
