import { randomUUID } from 'node:crypto'
import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { assemblyExample } from '../src/program/assembler'
import { redExample } from '../src/program/red'
import { CLOCK_PERIOD } from '../src/program/hardware'

const dir = mkdtempSync(join(tmpdir(), 'redstone-'))
let server: ChildProcess
let url: string
let cookie: string

async function request(path: string, data?: unknown, session = cookie) {
  return fetch(url + path, {
    method: data ? 'POST' : 'GET', body: JSON.stringify(data),
    headers: { cookie: session, 'Content-Type': 'application/json' }
  })
}

async function api(path: string, data?: unknown, status = 200, session = cookie) {
  const res = await request(path, data, session)
  const json = await res.json()
  expect(res.status, path + ' ' + JSON.stringify(json)).toBe(status)
  return json
}

async function register(username: string) {
  const res = await request('/register', { username, password: randomUUID() }, '')
  expect(res.status).toBe(204)
  return res.headers.get('set-cookie')!.split(';')[0]
}

beforeAll(async () => {
  server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    env: { ...process.env, HOST: '127.0.0.1', PORT: '0', DATABASE_PATH: join(dir, 'test.sqlite') },
    stdio: ['ignore', 'pipe', 'inherit']
  })
  url = await new Promise<string>((resolve, reject) => {
    server.once('exit', () => reject(Error('Avvio fallito')))
    server.stdout!.on('data', chunk => {
      const match = String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/)
      if (match) resolve(match[0] + '/api')
    })
  })
  cookie = await register('builder')
}, 15000)

afterAll(async () => {
  if (server.exitCode === null) {
    const stopped = once(server, 'exit')
    server.kill()
    await stopped
  }
  rmSync(dir, { recursive: true, force: true })
})

async function world(name: string) {
  return '/worlds/' + (await api('/worlds', { name }, 201)).id
}

const gate = (id: string, x: number, z: number, chip?: string) =>
  ({ id, pos: [x, 0, z], ...chip ? { chip } : { kind: 'nand' } })
const lever = (name: string, z: number) => ({ id: name, name, kind: 'lever', pos: [0, 0, z] })
const lamp = (name: string, x: number, z: number) => ({ id: name, name, kind: 'lamp', pos: [x, 0, z] })
const and = {
  mode: 'append', version: 0,
  components: [lever('A', 1), lever('B', -1), gate('n', 3, 0), gate('inv', 6, 0), lamp('Y', 9, 0)],
  connections: [['A.Y', 'n.A'], ['B.Y', 'n.B'], { from: 'n.Y', to: ['inv.A', 'inv.B'] }, ['inv.Y', 'Y.A']]
}
const cases = [0, 1, 2, 3].map(n => ({ inputs: { A: n >> 1, B: n & 1 }, expect: { Y: +(n === 3) } }))

it('costruisce AND, latch e PC a 4 bit usando solo HTTP', async () => {
  const source = await world('AND')
  expect(await api(source + '/validate', and)).toMatchObject({ valid: true, warnings: [] })
  expect(await api(source + '/blueprint', { ...and, dryRun: true })).toMatchObject({ version: 0 })
  const { ids } = await api(source + '/blueprint', and)
  expect(await api(source + '/test', { cases })).toMatchObject({ executed: 4, passed: 4, failed: 0 })
  const saved = await api(source)
  expect(await api(source + '/benchmark', { mode: 'normale', set: { A: 1 } })).toMatchObject({
    rate: 50000, effective: 50000, ticks: 25000, stable: true
  })
  await api(source + '/benchmark', { mode: 'invalid' }, 400)
  expect(saved.junctions).toHaveLength(1)
  const steps = [{ set: { A: 1, [ids.B]: 1 }, settle: true, read: [ids.n + '.Y', 'net:0'], snapshot: true, expect: { Y: 1 } }]
  expect(await api(source + '/simulate', { steps })).toMatchObject({
    passed: true, persisted: false, snapshots: [{ values: { [ids.n + '.Y']: 0, [ids.Y]: 1 } }]
  })
  expect(await api(source)).toEqual(saved)
  const meta = await api(source + '/chips', { version: 1, name: 'AND', inputs: ['B', 'A'] }, 201)
  expect(meta).toMatchObject({ nands: 2, dimensions: [1, 1, 1], pins: [{ name: 'B' }, { name: 'A' }, { name: 'Y' }] })
  expect(await api('/chips/' + meta.id + '/test', { cases })).toMatchObject({ passed: 4 })
  expect((await api('/chips/' + meta.id)).components).toHaveLength(5)

  async function save(name: string, components: unknown[], connections: string[][]) {
    const path = await world(name)
    await api(path + '/blueprint', { mode: 'replace', version: 0, components, connections })
    expect(await api(path + '/validate', {})).toMatchObject({ valid: true })
    return api(path + '/chips', { name, version: 1 }, 201)
  }
  const latch = await save('Latch', [
    lever('D', 0), lever('E', 3), gate('inv', 3, 0), gate('s', 6, -1), gate('r', 6, 2),
    gate('q', 9, -1), gate('nq', 9, 2), lamp('Q', 12, -1)
  ], [
    ['D.Y', 'inv.A'], ['D.Y', 'inv.B'], ['D.Y', 's.B'], ['inv.Y', 'r.B'],
    ['E.Y', 's.A'], ['E.Y', 'r.A'], ['s.Y', 'q.B'], ['r.Y', 'nq.A'],
    ['q.Y', 'nq.B'], ['nq.Y', 'q.A'], ['q.Y', 'Q.A']
  ])
  expect(latch.warnings).toContainEqual(expect.objectContaining({ code: 'feedback' }))
  expect(await api('/chips/' + latch.id + '/test', { cases: [{ steps: [
    { set: { D: 1 }, settle: true }, { pulse: 'E' }, { set: { D: 0 }, settle: true, expect: { Q: 1 } },
    { pulse: 'E', expect: { Q: 0 } }
  ] }] })).toMatchObject({ passed: 1 })

  await save('XOR', [lever('A', 2), lever('B', -2), gate('n', 3, 0), gate('a', 6, 2), gate('b', 6, -2),
    gate('y', 9, 0), lamp('Y', 12, 0)], [
    ['A.Y', 'n.A'], ['B.Y', 'n.B'], ['n.Y', 'a.B'], ['n.Y', 'b.A'], ['A.Y', 'a.A'], ['B.Y', 'b.B'],
    ['a.Y', 'y.A'], ['b.Y', 'y.B'], ['y.Y', 'Y.A']
  ])
  const bit = await save('Bit', [
    ...['Cin', 'D', 'Jump', 'Reset', 'Prepara', 'Avanza'].map((name, i) => lever(name, i * 2)),
    gate('sum', 3, -1, 'XOR'), gate('carry', 3, -4, meta.id), gate('nj', 3, 4), gate('nr', 3, 6),
    gate('a', 6, 0), gate('b', 6, 3), gate('mux', 9, 1), gate('enable', 12, 1, 'AND'),
    gate('master', 15, 1, 'Latch'), gate('slave', 18, 1, 'Latch'), lamp('Q', 21, 1), lamp('Cout', 21, -4)
  ], [
    ['slave.Q', 'sum.A'], ['slave.Q', 'carry.A'], ['Cin.Y', 'sum.B'], ['Cin.Y', 'carry.B'],
    ['carry.Y', 'Cout.A'], ['Jump.Y', 'nj.A'], ['Jump.Y', 'nj.B'], ['Reset.Y', 'nr.A'], ['Reset.Y', 'nr.B'],
    ['sum.Y', 'a.B'], ['nj.Y', 'a.A'], ['D.Y', 'b.B'], ['Jump.Y', 'b.A'], ['a.Y', 'mux.B'], ['b.Y', 'mux.A'],
    ['mux.Y', 'enable.B'], ['nr.Y', 'enable.A'], ['enable.Y', 'master.D'], ['Prepara.Y', 'master.E'],
    ['master.Q', 'slave.D'], ['Avanza.Y', 'slave.E'], ['slave.Q', 'Q.A']
  ])
  expect(bit.dependencies).toContain(meta.id)
  const pc = await world('PC4')
  const rows = [0, 1, 2, 3]
  const components = [lever('Cin', 0), lever('Jump', -2), lever('Reset', -4), lever('Prepara', -6), lever('Avanza', -8)]
  const connections: string[][] = []
  const slices = rows.map(i => {
    const id = 'bit' + i
    components.push(lever('D' + i, 8 * i + 1), lamp('Q' + i, 10, 8 * i))
    connections.push([i ? 'bit' + (i - 1) + '.Cout' : 'Cin.Y', id + '.Cin'], ['D' + i + '.Y', id + '.D'], [id + '.Q', 'Q' + i + '.A'])
    for (const control of ['Jump', 'Reset', 'Prepara', 'Avanza']) connections.push([control + '.Y', id + '.' + control])
    return gate(id, 6, 8 * i, 'Bit')
  })
  await api(pc + '/blueprint', { mode: 'append', version: 0, components: [...components, ...slices], connections })
  expect(await api(pc + '/validate', {})).toMatchObject({ valid: true })
  const bits = (key: string, n: number) => Object.fromEntries(rows.map(i => [key + i, (n >> i) & 1]))
  const cycle = (set: Record<string, number>, n: number) => [
    { set, settle: true }, { pulse: 'Prepara' }, { pulse: 'Avanza', expect: bits('Q', n) }
  ]
  const result = await api(pc + '/test', { cases: [{ steps: [
    ...cycle({ Reset: 1, Cin: 1 }, 0), ...cycle({ Reset: 0 }, 1), ...cycle({ Cin: 0 }, 1),
    ...cycle({ Jump: 1, ...bits('D', 10) }, 10), ...cycle({ Jump: 0, Cin: 1 }, 11),
    ...cycle({ Reset: 1 }, 0), ...Array.from({ length: 16 }, (_, i) => cycle({ Reset: 0 }, (i + 1) % 16)).flat()
  ] }] })
  expect(result.results[0]).toMatchObject({ passed: true, stable: true })
}, 20000)

it('rifiuta scritture parziali, obsolete e concorrenti e isola gli utenti', async () => {
  const path = await world('Isolato')
  const other = await register('visitatore')
  expect((await request(path, undefined, '')).status).toBe(401)
  expect((await request(path, undefined, other)).status).toBe(404)
  expect((await request(path + '/blueprint', and, other)).status).toBe(404)
  expect(await (await request('/worlds', undefined, other)).json()).toEqual([])
  expect(await (await request('/chips', undefined, other)).json()).toEqual([])
  const before = await api(path)
  const bad = { ...and, connections: [...and.connections, ['n.Y', 'Y.A']] }
  expect(await api(path + '/blueprint', bad, 422)).toMatchObject({ errors: [{ code: 'drivers' }] })
  expect(await api(path)).toEqual(before)
  await api(path + '/blueprint', { mode: 'append' }, 428)
  const writes = await Promise.all([request(path + '/blueprint', and), request(path + '/blueprint', and)])
  expect(writes.map(r => r.status).sort()).toEqual([200, 409])
  await api(path + '/blueprint', and, 409)
  const saved = await api(path)
  expect(saved).toMatchObject({ version: 1, tick: 0 })
  const failed = { inputs: { A: 1, B: 1 }, expect: { Y: 0 } }
  expect(await api(path + '/test', { cases: [failed, cases[0]] })).toMatchObject({
    passed: 1, failed: 1, results: [{ step: 1, expected: failed.expect, actual: { Y: 1 }, reason: 'assertion' }, { passed: true }]
  })
  const set = { set: failed.inputs, settle: true }
  expect(await api(path + '/simulate', { version: 1, persist: true, steps: [set, { expect: failed.expect }] }))
    .toMatchObject({ passed: false, persisted: false })
  expect(await api(path)).toEqual(saved)
  const sim = await api(path + '/simulate', { version: 1, persist: true, steps: [set] })
  expect(sim).toMatchObject({ persisted: true, version: 2, stable: true })
  expect(await api(path)).toMatchObject({ version: 2, tick: sim.tick, stable: true })
  expect((await api('/openapi.json')).paths['/worlds/{id}/simulate'].post.requestBody).toBeDefined()
})

it('gestisce ordine, nomi duplicati, regione, modifiche e cancellazioni selettive', async () => {
  const path = await world('Porte')
  const { ids } = await api(path + '/blueprint', { ...and, components: [...and.components, lever('fuori', 10)] })
  const chip = { version: 1, name: 'Doppio', region: [[0, 0, -1], [9, 0, 1]],
    inputs: [{ id: ids.B, name: 'D' }, { id: ids.A, name: 'D' }], outputs: [ids.Y] }
  const preview = await api(path + '/chips', { ...chip, dryRun: true })
  expect((await api('/chips')).some((c: { id: string }) => c.id === preview.id)).toBe(false)
  const { id } = await api(path + '/chips', chip, 201)
  const endpoint = '/chips/' + id
  expect((await api(endpoint)).pins).toMatchObject([{ id: 'I1', block: ids.B }, { id: 'I2', block: ids.A }, { id: 'O1' }])
  await api(endpoint + '/test', { cases: [{ inputs: { D: 1 }, expect: { Y: 1 } }] }, 422)
  expect(await api(endpoint + '/test', { cases: [{ inputs: { I1: 1, I2: 1 }, expect: { O1: 1 } }] })).toMatchObject({ passed: 1 })
  const edge = (await api(path)).connections[0].id
  const edit = { mode: 'append', version: 1, remove: [ids.fuori, edge], update: [{ id: ids.A, name: 'Nuovo', rotation: 1 }] }
  expect(await api(path + '/blueprint', edit)).toMatchObject({ version: 2 })
  const changed = await api(path)
  expect(changed.components).toHaveLength(5)
  expect(changed.components[0]).toMatchObject({ name: 'Nuovo', rotation: 1 })
  expect(changed.connections).not.toContainEqual(expect.objectContaining({ id: edge }))
})

it('esclude le scritture REST durante una prenotazione Colyseus', async () => {
  const path = await world('In uso')
  const res = await fetch(new URL('/matchmake/create/world', url), {
    method: 'POST', headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ worldId: path.split('/').at(-1) })
  })
  expect(await res.json()).toHaveProperty('sessionId')
  await api(path + '/blueprint', and, 409)
  await api(path + '/simulate', { version: 0, persist: true, steps: [{ ticks: 2 }] }, 409)
  expect(await api(path + '/validate', and)).toMatchObject({ valid: true })
})

it('applica limiti e validazione del payload prima di salvare', async () => {
  const path = await world('Limiti')
  await api(path + '/simulate', { maxTicks: 100001, steps: [{ ticks: 1 }] }, 400)
  await api(path + '/blueprint', { ...and, owner: 2 }, 400)
  await api(path + '/blueprint', { ...and, extra: 'x'.repeat(1 << 20) }, 413)
  expect(await api(path)).toMatchObject({ version: 0, components: [] })
  const { id } = await api('/worlds', { name: 'Privato' }, 201)
  await api('/worlds/' + id + '/blueprint', and)
  const chip = await api('/worlds/' + id + '/chips', { version: 1, name: 'Privato' }, 201)
  const other = await register('isolato')
  expect((await request('/chips/' + chip.id, undefined, other)).status).toBe(404)
  expect((await request('/chips/' + chip.id + '/test', { cases }, other)).status).toBe(404)
  expect((await api('/home')).chips).toEqual([])
})

it('salva anche bozze, verifica la versione e separa gli account', async () => {
  const other = await register('lettore')
  const draft = { name: 'Somma', language: 'assembly', source: '', input: '12 0 -5 9', text: false }
  const created = await api('/programs', draft, 201)
  expect(created).toEqual({ ...draft, id: expect.any(String), version: 0 })
  expect(await api('/programs')).toEqual([created])
  expect(await api('/programs', undefined, 200, other)).toEqual([])
  const path = '/programs/' + created.id
  const edit = { ...draft, source: assemblyExample, version: 0 }
  await api(path, draft, 400)
  await api(path, edit, 404, other)
  await api(path + '/delete', { version: 0 }, 404, other)
  const saved = await api(path, edit)
  expect(saved).toEqual({ ...edit, id: created.id, version: 1 })
  await api(path, edit, 409)
  await api(path + '/delete', { version: 0 }, 409)
  expect(await api('/programs')).toEqual([saved])
  expect(await api(path + '/delete', { version: 1 })).toEqual({ deleted: true })
  expect(await api('/programs')).toEqual([])
})

it('compila con mappe di riga e valida prima della simulazione', async () => {
  const path = await world('Senza CPU') + '/run'
  const code = { language: 'assembly', source: 'start:\nLDI R0,7\nOUT R0\nHALT' }
  const { paths } = await api('/openapi.json')
  for (const route of ['/programs', '/programs/{id}', '/compile', '/chips/{id}/run', '/worlds/{id}/run'])
    expect(paths[route].post.requestBody).toBeDefined()
  expect(await api('/compile', code)).toEqual({
    assembly: code.source, words: [0x0c000007, 0x4c000000, 0x04000000], lines: [2,3,4], sourceLines: [2,3,4]
  })
  expect(await api('/compile', { ...code, source: 'NOP\nOUT R8' }, 422))
    .toMatchObject({ errors: [{ code: 'compile', line: 2 }] })
  await api(path, code, 422)
  await api(path, { ...code, input: [2 ** 32] }, 400)
  await api(path, { ...code, breakpoints: [512] }, 400)
  await api(path, { ...code, maxTicks: 10_000_001 }, 400)
  await api('/chips/chip-1/run', code, 404)
})

it('esegue in isolamento sulle NAND del mondo e della pubblicazione', async () => {
  const credentials = { username: 'laboratorio', password: randomUUID() }
  const seed = spawn(process.execPath, ['--import', 'tsx', 'scripts/build-cpu.mjs'], {
    env: { ...process.env, DATABASE_PATH: join(dir, 'test.sqlite'),
      REDSTONE_USER: credentials.username, REDSTONE_PASSWORD: credentials.password },
    stdio: ['ignore', 'ignore', 'inherit']
  })
  expect((await once(seed, 'exit'))[0]).toBe(0)
  const login = await request('/login', credentials, '')
  const owner = login.headers.get('set-cookie')!.split(';')[0]
  const worlds = await api('/worlds', undefined, 200, owner)
  const cpu = ({ name }: { name: string }) => name === 'CPU 32 bit'
  const privateRun = '/worlds/' + worlds.find(cpu).id + '/run'
  const publicRun = '/chips/' + (await api('/home')).chips.find(cpu).id + '/run'
  const job = { language: 'assembly', source: assemblyExample, input: [12, 0, -5, 9] }
  const red = { language: 'red', source: redExample }
  const binary = await api('/compile', red)
  const pc = binary.sourceLines.indexOf(6)
  expect(binary.words[pc] >>> 26).toBe(8)
  expect((await api('/compile', { language: 'assembly', source: binary.assembly })).words).toEqual(binary.words)
  expect(await api(publicRun, { ...red, input: job.input })).toMatchObject({
    status: 'halted', consumed: 4, output: [16], flags: { eof: true }
  })
  await api(privateRun, job, 404)
  expect(await api(privateRun, job, 200, owner)).toMatchObject({
    status: 'halted', consumed: 4, pc: 6, output: [16], flags: { eof: true }
  })
  expect(await api(publicRun, { ...job, breakpoints: [1] })).toMatchObject({
    status: 'breakpoint', pc: 1, ticks: 2 * CLOCK_PERIOD, instructions: 1, consumed: 0, output: []
  })
  expect(await api(publicRun, { ...job, source: 'JMP 0', maxTicks: 1000 }))
    .toMatchObject({ status: 'limit', ticks: 1000, reason: 'maxTicks' })
  expect(await api('/worlds', undefined, 200, owner)).toEqual(worlds)
}, 30000)
