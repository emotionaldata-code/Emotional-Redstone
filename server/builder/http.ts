import express, { type RequestHandler } from 'express'
import { rateLimit } from 'express-rate-limit'
import { z } from 'zod'
import { libraryJob } from '../library'
import { WorldRoom } from '../room'
import { findWorld } from '../store'
import { benchmark, blueprint, compile, createChip, credentials, program, removeProgram, runProgram,
  simulate, tests, updateProgram, validate, worldName } from './contracts'
import type { Job } from './service'

const endpoints: [Job['operation'], string, z.ZodType?][] = [
  ['programs', '/programs'], ['createProgram', '/programs', program], ['updateProgram', '/programs/:id', updateProgram],
  ['deleteProgram', '/programs/:id/delete', removeProgram], ['compile', '/compile', compile],
  ['runWorld', '/worlds/:id/run', runProgram], ['runChip', '/chips/:id/run', runProgram],
  ['worlds', '/worlds'], ['world', '/worlds/:id'], ['chips', '/chips'], ['chip', '/chips/:id'],
  ['blueprint', '/worlds/:id/blueprint', blueprint], ['validate', '/worlds/:id/validate', validate],
  ['benchmark', '/worlds/:id/benchmark', benchmark],
  ['simulate', '/worlds/:id/simulate', simulate], ['testWorld', '/worlds/:id/test', tests],
  ['testChip', '/chips/:id/test', tests], ['createChip', '/worlds/:id/chips', createChip]
]

function operation(operationId: string, schema?: z.ZodType) {
  return {
    operationId, security: schema === credentials ? [] : undefined,
    requestBody: schema && { required: true, content: {
      'application/json': { schema: z.toJSONSchema(schema, { io: 'input' }) }
    } },
    responses: { '2XX': { description: 'OK' }, default: { description: 'Errore' } }
  }
}
const paths: Record<string, Record<string, unknown>> = {
  '/login': { post: operation('login', credentials) },
  '/register': { post: operation('register', credentials) },
  '/worlds': { post: operation('createWorld', worldName) }
}
for (const [id, route, schema] of endpoints) {
  const path = paths[route.replace(':id', '{id}')] ??= {}
  if (route.includes(':id')) path.parameters = [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }]
  path[schema ? 'post' : 'get'] = operation(id, schema)
}

export const builder = express.Router()
builder.get('/openapi.json', (_req, res) => res.json({
  openapi: '3.1.0', info: { title: 'Emotional Redstone', version: '1.0' }, servers: [{ url: '/api' }],
  components: { securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: 'redstone_session' } } },
  security: [{ session: [] }], paths
}))

const limit = rateLimit({ windowMs: 60_000, limit: 180, message: { message: 'Troppe richieste.' } })
for (const [operation, path, schema] of endpoints) {
  const handler: RequestHandler = async (req, res) => {
    const owner: number = res.locals.user.id
    const id = String(req.params.id ?? '')
    const job = () => libraryJob({ type: 'builder', operation, id, owner, body: req.body })
    const writing = ((operation === 'blueprint' || operation === 'createChip') && req.body?.dryRun !== true) ||
      (operation === 'simulate' && req.body?.persist === true)
    if (writing && findWorld(id)?.owner !== owner) {
      res.status(404).json({ message: 'Mondo non trovato.' })
      return
    }
    const result = await (writing ? WorldRoom.write(id, job) : job())
    if (!result) {
      res.status(409).json({ message: 'Mondo occupato. Chiudi la stanza o attendi la fine della scrittura.' })
      return
    }
    if (operation === 'createChip' && result.status === 201) WorldRoom.syncInventory(owner)
    res.status(result.status).type('json').end(result.json)
  }
  if (schema) builder.post(path, limit, express.json({ limit: '1mb' }), handler)
  else builder.get(path, limit, handler)
}
