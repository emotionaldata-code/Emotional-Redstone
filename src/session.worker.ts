import { Session, type Command } from './session'

const session = new Session()
self.postMessage(session.snapshot())
self.addEventListener('message', (event: MessageEvent<Command>) => {
  const update = session.command(event.data)
  if (update) self.postMessage(update)
})
let previous = performance.now()
setInterval(() => {
  const now = performance.now()
  const update = session.frame(now - previous)
  previous = now
  if (update) self.postMessage(update)
}, 25)
