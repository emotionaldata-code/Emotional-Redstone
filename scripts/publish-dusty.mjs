import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { and, eq } from 'drizzle-orm'
import { chips, users, worlds } from '../server/schema.ts'
import { db, loadSession, saveChip, saveWorld, setPublished } from '../server/store.ts'
import { compileRed } from '../src/program/red.ts'
import { Runtime } from '../src/program/runtime.ts'
import { rates } from '../src/session.ts'

const name = 'AoC 01 · Dusty Shed'
const demo = {
  name: 'Dusty Shed', language: 'red', text: false, input: '7 3 12 7 5 3 7 12 3 7',
  source: readFileSync(new URL('../examples/dusty-shed.red', import.meta.url), 'utf8')
}
const username = process.env.REDSTONE_USER ?? 'laboratorio'
const cpu = db.select({ owner: chips.owner, id: chips.worldId }).from(chips)
  .innerJoin(users, eq(users.id, chips.owner))
  .where(and(eq(users.username, username), eq(chips.name, 'CPU 32 bit'), eq(chips.published, true))).get()
assert(cpu?.id, 'Manca il mondo pubblico CPU 32 bit di ' + username)
const { owner } = cpu
const exists = () => db.select({ id: worlds.id }).from(worlds)
  .where(and(eq(worlds.owner, owner), eq(worlds.name, name))).get()
assert(!exists(), 'Mondo già presente.')
const { lab } = loadSession(cpu)
const input = demo.input.split(' ').map(Number)
const runtime = new Runtime(lab, compileRed(demo.source).words, input)
runtime.resume()
runtime.advance(10_000_000)
const state = runtime.state()
assert.equal(state.status, 'halted')
assert.equal(state.consumed, input.length)
assert.deepEqual(state.output, [252])

// Leave the solved CPU on display. The IDE starts a fresh run on demand.
const ports = new Map([...lab.layout.blocks.values()].map(b => [b.name, b]))
for (const pin of ['Abilita', 'Indirizzo', 'Codice']) lab.sim.set(ports.get(pin).id, 0)
lab.sim.advance(1500)
assert.equal(lab.signal(ports.get('Out'), 'A'), 252)
const chip = lab.library.create(name, lab.layout)
const worldId = randomUUID()
const saved = { circuit: lab.checkpoint(), simulation: lab.sim.checkpoint(), running: true, rate: rates.turbo, demo }
db.transaction(() => {
  assert(!exists(), 'Mondo già presente.')
  db.insert(worlds).values({ id: worldId, owner, name }).run()
  assert.equal(saveWorld(owner, worldId, saved), 1)
  saveChip(owner, chip, { worldId })
  assert(setPublished(owner, chip.id, true))
}, { behavior: 'immediate' })
console.log(name, worldId, chip.id, state.output)
