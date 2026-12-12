import { compile } from './compiler'
import type { Editor } from './editor'
import { unpackLayout, type WorldPreview } from './protocol'
import { Simulator } from './simulator'

export function startVisit(preview: WorldPreview, view: Editor) {
  const layout = unpackLayout(preview.layout)
  const { chips, simulation, rate } = preview
  const catalogue = new Map(chips.map(({ info }) => [info.id, info]))
  const schemas = new Map(chips.map(({ info, schema }) => [info.id, schema]))
  const graph = compile(layout, catalogue, schemas)
  const sim = new Simulator(graph, undefined, simulation)
  const { contacts, wires, drivers } = graph
  view.setState({
    type: 'snapshot', layout, contacts, wires, drivers, placedChips: [...catalogue.values()], catalogue: [],
    values: sim.values.slice(), levers: new Map(sim.levers), tick: sim.tick, running: true, rate
  })

  let elapsed = 0
  return {
    toggle(id: string) {
      sim.toggle(id)
      view.apply([], [id, sim.levers.get(id)!])
    },
    frame(ms: number) {
      elapsed += Math.min(ms, 250) * rate / 1000
      const ticks = Math.floor(elapsed)
      if (!ticks) return
      elapsed -= ticks
      const changed = sim.advance(ticks, 4)
      if (changed.length) view.apply(changed)
    }
  }
}
