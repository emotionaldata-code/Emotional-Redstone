import { Session, rates } from '../src/session.ts'
import { CLOCK_PERIOD } from '../src/program/hardware.ts'
import { assemble } from './cpu.mjs'

const { lab } = assemble(true)
const session = new Session(lab.library, {
  circuit: lab.checkpoint(), simulation: lab.sim.checkpoint(), running: true, rate: rates.turbo
})
const { sim } = session.lab
const pins = new Map([...lab.layout.blocks.values()].map(b => [b.name, b.id]))
function drive(values, ticks = 1500) {
  for (const [name, value] of Object.entries(values)) sim.set(pins.get(name), value)
  sim.advance(ticks)
}
drive({ Reset: 1 })
drive({ Abilita: 1 }, CLOCK_PERIOD)
drive({ Abilita: 0, Programma: 1 })
// LDI R1,1 · NOT R2,R2 · STORE [R0],R2 · LOAD R3,[R0] · ADD R0,R0,R1 · JMP 1
for (const [Indirizzo, Codice] of [0x0c800001,0x35200000,0x44040000,0x41800000,0x20020000,0x60000001].entries()) {
  drive({ Indirizzo, Codice })
  drive({ Scrivi: 1 })
  drive({ Scrivi: 0 })
}
drive({ Reset: 0, Programma: 0 })
drive({ Abilita: 1 }, CLOCK_PERIOD * 100)
const frames = 80
for (const [mode, rate] of Object.entries(rates)) {
  session.command({ request: 1, action: { type: 'rate', rate } })
  const before = sim.tick, start = performance.now()
  for (let i = 0; i < frames; i++) session.frame(25)
  const ticks = (sim.tick - before) * 40 / frames
  console.log(mode, ticks, 'tick/s', Math.round(ticks / (CLOCK_PERIOD * 2)), 'istr/s',
    ((performance.now() - start) / frames).toFixed(2), 'ms/frame')
}
