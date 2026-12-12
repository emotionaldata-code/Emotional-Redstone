import { randomUUID } from 'node:crypto'
import { and, asc, count, eq, getTableColumns } from 'drizzle-orm'
import { DriverConflict } from '../../src/compiler'
import { Lab } from '../../src/lab'
import { CompileError } from '../../src/program/assembler'
import { translate } from '../../src/program/translate'
import { Runtime } from '../../src/program/runtime'
import { rates } from '../../src/session'
import { OccupiedCell } from '../../src/world'
import { chips, programs, worlds } from '../schema'
import { db, loadLibrary, readWorld, saveChip, saveWorld } from '../store'
import { build, route } from './blueprint'
import { type Blueprint, benchmark, blueprint, compile, createChip, fail, Failure, parse, program,
  removeProgram, runProgram, simulate, tests, updateProgram, validate } from './contracts'
import { capture, describe, inspect, warnings } from './inspect'
import { run } from './run'

export type Job = {
  type: 'builder'; owner: number; id: string; body: unknown
  operation: 'worlds' | 'world' | 'chips' | 'chip' | 'blueprint' | 'validate' | 'benchmark' | 'simulate' | 'testWorld' | 'testChip' | 'createChip'
    | 'programs' | 'createProgram' | 'updateProgram' | 'deleteProgram' | 'compile' | 'runWorld' | 'runChip'
}
export type Reply = { status: number; json: string }
const reply = (data: unknown, status = 200): Reply => ({ status, json: JSON.stringify(data) })
const missing = () => fail('missing', 'Risorsa non trovata.', [], 'Verifica l’ID nel tuo account.', 404)
const conflict = () => fail('version', 'Versione superata.', [], 'Rileggi la risorsa e verifica le modifiche.', 409)
const { owner: author, ...fields } = getTableColumns(programs)

function execute({ operation, owner, id, body }: Job): Reply {
  if (operation === 'programs')
    return reply(db.select(fields).from(programs).where(eq(author, owner)).orderBy(asc(programs.name)).all())
  if (operation === 'createProgram')
    return reply(db.insert(programs).values({ ...parse(program, body), id: randomUUID(), owner }).returning(fields).get(), 201)
  if (operation === 'updateProgram' || operation === 'deleteProgram') {
    const own = and(eq(author, owner), eq(programs.id, id))
    const match = (version: number) => and(own, eq(programs.version, version))
    if (operation === 'deleteProgram') {
      if (db.delete(programs).where(match(parse(removeProgram, body).version)).run().changes) return reply({ deleted: true })
    } else {
      const input = parse(updateProgram, body)
      const saved = db.update(programs).set({ ...input, version: input.version + 1 })
        .where(match(input.version)).returning(fields).get()
      if (saved) return reply(saved)
    }
    return db.select({ id: programs.id }).from(programs).where(own).get() ? conflict() : missing()
  }
  if (operation === 'compile') return reply(translate(parse(compile, body)))
  if (operation === 'runWorld' || operation === 'runChip') {
    const { input, breakpoints, maxTicks, ramStart, ...code } = parse(runProgram, body)
    const { words } = translate(code)
    let ref = { owner, id }
    if (operation === 'runChip') {
      if (!Number.isSafeInteger(Number(id))) return missing()
      const chip = db.select({ owner: chips.owner, id: chips.worldId }).from(chips)
        .where(and(eq(chips.id, Number(id)), eq(chips.published, true))).get()
      if (!chip?.id) return missing()
      ref = { owner: chip.owner, id: chip.id }
    }
    const world = readWorld(ref)
    if (!world) return missing()
    const { lab } = world.session
    const runtime = new Runtime(lab, words, input, breakpoints)
    const start = lab.sim.tick
    runtime.resume()
    runtime.advance(maxTicks, 2000)
    const ticks = lab.sim.tick - start
    const result = { ...runtime.state(ramStart), ticks }
    return reply(runtime.running ? { ...result, status: 'limit', reason: ticks === maxTicks ? 'maxTicks' : 'time' } : result)
  }
  if (operation === 'worlds') return reply(db.select({ id: worlds.id, name: worlds.name, version: worlds.version })
    .from(worlds).where(eq(worlds.owner, owner)).orderBy(asc(worlds.name)).all())

  if (operation === 'chips' || operation === 'chip' || operation === 'testChip') {
    const library = loadLibrary(owner)
    if (operation === 'chips') return reply(library.list().map(c => describe(library, library.chips.get(c.id)!)))
    const chip = library.chips.get(id)
    if (!chip || library.hidden.has(id)) return missing()
    const lab = new Lab(library, { layout: chip.layout, serial: 0 })
    if (operation === 'chip') return reply({ ...describe(library, chip), ...inspect(lab) })
    return reply(run(lab, parse(tests, body), chip))
  }

  const world = readWorld({ owner, id })
  if (!world) return missing()
  const { version, session, name } = world
  const { lab } = session
  if (operation === 'world') return reply({
    id, name, version, ...session.status(), stable: lab.sim.stable, ...inspect(lab)
  })
  function check(expected?: number, writing = false) {
    if (writing && expected === undefined) fail('required', 'Versione richiesta.', [], 'Invia version dal GET del mondo.', 428)
    if (expected !== undefined && expected !== version) conflict()
  }
  function save() {
    if (!saveWorld(owner, id, session.checkpoint(), version)) conflict()
    return version + 1
  }
  if (operation === 'testWorld') {
    const input = parse(tests, body)
    check(input.version)
    return reply({ version, ...run(lab, input) })
  }
  if (operation === 'benchmark') {
    const { mode, set, version: expected } = parse(benchmark, body)
    check(expected)
    if (set) run(lab, parse(simulate, { steps: [{ set }] }))
    session.command({ request: 1, action: { type: 'rate', rate: rates[mode] } })
    session.command({ request: 2, action: { type: 'continue' } })
    const before = lab.sim.tick
    const start = performance.now()
    for (let frame = 0; frame < 20; frame++) session.frame(25)
    return reply({ version, mode, rate: rates[mode], effective: session.status().effective,
      ticks: lab.sim.tick - before, elapsedMs: performance.now() - start, stable: lab.sim.stable })
  }
  if (operation === 'simulate') {
    const input = parse(simulate, body)
    check(input.version, input.persist)
    const result = run(lab, input)
    const persisted = input.persist && result.passed === true
    return reply({ ...result, persisted, version: persisted ? save() : version })
  }
  if (operation === 'createChip') {
    const input = parse(createChip, body)
    check(input.version, !input.dryRun)
    const selection = capture(lab, input)
    route(selection.layout, lab.library, selection.sim.graph)
    const issues = warnings(selection.layout, lab.library, selection.sim.graph)
    const chip = lab.library.create(input.name, selection.layout)
    if (!input.dryRun) db.transaction(() => {
      // Concurrent rooms can append to the library while validation runs.
      const size = db.select({ n: count() }).from(chips).where(eq(chips.owner, owner)).get()!.n
      if (size + 1 !== lab.library.chips.size) conflict()
      const current = db.select({ version: worlds.version }).from(worlds)
        .where(and(eq(worlds.owner, owner), eq(worlds.id, id))).get()
      if (current?.version !== version) conflict()
      saveChip(owner, chip, { worldId: id })
    }, { behavior: 'immediate' })
    return reply({ version, dryRun: input.dryRun, warnings: issues, ...describe(lab.library, chip) }, input.dryRun ? 200 : 201)
  }
  const input = operation === 'validate' ? parse(validate, body ?? {}) : parse(blueprint, body)
  const isBlueprint = (value: typeof input): value is Blueprint => 'mode' in value
  if (!isBlueprint(input)) {
    check(input.version)
    route(lab.layout, lab.library, lab.sim.graph)
    return reply({ valid: true, version, warnings: warnings(lab.layout, lab.library, lab.sim.graph) })
  }
  const persist = operation === 'blueprint' && !input.dryRun
  check(input.version, persist)
  const result = build(lab, input)
  return reply({ valid: true, ...result, dryRun: !persist, version: persist ? save() : version })
}

export function handle(job: Job): Reply {
  try {
    return execute(job)
  } catch (error) {
    if (error instanceof Failure) return reply({ valid: false, errors: [error.issue] }, error.status)
    if (error instanceof CompileError) return reply({ valid: false, errors: [{
      code: 'compile', line: error.line, message: error.message, refs: [], hint: 'Correggi il sorgente alla riga indicata.'
    }] }, 422)
    if (error instanceof OccupiedCell) return reply({ valid: false, errors: [{
      code: 'occupied', message: error.message, refs: [error.first, error.second, error.address], hint: 'Separa le impronte.'
    }] }, 422)
    if (error instanceof DriverConflict) return reply({ valid: false, errors: [{
      code: 'drivers', message: error.message, refs: [error.first, error.second], hint: 'Usa una sola uscita pilota per rete.'
    }] }, 422)
    if (error instanceof Error && !('code' in error) && error.constructor === Error)
      return reply({ valid: false, errors: [{
        code: 'circuit', message: error.message, refs: [job.id], hint: 'Controlla la selezione e il nome del chip.'
      }] }, 422)
    console.error('Errore API circuiti', error)
    return reply({ message: 'Errore interno.' }, 500)
  }
}
