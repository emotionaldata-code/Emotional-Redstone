import { createServer } from 'vite'

const server = await createServer({
  server: { middlewareMode: true, hmr: false }, optimizeDeps: { noDiscovery: true }, logLevel: 'error'
})
try {
  const { WireRoutes } = await server.ssrLoadModule('/src/routing.ts')
  const { emptyLayout, pin } = await server.ssrLoadModule('/src/world.ts')

  // Same obstructed five-cell connection, with increasing numbers of surrounding blocks.
  for (const size of [10, 30, 50]) {
    const layout = emptyLayout()
    const grid = Array.from({ length: size }, (_, x) => Array.from({ length: size }, (_, z) => {
      const block = { id: x + ',' + z, kind: 'nand', pos: [x, 0, z], rotation: 0 }
      layout.blocks.set(block.id, block)
      return block
    }))
    const routes = new WireRoutes(layout, new Map())
    const pairs = Array.from({ length: 100 }, (_, i) => {
      const x = i % (size - 5)
      const z = i * 7 % size
      return [pin(grid[x][z], 'Y'), pin(grid[x + 5][z], 'A')]
    })
    function measure() {
      const start = performance.now()
      for (const [from, to] of pairs) {
        if (!routes.path(from, [], to).length) throw Error('Percorso mancante')
      }
      return (performance.now() - start) / pairs.length
    }
    measure()
    const trials = Array.from({ length: 5 }, measure).sort((a, b) => a - b)
    console.log(layout.blocks.size, 'NAND ·', trials[2].toFixed(3), 'ms/percorso')
  }
} finally {
  await server.close()
}
