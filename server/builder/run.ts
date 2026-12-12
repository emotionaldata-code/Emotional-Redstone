import { jsonWord, parseWord, readBus, type Word } from '../../src/bus'
import type { Lab } from '../../src/lab'
import { Simulator } from '../../src/simulator'
import { endpointKey, localPins, pin, type Chip } from '../../src/world'
import { fail, type Run, type Tests } from './contracts'
import { resolve } from './inspect'

type Step = Run['steps'][number]
type Values = Record<string, Word>
type Port = { id: string; name?: string; block: string; net: number[] }

export function run(lab: Lab, request: Run | Tests, chip?: Chip) {
  const { graph } = lab.sim
  const inputs: Port[] = []
  const outputs: Port[] = []
  for (const b of lab.layout.blocks.values()) {
    if (b.kind !== 'lever' && b.kind !== 'lamp') continue
    const input = b.kind === 'lever'
    const list = input ? inputs : outputs
    const id = chip ? (input ? 'I' : 'O') + (list.length + 1) : b.id
    list.push({ id, name: b.name, block: b.id, net: graph.contacts.get(b.id + (input ? ':Y' : ':A'))! })
  }

  const cache = new Map([...inputs, ...outputs].map(p => [p.id, p.net]))
  const levers = new Map(inputs.map(p => [p.id, p]))
  function lever(ref: string) {
    if (!levers.has(ref)) levers.set(ref, resolve(inputs, ref, 'Ingresso'))
    return levers.get(ref)!
  }
  function lookup(ref: string) {
    if (/^net:\d+$/.test(ref)) {
      const net = Number(ref.slice(4))
      if (net < graph.count) return [net]
    }
    const wire = graph.wires.get(ref) ?? graph.contacts.get(ref)
    if (wire !== undefined) return wire
    const dot = ref.indexOf('.')
    const block = lab.layout.blocks.get(ref.slice(0, dot))
    if (dot > 0 && block) {
      const p = resolve(localPins(block, lab.library.chips), ref.slice(dot + 1), 'Pin')
      return graph.contacts.get(endpointKey(pin(block, p.id)))!
    }
    if (outputs.some(p => p.name === ref)) return resolve(outputs, ref, 'Lampada').net
    return lever(ref).net
  }
  let remaining = request.maxTicks
  let samples = 100_000
  let work = 50_000_000
  function charge(count: number) {
    samples -= count
    if (samples < 0) fail('limit', 'Troppe letture.', [], 'Riduci i casi o i segnali richiesti.', 413)
  }
  function sequence(sim: Simulator, steps: Step[]) {
    const start = sim.tick
    const snapshots: { step: number; tick: number; values: Values }[] = []
    function read(refs: string[]) {
      charge(refs.length)
      return Object.fromEntries(refs.map(ref => {
        if (!cache.has(ref)) cache.set(ref, lookup(ref))
        return [ref, jsonWord(readBus(cache.get(ref)!, sim.values))]
      }))
    }
    function set(ref: string, bit: Word) {
      const { block } = lever(ref)
      sim.set(block, bit)
    }
    function advance(ticks: number, untilStable = false) {
      while (ticks && !sim.stable) {
        sim.step()
        remaining--
        ticks--
        const { scalar, packed, changed, fanout } = sim.work
        work -= scalar + packed + changed + fanout
        if (work < 0) fail('limit', 'Troppi eventi.', [], 'Riduci tick o casi.', 413)
      }
      if (!untilStable && ticks) {
        sim.advance(ticks)
        remaining -= ticks
      }
      return sim.stable
    }
    const settle = () => advance(Math.min(request.settleTicks, remaining), true)
    const result = () => ({ ticks: sim.tick - start, tick: sim.tick, stable: sim.stable, snapshots })
    for (const [step, action] of steps.entries()) {
      const expected = action.expect ?? {}
      const failure = (reason: 'assertion' | 'unstable' | 'tick_limit', actual = read(Object.keys(expected))) => {
        charge(inputs.length)
        return {
          ...result(), passed: false, reason, step, expected, actual,
          inputs: Object.fromEntries(inputs.map(p => [p.id, sim.desired(p.block)]))
        }
      }
      for (const [ref, bit] of Object.entries(action.set ?? {})) set(ref, bit)
      if (action.ticks) {
        if (action.ticks > remaining) return failure('tick_limit')
        advance(action.ticks)
      }
      if (action.settle && !settle()) return failure(remaining ? 'unstable' : 'tick_limit')
      if (action.pulse) {
        const input = lever(action.pulse)
        if (input.net.length !== 1) throw Error('Impulso consentito solo su ingressi da un bit.')
        const high = sim.levers.get(input.block) || sim.values[input.net[0]]
        for (const bit of high ? [0, 1, 0] : [1, 0]) {
          set(action.pulse, bit)
          if (!settle()) return failure(remaining ? 'unstable' : 'tick_limit')
        }
      }
      if (action.read || action.snapshot) {
        const refs = action.snapshot ? [...outputs.map(p => p.id), ...(action.read ?? [])] : action.read!
        snapshots.push({ step, tick: sim.tick, values: read(refs) })
      }
      const actual = read(Object.keys(expected))
      if (Object.entries(expected).some(([ref, bit]) => BigInt(actual[ref]) !== parseWord(bit, cache.get(ref)!.length))) return failure('assertion', actual)
    }
    return { ...result(), passed: true, outputs: read(outputs.map(p => p.id)) }
  }
  if ('steps' in request) return sequence(lab.sim, request.steps)
  if (request.cases.length * (graph.count + graph.outputs.length) > 20_000_000)
    fail('limit', 'Troppi casi per il circuito.', [], 'Dividi i casi in più richieste.', 413)
  const saved = lab.sim.checkpoint()
  const results = request.cases.map(({ name, inputs, steps, expect }, index) => {
    const actions: Step[] = []
    if (inputs || !steps) actions.push({ set: inputs, settle: true })
    if (steps) actions.push(...steps)
    if (expect) actions.push({ expect })
    if (!actions.some(action => action.expect && Object.keys(action.expect).length))
      fail('expect', 'Test senza assertion.', [String(index)], 'Aggiungi expect al caso o a uno step.', 400)
    return { index, name, ...sequence(new Simulator(graph, undefined, saved), actions) }
  })
  const passed = results.filter(r => r.passed).length
  return { executed: results.length, passed, failed: results.length - passed, ticks: request.maxTicks - remaining, results }
}
