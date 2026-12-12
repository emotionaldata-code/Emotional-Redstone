import { parentPort, workerData } from 'node:worker_threads'
import { packUpdate, type WorldCommand, type WorldUpdate } from '../src/protocol'
import type { Update } from '../src/session'
import {
  db, deleteInventoryChip, loadLibrary, loadSession, saveChip, saveWorld, setPublished, sqlite, type WorldRef
} from './store'

export type WorldInput = WorldCommand | 'sync' | 'close'
export type WorldOutput = WorldUpdate | 'inventory'

const port = parentPort!
const world: WorldRef = workerData
const session = loadSession(world)
const library = session.lab.library

function send(message: WorldOutput) {
  if (message !== 'inventory' && message.type === 'snapshot') {
    // The visible range is a view into all internal NAND values. Transfer only
    // a copy of the visible bytes, keeping the simulator's buffer attached.
    const values = message.values.slice()
    port.postMessage({ ...message, values }, [values.buffer])
  } else port.postMessage(message)
}

function save() {
  saveWorld(world.owner, world.id, session.checkpoint())
}

function execute({ request, action }: WorldCommand): Update {
  if (session.debugging && ['delete-chip', 'publish-chip', 'unpublish-chip'].includes(action.type))
    return { ...session.status(request), type: 'error', message: 'Ferma il programma prima di modificare i chip.' }
  switch (action.type) {
    case 'delete-chip':
      if (!deleteInventoryChip(world.owner, action.key))
        return { ...session.status(request), type: 'error', message: 'Chip non presente in inventario.' }
      library.hidden.add(action.key)
      send('inventory')
      return session.snapshot(request)
    case 'publish-chip':
    case 'unpublish-chip': {
      const chip = library.list().find(row => row.name.toLowerCase() === action.name.toLowerCase())
      return chip && setPublished(world.owner, chip.id, action.type === 'publish-chip')
        ? session.snapshot(request)
        : { ...session.status(request), type: 'error', message: 'Puoi gestire la pubblicazione solo dei tuoi circuiti.' }
    }
    case 'create-chip': {
      // Two worlds belonging to the same player may allocate a chip key at once.
      const result = db.transaction(() => {
        loadLibrary(world.owner, library)
        const update = session.command({ request, action })
        if (update.type !== 'error') {
          const chip = library.chips.get(`chip-${library.chips.size}`)!
          saveChip(world.owner, chip, { worldId: world.id })
        }
        return update
      }, { behavior: 'immediate' })
      if (result.type !== 'error') send('inventory')
      return result
    }
    default: {
      const update = session.command({ request, action })
      if (update.type !== 'error' && action.type !== 'inspect' && action.type !== 'debug'
        && (!session.debugging || action.type === 'rate')) save()
      return update
    }
  }
}

let last = performance.now()
const timer = setInterval(() => {
  const now = performance.now()
  const update = session.frame(now - last)
  last = now
  if (update) send(packUpdate(update))
}, 25)

// One FIFO per world. A close follows all accepted commands and the worker
// exits only after the final checkpoint has been written.
port.on('message', (message: WorldInput) => {
  if (message === 'close') {
    clearInterval(timer)
    save()
    sqlite.close()
    port.close()
  } else if (message === 'sync') {
    loadLibrary(world.owner, library)
    send(packUpdate(session.snapshot()))
  } else send(packUpdate(execute(message)))
})
