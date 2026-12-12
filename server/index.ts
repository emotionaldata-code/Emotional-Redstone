import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { Server } from '@colyseus/core'
import { WebSocketTransport } from '@colyseus/ws-transport'
import { and, asc, eq } from 'drizzle-orm'
import express, { type CookieOptions } from 'express'
import { rateLimit } from 'express-rate-limit'
import type { Home } from '../src/protocol'
import { MAX_NAME_LENGTH } from '../src/world'
import { account, cookieName, endSession, hashPassword, lifetime, sameOrigin, startSession, verifyPassword } from './auth'
import { credentials, worldName } from './builder/contracts'
import { builder } from './builder/http'
import { closeLibrary, libraryJob } from './library'
import { WorldRoom } from './room'
import { users, worlds } from './schema'
import { db, deleteWorld, publicLibrary, setPublished, sqlite } from './store'

const cookie: CookieOptions = { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production' }
const authLimit = rateLimit({
  windowMs: 60_000, limit: 12, message: { message: 'Troppi tentativi. Riprova tra un minuto.' }
})
const api = express.Router()
const smallBody = express.json({ limit: '4kb' })
api.use((req, res, next) => {
  res.set('Cache-Control', 'no-store')
  if (!sameOrigin(req.get('origin'), req.get('host'))) {
    res.status(403).json({ message: 'Origine non autorizzata.' })
    return
  }
  next()
})

api.post(['/login', '/register'], authLimit, smallBody, async (req, res) => {
  const input = credentials.safeParse(req.body)
  if (!input.success) {
    res.status(400).json({ message: 'Username di 3–24 caratteri (lettere, numeri o _) e password di 8–128 caratteri.' })
    return
  }
  const { username, password } = input.data
  let user = db.select().from(users).where(eq(users.username, username)).get()
  if (req.path === '/register') {
    user = user ? undefined : db.insert(users).values({ username, password: await hashPassword(password) })
      .onConflictDoNothing().returning().get()
    if (!user) {
      res.status(409).json({ message: 'Username già in uso.' })
      return
    }
  } else if (!await verifyPassword(password, user?.password) || !user) {
    res.status(401).json({ message: 'Username o password errati.' })
    return
  }
  endSession(req.headers.cookie)
  res.cookie(cookieName, startSession(user.id), { ...cookie, maxAge: lifetime }).sendStatus(204)
})
api.post('/logout', (req, res) => {
  endSession(req.headers.cookie)
  res.clearCookie(cookieName, cookie).sendStatus(204)
})
api.get('/home', (req, res) => {
  const user = account(req.headers.cookie)
  if (!user) { res.json(null); return }
  const { id, username } = user
  res.json({
    username, worlds: db.select({ id: worlds.id, name: worlds.name }).from(worlds)
      .where(eq(worlds.owner, id)).orderBy(asc(worlds.name)).all(),
    chips: publicLibrary(id)
  } satisfies Home)
})
api.use((req, res, next) => {
  const user = account(req.headers.cookie)
  if (!user) {
    res.status(401).json({ message: 'Accedi per continuare.' })
    return
  }
  res.locals.user = user
  next()
})

api.use(builder)
api.post('/worlds', smallBody, (req, res) => {
  const { id: owner } = res.locals.user as NonNullable<ReturnType<typeof account>>
  const input = worldName.safeParse(req.body)
  if (!input.success) {
    res.status(400).json({ message: `Usa un nome da 1 a ${MAX_NAME_LENGTH} caratteri.` })
    return
  }
  const world = { id: randomUUID(), name: input.data.name }
  db.insert(worlds).values({ ...world, owner }).run()
  res.status(201).json(world)
})
api.delete('/worlds/:id', (req, res) => {
  const owner = res.locals.user.id
  const id = req.params.id
  const ownWorld = and(eq(worlds.id, id), eq(worlds.owner, owner))
  if (WorldRoom.isOpen(id) && db.select({ id: worlds.id }).from(worlds).where(ownWorld).get()) {
    res.status(409).json({ message: 'Chiudi il mondo prima di eliminarlo.' })
    return
  }
  if (!deleteWorld(owner, id)) {
    res.status(404).json({ message: 'Mondo non trovato.' })
    return
  }
  res.sendStatus(204)
})
api.get('/chips/:id/visit', async (req, res) => {
  const id = Number(req.params.id)
  const preview = Number.isSafeInteger(id) && await libraryJob({ type: 'visit', id })
  if (!preview) { res.status(404).json({ message: 'Visita non disponibile.' }); return }
  res.type('json').end(preview)
})
api.delete('/chips/:id/publication', (req, res) => {
  if (!setPublished(res.locals.user.id, Number(req.params.id), false)) {
    res.status(404).json({ message: 'Circuito non trovato.' })
    return
  }
  res.sendStatus(204)
})
api.post('/chips/:id/import', async (req, res) => {
  const { id: owner } = res.locals.user as NonNullable<ReturnType<typeof account>>
  const id = Number(req.params.id)
  if (!Number.isSafeInteger(id) || !await libraryJob({ type: 'import', owner, id })) {
    res.status(404).json({ message: 'Chip pubblico non trovato.' })
    return
  }
  res.sendStatus(204)
})

const errors: express.ErrorRequestHandler = (error, _req, res, _next) => {
  const status = error.status === 413 ? 413 : error.status === 400 ? 400 : 500
  if (status === 500) console.error(error)
  res.status(status).json({ message: status === 413 ? 'Payload troppo grande.' : status === 400 ? 'JSON non valido.' : 'Errore interno.' })
}
api.use(errors)

const server = new Server({
  transport: new WebSocketTransport({
    maxPayload: 1024 * 1024, // 65,536 input words plus program and breakpoints.
    beforeUpgrade: (request, { headers }) => {
      const user = account(headers.get('cookie'))
      if (!user || !sameOrigin(headers.get('origin'), headers.get('host'))) return new Response(null, { status: 401 })
      const roomId = new URL(request.url).pathname.split('/').at(-1)
      if (!roomId || !WorldRoom.allowsConnection(roomId, user.id)) return new Response(null, { status: 404 })
    }
  }),
  express: app => {
    if (process.env.TRUST_PROXY) app.set('trust proxy', process.env.TRUST_PROXY)
    app.disable('x-powered-by')
    app.use('/api', api)
    app.use(express.static(fileURLToPath(new URL('../dist', import.meta.url))))
  }
})
server.define('world', WorldRoom)
server.onShutdown(async () => {
  await closeLibrary()
  sqlite.close()
})
const port = Number(process.env.PORT ?? 2567)
await server.listen(port, process.env.HOST ?? '127.0.0.1')
const address = server.transport.server?.address()
console.log(`Emotional Redstone · http://${process.env.HOST ?? '127.0.0.1'}:${address && typeof address === 'object' ? address.port : port}`)
