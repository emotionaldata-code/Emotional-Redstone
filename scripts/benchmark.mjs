import { createServer } from 'vite'

const server = await createServer({ server: { middlewareMode: true, hmr: false }, logLevel: 'error' })
try {
  const { fanout } = await server.ssrLoadModule('/tests/circuits.ts')
  const { Simulator, WORD_THRESHOLD } = await server.ssrLoadModule('/src/simulator.ts')
  const standard = fanout(4000)
  const downstream = fanout(4000, false, true)
  const ticks = Number(process.env.BENCH_TICKS ?? 12000)
  if (!Number.isSafeInteger(ticks) || ticks < 1) throw Error('BENCH_TICKS deve essere un intero positivo.')

  function measure({ lab, data }, source, activeData, mode) {
    const sim = new Simulator(lab.sim.graph)
    sim.step()
    for (let i = 0; i < activeData; i++) sim.toggle(data[i * 2].id)
    sim.step()
    for (let j = 0; j < 1400; j++) {
      sim.toggle(source.id)
      sim.step(mode)
    }
    let scalar = 0, packed = 0, groups = 0, changed = 0, masks = 0
    const start = performance.now()
    for (let j = 0; j < ticks; j++) {
      sim.toggle(source.id)
      sim.step(mode)
      scalar += sim.work.scalar
      packed += sim.work.packed
      groups += sim.work.groups
      changed += sim.work.changed
      masks += sim.work.fanout
    }
    return {
      'µs/tick': +((performance.now() - start) * 1000 / ticks).toFixed(3),
      'NAND scalari/tick': scalar / ticks,
      'NAND nelle parole/tick': packed / ticks,
      'parole/tick': groups / ticks,
      'reti cambiate/tick': changed / ticks,
      'maschere fan-out/tick': masks / ticks
    }
  }

  console.log(`Node ${process.versions.node} · ${ticks} tick/caso · soglia automatica: ${WORD_THRESHOLD} NAND interessate per parola`)
  const results = []
  for (const [scenario, circuit, source, activeData] of [
    ['Sparsa · 2 NAND', standard, standard.local, 0],
    ['Densa · uscite stabili', standard, standard.clock, 0],
    ['Densa · 2.000 uscite cambiano', standard, standard.clock, 2000],
    ['Densa · 2.000 uscite → 2.000 NAND', downstream, downstream.clock, 2000]
  ]) {
    for (const mode of ['scalar', 'word', 'auto']) {
      const trials = Array.from({ length: 5 }, () => measure(circuit, source, activeData, mode))
      trials.sort((a, b) => a['µs/tick'] - b['µs/tick'])
      results.push({ scenario, modo: mode, ...trials[2] })
    }
  }
  console.table(results)
} finally {
  await server.close()
}
