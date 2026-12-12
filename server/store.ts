import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isMainThread } from 'node:worker_threads'
import Database from 'better-sqlite3'
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { Library } from '../src/lab'
import { packLayout, packVisit, unpackLayout } from '../src/protocol'
import { Session, type Checkpoint } from '../src/session'
import { MAX_NAME_LENGTH, type Chip } from '../src/world'
import { chips, users, worlds } from './schema'

const file = resolve(process.env.DATABASE_PATH ?? 'data/redstone.sqlite')
mkdirSync(dirname(file), { recursive: true })
export const sqlite = new Database(file)
sqlite.pragma('foreign_keys = ON')
export const db = drizzle(sqlite)
if (isMainThread) {
  sqlite.pragma('journal_mode = WAL')
  migrate(db, { migrationsFolder: fileURLToPath(new URL('../migrations', import.meta.url)) })
}

export const findWorld = (id: string) => db.select({ id: worlds.id, owner: worlds.owner })
  .from(worlds).where(eq(worlds.id, id)).get()

export type WorldRef = Pick<typeof worlds.$inferSelect, 'id' | 'owner'>

export function loadSession(ref: WorldRef) {
  const result = readWorld(ref)
  if (!result) throw Error('Mondo non trovato.')
  return result.session
}

export function readWorld({ id, owner }: WorldRef) {
  const world = db.select({ saved: worlds.saved, version: worlds.version, name: worlds.name }).from(worlds)
    .where(and(eq(worlds.id, id), eq(worlds.owner, owner))).get()
  if (!world) return
  const { saved } = world
  const session = new Session(loadLibrary(owner), saved ? {
    ...saved, circuit: { ...saved.circuit, layout: unpackLayout(saved.circuit.layout) }
  } : undefined)
  return { id, name: world.name, version: world.version, session }
}

export function visitChip(id: number) {
  const chip = db.select({ world: { id: worlds.id, owner: worlds.owner, name: worlds.name } }).from(chips)
    .innerJoin(worlds, and(eq(worlds.id, chips.worldId), eq(worlds.owner, chips.owner)))
    .where(and(eq(chips.id, id), eq(chips.published, true))).get()
  if (!chip) return
  const { world } = chip
  return packVisit({ id: world.id, name: world.name }, loadSession(world))
}

export function deleteWorld(owner: number, id: string) {
  return db.transaction(() => {
    db.update(chips).set({ worldId: null }).where(and(eq(chips.owner, owner), eq(chips.worldId, id))).run()
    return db.delete(worlds).where(and(eq(worlds.owner, owner), eq(worlds.id, id))).run().changes > 0
  })
}

export function saveWorld(owner: number, id: string, checkpoint: Checkpoint, version?: number) {
  const { circuit } = checkpoint
  return db.update(worlds).set({ version: sql`${worlds.version} + 1`, saved: { ...checkpoint, circuit: { ...circuit, layout: packLayout(circuit.layout) } } })
    .where(and(eq(worlds.owner, owner), eq(worlds.id, id), version === undefined ? undefined : eq(worlds.version, version))).run().changes
}

export function loadLibrary(owner: number, library = new Library()) {
  const rows = db.select().from(chips).where(eq(chips.owner, owner)).orderBy(asc(chips.id)).all()
  for (const row of rows) {
    const chip = library.chips.get(row.key)
    if (chip) chip.name = row.name
    else library.create(row.name, unpackLayout(row.layout), row.listed)
    if (row.listed) library.hidden.delete(row.key)
    else library.hidden.add(row.key)
  }
  return library
}

export function saveChip(owner: number, chip: Chip, origin: { worldId: string } | { source: number; listed: boolean }) {
  const { id: key, name, inputs, outputs, layout } = chip
  db.insert(chips).values({ owner, key, name, inputs, outputs, layout: packLayout(layout), ...origin }).run()
}

export function deleteInventoryChip(owner: number, key: Chip['id']) {
  return db.update(chips).set({ listed: false, published: false })
    .where(and(eq(chips.owner, owner), eq(chips.key, key), eq(chips.listed, true))).run().changes > 0
}

export function setPublished(owner: number, chip: number | Chip['id'], published: boolean) {
  const match = typeof chip === 'number' ? eq(chips.id, chip) : eq(chips.key, chip)
  return db.update(chips).set({ published }).where(and(eq(chips.owner, owner), eq(chips.listed, true),
    match, published ? isNull(chips.source) : undefined)).run().changes > 0
}

export function publicLibrary(owner: number) {
  const imported = new Set(db.select({ source: chips.source }).from(chips).where(and(eq(chips.owner, owner), eq(chips.listed, true))).all()
    .map(chip => chip.source))
  return db.select({
    id: chips.id, name: chips.name, author: users.username, owner: chips.owner,
    inputs: chips.inputs, outputs: chips.outputs, worldId: chips.worldId
  }).from(chips).innerJoin(users, eq(users.id, chips.owner)).where(eq(chips.published, true))
    .orderBy(desc(chips.id)).all().map(({ owner: author, worldId, ...entry }) =>
      ({ ...entry, canVisit: worldId !== null, owned: owner === author || imported.has(entry.id) }))
}

type ChipRow = typeof chips.$inferSelect

export function importChip(owner: number, id: number) {
  const selected = db.select().from(chips).where(and(eq(chips.id, id), eq(chips.published, true))).get()
  if (!selected || selected.owner === owner) return false
  db.transaction(() => {
    const source = new Map(db.select().from(chips).where(eq(chips.owner, selected.owner)).all().map(row => [row.key, row]))
    const imported = new Map(db.select({ source: chips.source, key: chips.key }).from(chips)
      .where(eq(chips.owner, owner)).all().map(row => [row.source, row.key]))
    const library = loadLibrary(owner)
    const used = new Set(library.list().map(chip => chip.name.toLowerCase()))

    function availableName(base: string) {
      let name = base
      for (let i = 2; used.has(name.toLowerCase()); i++) {
        const suffix = ` (${i})`
        name = base.slice(0, MAX_NAME_LENGTH - suffix.length) + suffix
      }
      return name
    }

    function copy(row: ChipRow): Chip['id'] {
      const existing = imported.get(row.id)
      if (existing) return existing
      const layout = unpackLayout(row.layout)
      for (const block of layout.blocks.values()) {
        if (block.kind === 'lever' || block.kind === 'lamp' || block.kind === 'nand') continue
        block.kind = copy(source.get(block.kind)!)
      }
      const listed = row.id === id
      const chip = library.create(availableName(row.name), layout, listed)
      saveChip(owner, chip, { source: row.id, listed })
      imported.set(row.id, chip.id)
      return chip.id
    }

    const key = imported.get(id)
    if (!key) copy(selected)
    else if (library.hidden.has(key)) {
      const name = availableName(library.chips.get(key)!.name)
      db.update(chips).set({ listed: true, name }).where(and(eq(chips.owner, owner), eq(chips.key, key))).run()
    }
  }, { behavior: 'immediate' })
  return true
}
