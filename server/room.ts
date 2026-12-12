import { Worker } from 'node:worker_threads'
import { matchMaker, Room, ServerError, type AuthContext, type Client } from '@colyseus/core'
import { z } from 'zod'
import type { WorldUpdate } from '../src/protocol'
import { PROGRAM_SIZE } from '../src/program/hardware'
import { MAX_RATE } from '../src/session'
import { MAX_NAME_LENGTH } from '../src/world'
import { panel, runProgram, split, word } from './builder/contracts'
import { account, sameOrigin } from './auth'
import { findWorld, type WorldRef } from './store'
import type { WorldInput, WorldOutput } from './world.worker'

const id = z.string().max(48)
const coord = z.number().min(-100_000).max(100_000)
const vec = z.tuple([coord, coord, coord])
const name = z.string().trim().min(1).max(MAX_NAME_LENGTH)
const attachment = z.discriminatedUnion('type', [
  z.object({ type: z.literal('pin'), block: id, pin: id }),
  z.object({ type: z.literal('junction'), id }),
  z.object({ type: z.literal('tap'), wire: id, segment: z.int().nonnegative(), pos: vec })
])
const { input, breakpoints, ramStart } = runProgram.shape
const action = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('load'), words: input.unwrap().min(1).max(PROGRAM_SIZE),
    input: input.unwrap(), breakpoints: breakpoints.unwrap(), run: z.boolean()
  }),
  z.object({
    type: z.literal('debug'), op: z.enum(['pause', 'continue', 'tick', 'cycle', 'instruction', 'stop', 'ram']),
    breakpoints, ramStart
  }),
  z.object({ type: z.literal('inspect'), id: id.optional() }),
  z.object({ type: z.literal('set'), id, value: word }),
  z.object({ type: z.literal('place'), placement: z.object({
    ...panel, ...split, parts: split.parts.optional(),
    kind: z.union([z.literal(['lever', 'lamp', 'nand', 'splitter']), z.templateLiteral(['chip-', z.number()])]),
    pos: vec, rotation: z.int().optional()
  }) }),
  z.object({ type: z.literal(['remove', 'rotate', 'toggle']), id }),
  z.object({ type: z.literal('rename-port'), id, name: z.string().max(MAX_NAME_LENGTH) }),
  z.object({ type: z.literal('connect'), from: attachment, to: attachment, bends: z.array(vec).max(256) }),
  z.object({ type: z.literal(['pause', 'continue', 'step']) }),
  z.object({ type: z.literal('delete-chip'), key: z.templateLiteral(['chip-', z.number()]) }),
  z.object({ type: z.literal('create-chip'), name, region: z.tuple([vec, vec]) }),
  z.object({ type: z.literal('rate'), rate: z.int().min(1).max(MAX_RATE) }),
  z.object({ type: z.literal(['publish-chip', 'unpublish-chip']), name })
])
const command = z.object({ request: z.int().positive(), action })
const options = z.object({ worldId: z.uuid() })
type Join = z.infer<typeof options>
type Player = { owner: number; worldId: string }
type WorldClient = Client<{ auth: Player; messages: { update: WorldUpdate } }>

const writing = new Set<string>()
const occupied = new Map<string, WorldRoom>()

export class WorldRoom extends Room<{ client: WorldClient }> {
  maxClients = 1
  maxMessagesPerSecond = 80
  seatReservationTimeout = 8
  private world?: WorldRef
  private worker?: Worker
  private stopped?: Promise<void>

  static async onAuth(_token: string, payload: unknown, { headers }: AuthContext): Promise<Player> {
    const player = sameOrigin(headers.get('origin'), headers.get('host')) && account(headers.get('cookie'))
    const join = options.safeParse(payload)
    if (!player) throw new ServerError(401, 'Accedi per aprire un mondo.')
    if (!join.success || findWorld(join.data.worldId)?.owner !== player.id) throw new ServerError(404, 'Mondo non trovato.')
    return { owner: player.id, worldId: join.data.worldId }
  }

  static isOpen(worldId: string) { return occupied.has(worldId) || writing.has(worldId) }

  // Register before the first await, on the same thread as onCreate and DELETE.
  static async write<T>(id: string, run: () => Promise<T>) {
    if (this.isOpen(id)) return
    writing.add(id)
    try { return await run() } finally { writing.delete(id) }
  }

  static syncInventory(owner: number, except?: WorldRoom) {
    for (const room of occupied.values()) {
      if (room !== except && room.world?.owner === owner) room.sendToWorker('sync')
    }
  }

  static allowsConnection(roomId: string, owner: number) {
    const room = matchMaker.getLocalRoomById(roomId)
    return room instanceof WorldRoom && room.world?.owner === owner
  }

  async onCreate({ worldId }: Join) {
    // Colyseus runs static onAuth before creating the room. Options never supply an owner.
    if (WorldRoom.isOpen(worldId)) throw new ServerError(409, 'Questo mondo è già aperto.')
    const world = findWorld(worldId)
    if (!world) throw new ServerError(404, 'Mondo non trovato.')
    occupied.set(worldId, this)
    this.world = world
    try {
      await this.setMatchmaking({ private: true, unlisted: true })
      this.onMessage('sync', () => this.sendToWorker('sync'))
      this.onMessage('command', command, (_client, data) => this.sendToWorker(data))
    } catch (error) {
      occupied.delete(worldId)
      throw error
    }
  }

  private sendToWorker(message: WorldInput) {
    this.worker?.postMessage(message)
  }

  onJoin(client: WorldClient, _options: Join, auth: Player) {
    const world = this.world
    if (!world || world.id !== auth.worldId || world.owner !== auth.owner)
      throw new ServerError(404, 'Mondo non trovato.')
    const worker = new Worker(new URL('./world.worker.ts', import.meta.url), {
      workerData: world, execArgv: ['--import', 'tsx']
    })
    this.worker = worker
    worker.on('message', (message: WorldOutput) => {
      if (message === 'inventory') {
        WorldRoom.syncInventory(world.owner, this)
      } else if (this.worker === worker) client.send('update', message)
    })
    worker.on('error', error => console.error('Errore simulazione', world.id, error))
    this.stopped = new Promise(resolve => {
      worker.once('exit', () => {
        resolve()
        if (this.worker === worker) {
          this.worker = undefined
          client.leave()
        }
      })
    })
  }

  onLeave() {
    this.sendToWorker('close')
    this.worker = undefined
    return this.stopped
  }

  async onDispose() {
    await this.onLeave()
    if (this.world && occupied.get(this.world.id) === this) occupied.delete(this.world.id)
  }
}
