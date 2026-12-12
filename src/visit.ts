import { Library } from './lab'
import { unpackLayout, type WorldPreview } from './protocol'
import { Session, type Command, type Update } from './session'
import type { Kind } from './world'

export function startVisit(preview: WorldPreview, receive: (update: Update) => void) {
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
    demo: preview.demo, simulation: preview.simulation, rate: preview.rate, running: true
  })
  function show(update?: Update) {
    if (update?.type === 'snapshot') update.values = update.values.slice()
    if (update) receive(update)
  }
  show(session.snapshot())
  return {
    command: (command: Command) => show(session.command(command)),
    frame: (ms: number) => show(session.frame(ms))
  }
}
