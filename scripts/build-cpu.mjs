// Populate a fresh local library. Use a separate account to avoid replacing player worlds.
import { randomBytes, randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { CLOCK_PERIOD } from '../src/program/hardware.ts'
import { assemble } from './cpu.mjs'
import { boards, library } from './circuits.mjs'
import { hashPassword } from '../server/auth.ts'
import { route } from '../server/builder/blueprint.ts'
import { db, saveChip, saveWorld, setPublished } from '../server/store.ts'
import { users, worlds } from '../server/schema.ts'

const username = process.env.REDSTONE_USER ?? 'laboratorio'
if (db.select().from(users).where(eq(users.username,username)).get()) throw Error('Scegli un nuovo utente per il laboratorio.')
const password = await hashPassword(process.env.REDSTONE_PASSWORD ?? randomBytes(32).toString('hex'))
const { lab: cpu } = assemble(true)

function set(lab, words, ticks = 1500) {
  for (const b of lab.layout.blocks.values()) {
    if (b.kind === 'lever' && b.name in words) lab.sim.set(b.id,words[b.name])
  }
  lab.sim.advance(ticks)
}
for (const { lab } of boards.values()) {
  route(lab.layout,library,lab.sim.graph)
  set(lab,{})
}
// LDI R0, 7 · LDI R1, 5 · ADD R2, R0, R1 · OUT R2 · HALT
set(cpu,{ Reset:1 })
set(cpu,{ Abilita:1 },CLOCK_PERIOD)
set(cpu,{ Abilita:0, Programma:1 })
for (const [Indirizzo,Codice] of [0x0c000007,0x0c800005,0x21020000,0x4c200000,0x04000000].entries()) {
  set(cpu,{ Indirizzo,Codice })
  set(cpu,{ Scrivi:1 })
  set(cpu,{ Scrivi:0 })
}
set(cpu,{ Reset:0, Programma:0, RicevitorePronto:1, Indirizzo:0, Codice:0 })
set(boards.get('ALU 32 bit').lab,{ A:7,B:5 })
set(boards.get('PC 16 bit').lab,{ Incrementa:1 })
set(boards.get('RAM 4096x32').lab,{ D:42,A:2048 })

db.transaction(() => {
  const { id: owner } = db.insert(users).values({ username,password }).returning().get()
  for (const [name,{chip,lab}] of boards) {
    const worldId = randomUUID()
    db.insert(worlds).values({ id:worldId,owner,name }).run()
    saveWorld(owner,worldId,{ circuit:lab.checkpoint(), simulation:lab.sim.checkpoint(), running:true,
      rate:lab===cpu ? 2000 : 10000 })
    saveChip(owner,chip,{worldId})
    setPublished(owner,chip.id,true)
    console.log(chip.id,name,lab.sim.graph.outputs.length,'NAND',lab.layout.wires.size,'cavi')
  }
})
