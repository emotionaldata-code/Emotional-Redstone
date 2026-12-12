import type { Editor } from './editor'
import { Library } from './lab'
import { unpackLayout, type WorldPreview } from './protocol'
import { Session, type Action, type Snapshot } from './session'
import type { Kind } from './world'

export function startVisit(preview: WorldPreview, view: Editor) {
  const library = new Library()
  const keys = new Map<string, Kind>()
  function unpack(data: WorldPreview['layout']) {
    const layout = unpackLayout(data)
    for (const b of layout.blocks.values()) b.kind = keys.get(b.kind) ?? b.kind
    return layout
  }
  for (const chip of preview.chips) keys.set(chip.id, library.create(chip.name, unpack(chip.layout), false).id)
  const session = new Session(library, {
    circuit: { layout: unpack(preview.layout), serial: 0 },
    simulation: preview.simulation, rate: preview.rate, running: true
  })
  const show = (state: Snapshot) => view.setState({ ...state, values:state.values.slice() })
  show(session.snapshot())
  return {
    command(action: Action) {
      const result = session.command({ request: 0, action })
      if (result.type === 'snapshot') show(result)
      else if (result.type === 'signals') view.apply(result.values, result.lever)
    },
    frame(ms: number) {
      const result = session.frame(ms)
      if (result?.type === 'signals' && result.values.length) view.apply(result.values)
    }
  }
}
