import { parentPort, Worker } from 'node:worker_threads'
import { importChip, sqlite, visitChip } from './store'
import { handle, type Job as BuilderJob, type Reply } from './builder/service'

type LibraryJob = { type: 'visit'; id: number } | { type: 'import'; id: number; owner: number }
type Job = LibraryJob | BuilderJob
type Result = string | boolean | undefined | Reply

// Imports and previews can compile an entire library. Share one worker for
// these short-lived operations, including JSON encoding of large previews.
if (parentPort) {
  const port = parentPort
  port.on('message', (job: Job | 'close') => {
    if (job === 'close') {
      sqlite.close()
      port.close()
      return
    }
    const result = job.type === 'builder' ? handle(job)
      : job.type === 'visit' ? JSON.stringify(visitChip(job.id)) : importChip(job.owner, job.id)
    port.postMessage(result)
  })
}

let worker: Worker | undefined
const pending: { resolve: (value: Result) => void; reject: (error: Error) => void }[] = []

export function libraryJob(job: BuilderJob): Promise<Reply>
export function libraryJob(job: LibraryJob): Promise<string | boolean | undefined>
export function libraryJob(job: Job): Promise<Result> {
  if (job.type === 'builder' && pending.length >= 16)
    return Promise.resolve({ status: 429, json: JSON.stringify({ message: 'Coda piena.' }) })
  if (!worker) {
    worker = new Worker(new URL(import.meta.url), { execArgv: ['--import', 'tsx'] })
    // Synchronous jobs produce exactly one reply each, in arrival order.
    worker.on('message', (result: Result) => pending.shift()!.resolve(result))
    worker.on('error', error => console.error('Errore libreria', error))
    worker.once('exit', () => {
      worker = undefined
      for (const job of pending.splice(0)) job.reject(Error('Libreria non disponibile.'))
    })
  }
  worker.postMessage(job)
  return new Promise((resolve, reject) => pending.push({ resolve, reject }))
}

export async function closeLibrary() {
  if (!worker) return
  const stopped = new Promise<void>(resolve => worker!.once('exit', () => resolve()))
  worker.postMessage('close')
  await stopped
}
