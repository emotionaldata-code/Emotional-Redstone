import { CLOCK_PERIOD } from '../src/program/hardware.ts'
import { board } from './circuits.mjs'

const idle = { Prepara: 0, Avanza: 0 }

export function delayCases(ticks) {
  const steps = [{ set: { Ingresso: 1 }, settle: true, expect: { Uscita: 0 } }]
  for (const set of [{ Abilita: 1 }, { Ingresso: 0 }, { Ingresso: 1 }]) {
    const bit = set.Ingresso ?? 1
    steps.push({ set, ticks, expect: { Uscita: 1 - bit } }, { ticks: 1, expect: { Uscita: bit } })
  }
  steps.push({ set: { Abilita: 0 }, ticks: 3, expect: { Uscita: 0 } }, { settle: true })
  return [{ steps }]
}

export function clockCases() {
  const stop = { set: { Abilita: 0 }, ticks: 3, expect: idle }
  const ready = { settle: true, expect: idle }
  // Check every tick, including the inactive intervals between pulses.
  const run = length => Array.from({ length }, (_, i) => {
    const t = i % CLOCK_PERIOD + 1
    const expect = { Prepara: +(t >= 7 && t < 40), Avanza: +(t >= 139 && t < 170) }
    return i ? { ticks: 1, expect } : { set: { Abilita: 1 }, ticks: 1, expect }
  })
  return [{ steps: [ready, ...run(2 * CLOCK_PERIOD + 16), stop, ready, ...run(146), stop, ready, ...run(80), stop, ready] }]
}

let stage = 'AND'
for (const ticks of [8,32,128,512]) {
  const name = 'RITARDO '+ticks+' tick'
  board(name,'Ingresso Abilita','Uscita', ({ gate }) => {
    let signal = 'Ingresso'
    for (let i=0; i<4; i++) signal = gate(stage,signal,'Abilita')
    return [signal]
  })
  stage = name
}
board('CLOCK 2 fasi','Abilita','Prepara Avanza', ({ gate, label }) => {
  const phase = gate('AND','feedback','Abilita')
  label('feedback',gate('NOT',gate('RITARDO 128 tick',phase,'Abilita')))
  const delayed = gate('RITARDO 32 tick',phase,'Abilita')
  const pulse = (a,b) => gate('AND',gate('AND',a,gate('NOT',b)),'Abilita')
  return [pulse(phase,delayed),pulse(delayed,phase)]
})
