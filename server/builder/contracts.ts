import { z } from 'zod'
import { sourceLimit } from '../../src/program/assembler'
import { PROGRAM_SIZE } from '../../src/program/hardware'
import { MAX_NAME_LENGTH } from '../../src/world'

export const name = z.string().trim().min(1).max(MAX_NAME_LENGTH)
export const credentials = z.object({
  username: z.string().trim().toLowerCase().regex(/^[a-z0-9_]{3,24}$/),
  password: z.string().min(8).max(128)
})
export const worldName = z.object({ name })

const ref = z.string().min(1).max(128)
const symbol = z.string().regex(/^[A-Za-z_][A-Za-z_0-9-]{0,47}$/)
const coord = z.number().min(-100_000).max(100_000)
const cell = z.tuple([coord.int(), coord.int().nonnegative(), coord.int()])
const point = z.tuple([coord, coord.nonnegative(), coord])
const rotation = z.int().min(0).max(3)
const base = { id: symbol, pos: cell, rotation: rotation.optional() }
export const width = z.int().min(1).max(64)
export const panel = {
  width: width.optional(), format: z.enum(['DEC', 'HEX', 'BIN', 'LED']).optional(), signed: z.boolean().optional()
}
export const split = { parts: z.array(width).min(2).max(64), merge: z.boolean().optional() }
export const word = z.union([z.int(), z.string().max(66)])
const component = z.union([
  z.strictObject({ ...base, ...panel, kind: z.enum(['lever', 'lamp']), name: name.optional() }),
  z.strictObject({ ...base, ...split, kind: z.literal('splitter') }),
  z.strictObject({ ...base, kind: z.literal('nand') }),
  z.strictObject({ ...base, chip: name })
])
const tap = z.strictObject({ wire: ref, segment: z.int().nonnegative(), pos: point })
const connection = z.union([
  z.tuple([ref, ref]),
  z.strictObject({
    id: symbol.optional(), from: z.union([ref, tap]), to: z.union([ref, z.array(ref).min(1).max(512)]),
    bends: z.array(point).max(128).optional()
  })
])
const version = z.int().nonnegative().optional()
export const compile = z.strictObject({ language: z.enum(['assembly', 'red']), source: z.string().max(sourceLimit) })
export const program = compile.extend({ name, input: z.string().max(524288), text: z.boolean() })
export const removeProgram = z.strictObject({ version: version.unwrap() })
export const updateProgram = program.extend(removeProgram.shape)
export const runProgram = compile.extend({
  input: z.array(z.int().min(-2147483648).max(0xffffffff)).max(65536).optional(),
  breakpoints: z.array(z.int().min(0).max(PROGRAM_SIZE - 1)).max(PROGRAM_SIZE).optional(),
  ramStart: z.int().min(0).max(4095).optional(),
  maxTicks: z.int().positive().max(10_000_000).default(1_000_000)
})
const write = { version, dryRun: z.boolean().default(false) }
export const blueprint = z.strictObject({
  ...write, mode: z.enum(['append', 'replace']),
  components: z.array(component).max(2048).default([]),
  connections: z.array(connection).max(4096).default([]),
  remove: z.array(ref).max(4096).default([]),
  update: z.array(z.strictObject({
    id: ref, name: name.optional(), pos: cell.optional(), rotation: rotation.optional()
  })).max(2048).default([])
})
export type Blueprint = z.infer<typeof blueprint>
export const validate = z.union([blueprint, z.strictObject({ version })])

const order = z.array(z.union([ref, z.strictObject({ id: ref, name })])).max(2048).optional()
export const createChip = z.strictObject({
  ...write, name, region: z.tuple([cell, cell]).optional(), inputs: order, outputs: order
})
export type CreateChip = z.infer<typeof createChip>

const bits = z.record(ref, word)
const ticks = z.int().min(0).max(100_000)
const step = z.strictObject({
  set: bits.optional(), ticks: ticks.optional(), settle: z.boolean().optional(), pulse: ref.optional(),
  read: z.array(ref).max(512).optional(), snapshot: z.boolean().optional(), expect: bits.optional()
}).refine(value => Object.keys(value).length > 0, 'Step vuoto.')
const steps = z.array(step).min(1).max(4096)
const limits = { maxTicks: ticks.positive().default(100_000), settleTicks: ticks.positive().default(1024) }
export const benchmark = z.strictObject({ version, mode: z.enum(['debug','normale','veloce','turbo']), set: bits.optional() })
export const simulate = z.strictObject({ ...limits, version, persist: z.boolean().default(false), steps })
export const tests = z.strictObject({
  ...limits, version, cases: z.array(z.strictObject({
    name: name.optional(), inputs: bits.optional(), steps: steps.optional(), expect: bits.optional()
  })).min(1).max(4096)
})
export type Run = z.infer<typeof simulate>
export type Tests = z.infer<typeof tests>

export type Issue = { code: string; message: string; refs: string[]; hint: string; path?: string }
export class Failure extends Error {
  constructor(readonly issue: Issue, readonly status = 422) { super(issue.message) }
}
export function fail(code: string, message: string, refs: string[], hint: string, status = 422): never {
  throw new Failure({ code, message, refs, hint }, status)
}

export function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body)
  if (result.success) return result.data
  const { path, message } = result.error.issues[0]
  throw new Failure({ code: 'payload', path: path.join('.'), message, refs: [], hint: 'Verifica il formato in /api/openapi.json.' }, 400)
}
