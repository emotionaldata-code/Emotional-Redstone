import { index, integer, sqliteTable, text, unique } from 'drizzle-orm/sqlite-core'
import type { packLayout } from '../src/protocol'
import type { Checkpoint } from '../src/session'

type Circuit = ReturnType<typeof packLayout>
export type SavedWorld = Omit<Checkpoint, 'circuit'> & { circuit: { layout: Circuit; serial: number } }

export const users = sqliteTable('users', {
  id: integer().primaryKey(),
  username: text().notNull().unique(),
  password: text().notNull()
})

export const sessions = sqliteTable('sessions', {
  tokenHash: text().primaryKey(),
  owner: integer().notNull().references(() => users.id),
  expires: integer().notNull()
}, table => [index('sessions_expiry').on(table.expires)])

export const worlds = sqliteTable('worlds', {
  id: text().primaryKey(),
  owner: integer().notNull().references(() => users.id),
  name: text().notNull(),
  version: integer().notNull().default(0),
  saved: text({ mode: 'json' }).$type<SavedWorld>()
}, table => [index('worlds_owner').on(table.owner)])

export const chips = sqliteTable('chips', {
  id: integer().primaryKey(),
  owner: integer().notNull().references(() => users.id),
  key: text().notNull().$type<`chip-${number}`>(),
  name: text().notNull(),
  inputs: integer().notNull(),
  outputs: integer().notNull(),
  layout: text({ mode: 'json' }).notNull().$type<Circuit>(),
  published: integer({ mode: 'boolean' }).notNull().default(false),
  source: integer(),
  worldId: text().references(() => worlds.id),
  listed: integer({ mode: 'boolean' }).notNull().default(true)
}, table => [unique().on(table.owner, table.key), unique().on(table.owner, table.source)])

export const programs = sqliteTable('programs', {
  id: text().primaryKey(),
  owner: integer().notNull().references(() => users.id),
  name: text().notNull(),
  language: text({ enum: ['assembly', 'red'] }).notNull(),
  source: text().notNull(),
  input: text().notNull(),
  text: integer({ mode: 'boolean' }).notNull(),
  version: integer().notNull().default(0)
}, table => [index('programs_owner').on(table.owner)])
