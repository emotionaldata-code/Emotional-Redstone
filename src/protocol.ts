import type { Layout } from './world'

export function packLayout(layout: Layout) {
  return { blocks: [...layout.blocks], wires: [...layout.wires], junctions: [...layout.junctions] }
}

export function unpackLayout(layout: ReturnType<typeof packLayout>): Layout {
  return { blocks: new Map(layout.blocks), wires: new Map(layout.wires), junctions: new Map(layout.junctions) }
}
