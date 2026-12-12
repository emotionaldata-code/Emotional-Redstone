import assert from 'node:assert/strict'
import { Simulator } from '../src/simulator.ts'
import { readBus } from '../src/bus.ts'
import { endpointKey } from '../src/world.ts'
import { CLOCK_PERIOD, PROGRAM_SIZE } from '../src/program/hardware.ts'
import { assemble } from './cpu.mjs'

const full = process.argv.includes('--full')
const jumps = ['JMP','JZ','JNZ','JLT','JLTU','JR','JEOF']
const commands = [
  'NOP','HALT','MOV','LDI','LUI','CMP','SAR',null,'ADD','SUB','AND','OR','XOR','NOT','SHL','SHR',
  'LOAD','STORE','IN','OUT',null,null,null,null,...jumps
]

const { lab, probes } = assemble(full)
const { graph } = lab.sim
const inputs = new Map([...lab.layout.blocks.values()].filter(b => b.kind === 'lever').map(b => [b.name,b.id]))
const nets = Object.fromEntries([...probes].map(([key,p]) => [key,graph.contacts.get(endpointKey(p))]))
console.log(graph.outputs.length, 'NAND')

function run(name, program, input, expected, fault = false) {
  assert(program.length <= PROGRAM_SIZE)
  const sim = new Simulator(graph)
  const read = ref => sim.values[nets[ref][0]]
  const word = ref => Number(readBus(nets[ref],sim.values)) | 0
  function set(values) {
    for (const [key, value] of Object.entries(values)) sim.set(inputs.get(key),value)
  }
  function settle(values) {
    set(values)
    sim.advance(2000)
    assert(sim.stable)
  }

  // Reset with one full pair of pulses before programming, even after a cold start.
  settle({ Reset: 1 })
  set({ Abilita: 1 })
  sim.advance(CLOCK_PERIOD)
  settle({ Abilita: 0, Programma: 1 })
  assert.equal(word('pc.Q', 16), 0)
  program.forEach((value, i) => {
    settle({ Indirizzo: i, Codice: value })
    settle({ Scrivi: 1 })
    settle({ Scrivi: 0 })
    assert.equal(word('program.Q'), value)
  })
  settle({ Programma: 0, Reset: 0 })

  const output = []
  let consumed = 0, sent = 0, count = 0
  function cycle() {
    // Count edges rather than polling the final levels. Narrow duplicate strobes must fail.
    const edge = (net, value) => {
      if (!value) return
      if (net === nets['io.ConfermaIN'][0]) consumed++
      if (net === nets['io.ConfermaOUT'][0]) sent++
    }
    for (let i = 0; i < CLOCK_PERIOD; i++) sim.step('auto', edge)
    assert.equal(read('clock.Prepara') | read('clock.Avanza'), 0)
  }
  set({ Abilita: 1 })
  // Sample during the low interval after Avanza. Keep the oscillator running throughout.
  const limit = 100 + 4 * (input?.length ?? 0)
  for (; count < limit; count++) {
    cycle()
    const address = word('pc.Q', 16)
    if (address < PROGRAM_SIZE) {
      assert.equal(read('cu.Esecuzione'), 1)
      assert.equal(word('ir.Q'), program[address], name + ' PC ' + address)
    }
    if (read('cu.Fermo')) {
      assert.equal(read('cu.Errore'), +fault)
      if (!fault) assert.equal(program[address], ins('HALT'))
      cycle()
      assert.equal(word('pc.Q', 16), address)
      assert.equal(read('cu.Fermo'), 1)
      break
    }
    const take = read('dec.IN'), send = read('dec.OUT')
    const before = consumed
    if (take || send) {
      // Hold the device unavailable for one execution cycle, including on EOF.
      assert.equal(read('cu.Attesa'), 1)
      cycle()
      assert.equal(word('pc.Q', 16), address)
      assert.equal(read('cu.Attesa'), 1)
      assert.equal(consumed, before)
      assert.equal(sent, output.length)
      if (take) {
        assert(consumed <= input.length)
        const eof = consumed === input.length
        set({ In: eof ? 0 : input[consumed], Disponibile: +!eof, FineInput: +eof })
      } else set({ RicevitorePronto: 1 })
    }
    cycle()
    assert.equal(read('cu.Esecuzione'), 0)
    assert.equal(consumed, before + take)
    assert.equal(sent, output.length + send)
    if (send) output.push(word('io.Out'))
    if (take) assert.equal(read('io.EOF'), +(before === input.length))
    set({ Disponibile: 0, FineInput: 0, RicevitorePronto: 0 })
  }
  assert(count < limit, 'Timeout ' + name)
  assert.equal(consumed, input ? input.length + 1 : 0)
  assert.equal(sent, expected.length)
  assert.deepEqual(output, expected)
  settle({ Abilita: 0 })
  console.log(name, 'OK', count, 'istruzioni eseguite, output', output)
}

function ins(op, dest = 0, a = 0, b = 0, imm = 0) {
  const code = commands.indexOf(op)
  assert(code >= 0)
  return code << 26 | dest << 23 | a << 20 | b << 17 | imm
}
const load = (reg, value) => ins('LDI', reg, 0, 0, value)
const jump = (op, addr) => ins(op, 0, 0, 0, addr)
const out = reg => ins('OUT', 0, reg)
const halt = ins('HALT')
run('Esempio docs/isa.md', [0x0c000005, 0x0c800001, 0x24020000, 0x68000002, 0x4c000000, 0x04000000], null, [0])
run('Conto alla rovescia', [
  load(0, 5), load(1, 1), ins('SUB', 0, 0, 1), out(0), jump('JNZ', 2), halt
], null, [4, 3, 2, 1, 0])
const sum = [load(0, 0), ins('IN', 1), jump('JEOF', 5), ins('ADD', 0, 0, 1), jump('JMP', 1), out(0), halt]
run('Somma', sum, [12, 0, -5, 9], [16])
run('Input vuoto', sum, [], [0])
const stream = Array.from({ length: 4097 }, (_, i) => i - 1024)
if (!full) run('Somma in streaming', sum, stream, [stream.reduce((a, b) => a + b, 0)])
run('RAM', [
  load(1, full ? 2047 : 7), load(2, full ? 2048 : 8), load(3, 0xcafe), ins('STORE', 0, 1, 3),
  ins('NOT', 3, 3), ins('STORE', 0, 2, 3), ins('LOAD', 4, 1), ins('LOAD', 5, 2), out(4), out(5), halt
], null, [0xcafe, ~0xcafe])
run('Accessi consecutivi e indirizzo sovrascritto', [
  load(0, 3), load(1, 5), load(2, 0xabcd), ins('STORE', 0, 0, 1),
  ins('STORE', 0, 1, 2), ins('LOAD', 0, 0), ins('LOAD', 1, 0), out(0), out(1), halt
], null, [5, 0xabcd])
run('Riporto e prestito su 32 bit', [
  load(0, 0), ins('NOT', 1, 0), load(2, 1),
  ins('ADD', 3, 1, 2), jump('JNZ', 11), jump('JLTU', 11), out(3),
  ins('SUB', 4, 0, 2), jump('JLTU', 10), halt, out(4), halt
], null, [0, -1])
run('Salti e confronti', [
  ins('LUI', 0, 0, 0, 0x8000), load(1, 1), ins('CMP', 0, 0, 1), jump('JLT', 5), halt,
  ins('CMP', 0, 1, 0), jump('JLTU', 8), halt, ins('CMP', 0, 1, 1), jump('JZ', 11), halt,
  load(2, 14), ins('JR', 0, 2), halt, out(2), halt
], null, [14])
run('Logica e shift', [
  ins('LUI', 1, 0, 0, 0x8000), load(2, 0x33), ins('OR', 3, 1, 2), ins('SAR', 4, 3), out(4),
  ins('SHR', 4, 3), out(4), ins('SHL', 4, 3), out(4), ins('AND', 4, 4, 2), ins('XOR', 4, 4, 2),
  ins('MOV', 5, 4), out(5), ins('NOP'), halt
], null, [0x80000033 >> 1, 0x80000033 >>> 1, 0x66, 0x11])
run('Opcode non valido', [-1], null, [], true)
const last = PROGRAM_SIZE - 1
const distant = [load(0, 42), jump('JMP', last - 1)]
distant[last - 1] = out(0)
distant[last] = halt
run('Ultima istruzione', distant, null, [42])
run('Fuori programma', [jump('JMP', PROGRAM_SIZE)], null, [], true)
