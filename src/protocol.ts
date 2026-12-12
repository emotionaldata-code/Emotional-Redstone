import type { Action, Session, Snapshot, Update } from './session'
import type { ChipInfo, Layout } from './world'

export type WorldInfo = { id: string; name: string }
export type PublishedChip = Pick<ChipInfo, 'name' | 'inputs' | 'outputs'> & {
  id: number; author: string; owned: boolean; canVisit: boolean
}
export type Home = { username: string; worlds: WorldInfo[]; chips: PublishedChip[] }
export type WorldAction = Action | { type: 'delete-chip'; key: ChipInfo['id'] } | { type: 'publish-chip'; name: string } | { type: 'unpublish-chip'; name: string }
export type WorldCommand = { request: number; action: WorldAction }
export type WorldUpdate = ReturnType<typeof packUpdate>

export function packLayout(layout: Layout) {
  return { blocks: [...layout.blocks], wires: [...layout.wires], junctions: [...layout.junctions] }
}

export function unpackLayout(layout: ReturnType<typeof packLayout>): Layout {
  return { blocks: new Map(layout.blocks), wires: new Map(layout.wires), junctions: new Map(layout.junctions) }
}

export function packUpdate(update: Update) {
  if (update.type !== 'snapshot') return update
  return packSnapshot(update)
}

function packSnapshot(update: Snapshot) {
  const { layout, contacts, wires, drivers, values, levers } = update
  return {
    ...update, layout: packLayout(layout), contacts: [...contacts], wires: [...wires],
    drivers: [...drivers], values, levers: [...levers]
  }
}

export function unpackUpdate(update: WorldUpdate): Update {
  if (update.type !== 'snapshot') return update
  return {
    ...update, layout: unpackLayout(update.layout), contacts: new Map(update.contacts), wires: new Map(update.wires),
    drivers: new Map(update.drivers), levers: new Map(update.levers)
  } satisfies Snapshot
}

export function packVisit(world: WorldInfo, session: Session) {
  const { lab } = session
  const placed = new Set([...lab.layout.blocks.values()].map(block => block.kind))
  for (const kind of placed) {
    const chip = lab.library.chips.get(kind)
    if (chip) for (const block of chip.layout.blocks.values()) placed.add(block.kind)
  }
  const chips = [...lab.library.chips.values()].filter(chip => placed.has(chip.id))
    .map(({ id, name, layout }) => ({ id, name, layout: packLayout(layout) }))
  return { world, demo: session.demo, layout: packLayout(lab.layout), chips, simulation: lab.sim.checkpoint(), rate: session.status().rate }
}

export type WorldPreview = ReturnType<typeof packVisit>
