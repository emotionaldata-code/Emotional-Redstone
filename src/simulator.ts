import { bitId, type Graph } from './compiler'
import { jsonWord, parseWord, type Word } from './bus'

export type Evaluation = 'auto' | 'scalar' | 'word'
export type Work = { scalar: number; groups: number; packed: number; changed: number; fanout: number }
export type Simulation = { tick: number; values: number[]; levers: [string, number][]; pending: number[] }

const popcount = (bits: number) => {
  bits -= (bits >>> 1) & 0x55555555
  bits = (bits & 0x33333333) + ((bits >>> 2) & 0x33333333)
  return (((bits + (bits >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24
}

// Switch to a word when enough gates in it are dirty to pay for bit counting.
export const WORD_THRESHOLD = 8

export class Simulator {
  tick = 0
  readonly values: Uint8Array
  readonly work: Work = { scalar: 0, groups: 0, packed: 0, changed: 0, fanout: 0 }
  readonly levers = new Map<string, number>()
  private readonly leverEvents: Int32Array
  private readonly leverSlots: Int32Array
  private leverCount = 0
  private readonly left: Int32Array
  private readonly right: Int32Array
  private readonly output: Int32Array
  private readonly dirty: Int32Array
  private readonly valid: Int32Array
  private readonly groups: Uint32Array
  private groupCount = 0
  private current: Int32Array
  private next: Int32Array
  private pendingCount = 0

  constructor(readonly graph: Graph, previous?: Simulator, saved?: Simulation) {
    this.values = saved ? Uint8Array.from(saved.values) : new Uint8Array(graph.count)
    this.leverEvents = new Int32Array(graph.levers.size)
    this.leverSlots = new Int32Array(graph.count).fill(-1)
    const size = graph.outputs.length
    const words = Math.ceil(size / 32)
    this.left = new Int32Array(words)
    this.right = new Int32Array(words)
    this.output = new Int32Array(words)
    this.dirty = new Int32Array(words)
    this.valid = new Int32Array(words).fill(-1)
    if (size % 32) this.valid[words - 1] = 2 ** (size % 32) - 1
    this.groups = new Uint32Array(words)
    this.current = new Int32Array(size)
    this.next = new Int32Array(size)
    if (previous) {
      const old = previous.graph
      this.tick = previous.tick
      for (const [id, net] of graph.levers) {
        const desired = previous.levers.get(id) ?? 0
        this.levers.set(id, desired)
        const oldNet = old.levers.get(id)
        if (oldNet !== undefined) this.values[net] = previous.values[oldNet]
        if (desired !== this.values[net]) this.queueLever(net, desired)
      }
      // Instances are immutable. Their NANDs keep their order even when
      // removing another block shifts the entire range.
      for (const [id, { start, end }] of graph.plan.ranges) {
        const range = old.plan.ranges.get(id)
        if (!range) continue
        for (let i = start; i < end; i++) {
          this.values[graph.outputs[i]] = previous.values[old.outputs[range.start + i - start]]
        }
      }
    }
    if (saved) {
      this.tick = saved.tick
      this.next.set(saved.pending)
      this.pendingCount = saved.pending.length
      for (const [id, bit] of saved.levers) {
        this.levers.set(id, bit)
        const net = graph.levers.get(id)!
        if (bit !== this.values[net]) this.queueLever(net, bit)
      }
    }
    for (let i = 0; i < size; i++) {
      const group = i >>> 5
      const mask = 1 << (i & 31)
      const a = this.values[graph.a[i]]
      const b = this.values[graph.b[i]]
      const out = this.values[graph.outputs[i]]
      if (a) this.left[group] |= mask
      if (b) this.right[group] |= mask
      if (out) this.output[group] |= mask
      if (saved) continue
      // A NAND has exactly one tick of delay. Its pending output is fully
      // determined by the current inputs, including after a wire edit.
      const value = 1 ^ (a & b)
      if (value !== out) this.enqueue(i, value)
    }
  }

  get stable() { return !this.pendingCount && !this.leverCount }

  checkpoint(): Simulation {
    return {
      tick: this.tick, values: [...this.values], levers: [...this.levers],
      pending: [...this.next.subarray(0, this.pendingCount)]
    }
  }

  desired(id: string) {
    const width = this.graph.contacts.get(id + ':Y')!.length
    let n = 0n
    for (let i = width - 1; i >= 0; i--) n = n * 2n + BigInt(this.levers.get(bitId(id, i)) ?? 0)
    return jsonWord(n)
  }

  set(id: string, value: Word) {
    const bus = this.graph.contacts.get(id + ':Y')
    if (!bus || !this.graph.levers.has(id)) throw Error('Ingresso inesistente.')
    const word = parseWord(value, bus.length)
    bus.forEach((net, i) => {
      const key = bitId(id, i)
      const bit = Number(word >> BigInt(i) & 1n)
      if ((this.levers.get(key) ?? 0) === bit) return
      this.levers.set(key, bit)
      this.queueLever(net, bit)
    })
  }

  toggle(id: string) {
    if (this.graph.contacts.get(id + ':Y')?.length !== 1) throw Error('Scegli una leva da 1 bit.')
    const net = this.graph.levers.get(id)
    if (net === undefined) throw Error('Punta una leva.')
    const bit = 1 ^ (this.levers.get(id) ?? 0)
    this.levers.set(id, bit)
    this.queueLever(net, bit)
  }

  private queueLever(net: number, bit: number) {
    let slot = this.leverSlots[net]
    if (slot < 0) {
      slot = this.leverCount++
      this.leverSlots[net] = slot
    }
    this.leverEvents[slot] = (net << 1) | bit
  }

  private enqueue(gate: number, value: number) {
    // Both halves of an uninitialised latch would fall in lockstep. Let
    // the first fall alone so the feedback settles to complementary bits.
    if (!value) {
      const control = this.graph.latchControl[gate]
      if (control >= 0 && this.values[control]) return
    }
    this.next[this.pendingCount++] = (gate << 1) | value
  }

  private commit(net: number, value: number, changed?: (net: number, value: number) => void) {
    if (this.values[net] === value) return
    this.values[net] = value
    this.work.changed++
    const { offsets, groups, a, b } = this.graph.fanout
    const end = offsets[net + 1]
    this.work.fanout += end - offsets[net]
    for (let i = offsets[net]; i < end; i++) {
      const group = groups[i]
      if (!this.dirty[group]) this.groups[this.groupCount++] = group
      this.dirty[group] |= a[i] | b[i]
      if (value) {
        this.left[group] |= a[i]
        this.right[group] |= b[i]
      } else {
        this.left[group] &= ~a[i]
        this.right[group] &= ~b[i]
      }
    }
    changed?.(net, value)
  }

  advance(ticks: number, budgetMs?: number): [number, number][] {
    const changed = new Map<number, number>()
    const collect = (net: number, bit: number) => { if (net < this.graph.ports) changed.set(net, bit) }
    const deadline = budgetMs === undefined ? Infinity : performance.now() + budgetMs
    for (let i = 0; i < ticks; i++) {
      if (!this.pendingCount && !this.leverCount) {
        this.tick += ticks - i
        const work = this.work
        work.scalar = work.groups = work.packed = work.changed = work.fanout = 0
        break
      }
      this.step('auto', collect)
      // Sparse ticks are cheaper than reading the clock. Check every dense burst immediately.
      if (budgetMs !== undefined && ((i & 15) === 15 || this.work.fanout > 512 || this.pendingCount > 512)
        && performance.now() >= deadline) break
    }
    return [...changed]
  }

  step(mode: Evaluation = 'auto', changed?: (net: number, value: number) => void) {
    this.tick++
    const work = this.work
    work.scalar = work.groups = work.packed = work.changed = work.fanout = 0
    const count = this.pendingCount
    const buffer = this.current
    this.current = this.next
    this.next = buffer
    this.pendingCount = 0
    for (let i = 0; i < this.leverCount; i++) {
      const event = this.leverEvents[i]
      const net = event >>> 1
      this.leverSlots[net] = -1
      this.commit(net, event & 1, changed)
    }
    this.leverCount = 0
    for (let i = 0; i < count; i++) {
      const event = this.current[i]
      const gate = event >>> 1
      const value = event & 1
      this.output[gate >>> 5] ^= 1 << (gate & 31)
      this.commit(this.graph.outputs[gate], value, changed)
    }
    for (let i = 0; i < this.groupCount; i++) {
      const group = this.groups[i]
      let mask = this.dirty[group]
      this.dirty[group] = 0
      const offset = group << 5
      if (mode === 'word' || (mode === 'auto' && (mask === -1 || popcount(mask) >= WORD_THRESHOLD))) {
        const result = ~(this.left[group] & this.right[group]) & this.valid[group]
        mask &= result ^ this.output[group]
        work.groups++
        work.packed += Math.min(32, this.graph.outputs.length - offset)
        while (mask) {
          const bit = mask & -mask
          this.enqueue(offset + 31 - Math.clz32(bit), Number((result & bit) !== 0))
          mask ^= bit
        }
      } else {
        if (mode === 'auto') {
          // Inputs are already packed by commit. Skip sparse gates whose output
          // won't change, avoiding random reads of the two source nets.
          const stable = mask & ((this.left[group] & this.right[group]) ^ this.output[group])
          work.scalar += popcount(stable)
          mask ^= stable
        }
        while (mask) {
          const bit = mask & -mask
          const gate = offset + 31 - Math.clz32(bit)
          const value = 1 ^ (this.values[this.graph.a[gate]] & this.values[this.graph.b[gate]])
          work.scalar++
          if (value !== this.values[this.graph.outputs[gate]]) this.enqueue(gate, value)
          mask ^= bit
        }
      }
    }
    this.groupCount = 0
  }
}
