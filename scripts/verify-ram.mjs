import assert from 'node:assert/strict'
import './memory.mjs'
import { boards } from './circuits.mjs'

const { lab, chip } = boards.get('RAM 4096x32')
const { sim } = lab
const [d, a, write] = chip.inputOrder
const q = lab.layout.blocks.get(chip.outputOrder[0])
const data = addr => Math.imul(addr+1, 0x9e3779b9) >>> 0
function settle() {
  const end = sim.tick + 512
  while (!sim.stable && sim.tick < end) sim.step()
  assert(sim.stable)
}
settle()
console.time('RAM')
for (let i=0; i<4096; i++) {
  sim.set(a,i)
  sim.set(d,data(i))
  settle()
  sim.set(write,1)
  settle()
  sim.set(write,0)
  settle()
}
for (let i=4095; i>=0; i--) {
  sim.set(a,i)
  settle()
  assert.equal(lab.signal(q,'A'),data(i),'Indirizzo '+i)
}
console.log('4096 indirizzi verificati',sim.graph.outputs.length,'NAND',sim.tick,'tick')
console.timeEnd('RAM')
