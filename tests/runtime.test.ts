import { beforeAll, describe, expect, it } from 'vitest'
import { Lab } from '../src/lab'
import { assemble, assemblyExample } from '../src/program/assembler'
import { CLOCK_PERIOD, PROGRAM_SIZE } from '../src/program/hardware'
import { isCpu, Runtime } from '../src/program/runtime'
import { Session, type Action } from '../src/session'
// @ts-expect-error The same JavaScript generator builds the public CPU world.
import { assemble as cpu } from '../scripts/cpu.mjs'

describe('Debug sulla CPU a NAND', () => {
  let lab: Lab
  beforeAll(() => { lab = cpu(true).lab }, 30_000)

  it('rifiuta mondo, codice e input non validi senza toccare il circuito', () => {
    const original = lab.sim
    expect(isCpu(new Lab())).toBe(false)
    expect(isCpu(lab)).toBe(true)
    for (const name of ['Control Unit', 'RAM 4096x32', 'Salti condizionali', 'Banco 8 registri']) {
      const blocks = new Map(lab.layout.blocks)
      const missing = [...blocks.values()].find(b => lab.library.chips.get(b.kind)?.name === name)!
      blocks.delete(missing.id)
      expect(isCpu({ library: lab.library, layout: { ...lab.layout, blocks } })).toBe(false)
    }
    expect(() => new Runtime(lab, [])).toThrow()
    expect(() => new Runtime(lab, Array(PROGRAM_SIZE + 1).fill(0))).toThrow()
    expect(() => new Runtime(lab, [0], [2 ** 32])).toThrow()
    expect(lab.sim).toBe(original)
  })

  it('ferma prima del fetch, distingue tick, ciclo e istruzione e legge registri e flag', () => {
    const code = assemble('LDI R0, 2\nLDI R1, 1\nSUB R0,R0,R1\nJNZ 2\nHALT')
    const rt = new Runtime(lab, code.words, [], [0, 2])
    rt.resume()
    expect(rt.state()).toMatchObject({ status: 'breakpoint', pc: 0, instructions: 0 })
    const start = lab.sim.tick
    rt.step('tick')
    expect(rt.state().status).toBe('paused')
    expect(lab.sim.tick - start).toBe(1)
    rt.step('cycle')
    expect(lab.sim.tick - start).toBe(CLOCK_PERIOD)
    expect(rt.state()).toMatchObject({ pc: 0, phase: 'execute', ir: code.words[0] })
    rt.step('instruction')
    expect(lab.sim.tick - start).toBe(2 * CLOCK_PERIOD)
    expect(rt.state()).toMatchObject({ phase: 'fetch', pc: 1, registers: [2,0,0,0,0,0,0,0] })
    for (const n of [2, 1]) {
      rt.resume()
      rt.advance(10_000)
      expect(rt.state()).toMatchObject({ status: 'breakpoint', pc: 2, registers: [n,1,0,0,0,0,0,0] })
    }
    rt.resume()
    rt.advance(10_000)
    expect(rt.state()).toMatchObject({ status: 'halted', pc: 4, flags: { zero: true, carry: true } })
  })

  it('legge input, EOF e output senza duplicati anche con un tick per frame', () => {
    const rt = new Runtime(lab, assemble(assemblyExample).words, [12, 0, -5, 9])
    rt.resume()
    for (let i = 0; i < 20_000 && rt.running; i++) rt.advance(1)
    expect(rt.state()).toMatchObject({ status: 'halted', output: [16], consumed: 4, flags: { eof: true } })
    expect(rt.state(0, 1)).toMatchObject({ outputStart: 1, output: [] })
  })

  it('raggiunge l’ultima parola e verifica la RAM a cavallo dei banchi', () => {
    const code = assemble('LDI R0,2048\nIN R7\nSTORE [R0],R7\nJMP 511\n' + 'NOP\n'.repeat(507) + 'HALT')
    const rt = new Runtime(lab, code.words, [-17])
    rt.resume()
    rt.advance(5000)
    expect(rt.state(2047)).toMatchObject({ status: 'halted', pc: 511, ramStart: 2047 })
    expect(rt.state(2047).ram.slice(0, 3)).toEqual([0, -17, 0])
  })

  it('riparte a freddo, segnala gli opcode illegali e resta fermo dopo il guasto', () => {
    const rt = new Runtime(lab, [-1])
    rt.step('instruction')
    expect(rt.state()).toMatchObject({ status: 'fault', ir: 0xffffffff, registers: Array(8).fill(0) })
    expect(rt.state(2048).ram[0]).toBe(0)
    rt.resume()
    expect(rt.running).toBe(false)
  })

  it('isola il debug dalla sessione, anche con riavvio e ispezione di un chip', () => {
    const session = new Session(lab.library, {
      circuit: lab.checkpoint(), simulation: lab.sim.checkpoint(), running: false, rate: 50_000
    })
    const original = session.lab.sim
    let request = 0
    const send = (action: Action) => session.command({ request: ++request, action })
    const load: Action = {
      type: 'load', words: assemble('IN R2\nOUT R2\nHALT').words,
      run: true, input: Array(65536).fill(-17), breakpoints: [1]
    }
    expect(send(load)).toMatchObject({ type: 'snapshot', cpu: true, running: true })
    expect(send({ type: 'pause' })).toMatchObject({ type: 'signals', running: false })
    expect(session.frame(25)).toBeUndefined()
    expect(send({ type: 'step' }).debug?.status).toBe('paused')
    let update = send({ type: 'continue' })
    for (let i = 0; update.running && i < 50; i++) update = session.frame(25)!
    expect(update.debug).toMatchObject({ status: 'breakpoint', pc: 1, consumed: 1 })
    expect(send({ type: 'debug', op: 'instruction' }).debug).toMatchObject({ output: [-17], outputStart: 0 })
    expect(send({ type: 'debug', op: 'ram', ramStart: 512 }).debug).toMatchObject({ ramStart: 512, output: [], outputStart: 1 })
    expect(send({ type: 'set', id: 'b1', value: 0 }).type).toBe('error')
    expect(send({ ...load, words: [] }).type).toBe('error')
    expect(send({ ...load, run: false }).debug).toMatchObject({ pc: 0, outputStart: 0 })
    const id = [...lab.sim.graph.instances.keys()][0]
    expect(send({ type: 'inspect', id })).toMatchObject({ type: 'snapshot', cpu: false })
    expect(send(load).type).toBe('error')
    expect(send({ type: 'debug', op: 'cycle' }).debug?.phase).toBe('execute')
    send({ type: 'rate', rate: 100_000 })
    const saved = session.checkpoint()
    expect(saved.running).toBe(false)
    expect(saved.rate).toBe(100_000)
    expect(saved.simulation.tick).toBe(original.tick)
    expect(saved.simulation.levers).toEqual([...original.levers])
    expect(send({ type: 'debug', op: 'stop' })).toMatchObject({ type: 'snapshot', running: false })
    expect(session.lab.sim).toBe(original)
    expect(send({ type: 'inspect' })).toMatchObject({ cpu: true, rate: 100_000 })
    expect(session.status().debug).toBeUndefined()
  }, 15_000)
})
