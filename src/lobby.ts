import { Client, MatchMakeError } from '@colyseus/sdk'
import type { Pose } from './editor'
import type { Home, WorldInfo, WorldPreview } from './protocol'

export type WorldConnection = Awaited<ReturnType<Client['create']>>
export type WorldEntry = { world: WorldInfo; room: WorldConnection } | (WorldPreview & { chipId: number })
type Visit = { worldId: string; chipId?: number; pose?: Pose }

export function currentVisit(): Visit | null {
  return JSON.parse(sessionStorage.getItem('world-visit') ?? 'null')
}

export function saveVisit(visit: Visit | null) {
  if (visit) sessionStorage.setItem('world-visit', JSON.stringify(visit))
  else sessionStorage.removeItem('world-visit')
}

const client = new Client(window.location.origin)
const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T

class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

export async function api<T = void>(path: string, method = 'GET', body?: object): Promise<T> {
  const response = await fetch('/api' + path, {
    method, headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body && JSON.stringify(body)
  })
  if (!response.ok) {
    const error = await response.json().catch(() => undefined)
    throw new ApiError(response.status, error?.errors?.[0]?.message ?? error?.message ?? 'Server non disponibile.')
  }
  return response.status === 204 ? undefined as T : response.json()
}

export function lobby(enter: (entry: WorldEntry) => void, available: boolean) {
  const page = byId('lobby')
  const status = byId('lobby-status')
  const auth = byId('auth')
  const home = byId('home')
  const account = byId('account')
  const authForm = byId<HTMLFormElement>('auth-form')
  const worldForm = byId<HTMLFormElement>('world-form')
  const password = byId<HTMLInputElement>('auth-password')
  const authButton = byId<HTMLButtonElement>('auth-submit')
  const toggle = byId<HTMLButtonElement>('auth-toggle')
  let registration = false
  let busy = false

  function notice(message = '') {
    status.textContent = message
    status.hidden = !message
  }

  function signedOut() {
    saveVisit(null)
    home.hidden = account.hidden = true
    auth.hidden = false
    password.value = ''
  }

  function list(id: string, rows: HTMLLIElement[], empty: string) {
    const target = byId(id)
    if (!rows.length) {
      const row = document.createElement('li')
      row.className = 'empty'
      row.textContent = empty
      rows.push(row)
    }
    target.replaceChildren(...rows)
  }

  function row(name: string, detail?: string) {
    const item = document.createElement('li')
    const text = document.createElement('div')
    const title = document.createElement('strong')
    title.textContent = name
    text.append(title)
    if (detail) {
      const info = document.createElement('small')
      info.textContent = detail
      text.append(info)
    }
    item.append(text)
    return item
  }

  function action(item: HTMLLIElement, label: string, run: () => Promise<void>, disabled = false) {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = label
    button.setAttribute('aria-label', label + ' ' + item.querySelector('strong')!.textContent)
    button.disabled = disabled
    button.onclick = () => void task(run, button)
    item.append(button)
  }

  async function visit(chipId: number) {
    const preview = await api<WorldPreview>('/chips/' + chipId + '/visit')
    page.hidden = true
    enter({ ...preview, chipId })
  }

  async function open(world: WorldInfo, restoring = false) {
    if (!available) return
    let room: WorldConnection
    for (let attempt = 0; ; attempt++) {
      try { room = await client.create('world', { worldId: world.id }); break }
      catch (error) {
        // On reload the old socket can still occupy the room for a moment.
        if (!restoring || !(error instanceof MatchMakeError) || error.code !== 409 || attempt >= 4) throw error
        await new Promise(resolve => setTimeout(resolve, 200 * (attempt + 1)))
      }
    }
    room.reconnection.enabled = false
    page.hidden = true
    enter({ room, world })
  }

  const filter = byId('chip-filter') as HTMLInputElement
  function filterLibrary() {
    const query = filter.value.trim().toLowerCase()
    for (const item of byId('public-list').querySelectorAll('li'))
      item.hidden = !item.textContent?.toLowerCase().includes(query)
  }
  filter.oninput = filterLibrary

  async function refresh(restore = false) {
    const data = await api<Home | null>('/home')
    if (!data) { signedOut(); return }
    auth.hidden = true
    byId('username').textContent = data.username
    list('world-list', data.worlds.map(world => {
      const item = row(world.name)
      action(item, 'Apri', () => open(world), !available)
      action(item, 'Elimina', async () => {
        if (!window.confirm(`Eliminare definitivamente «${world.name}»? I chip salvati resteranno in inventario. Il mondo non sarà più visitabile dalla libreria.`)) return
        await api('/worlds/' + world.id, 'DELETE')
        await refresh()
      })
      return item
    }), 'Non hai ancora creato mondi.')
    list('public-list', data.chips.map(chip => {
      const item = row(chip.name, `${chip.author} · ${chip.inputs} ingressi · ${chip.outputs} uscite${chip.owned ? ' · Nel tuo inventario' : ''}`)
      if (chip.canVisit) action(item, 'Visita', () => visit(chip.id), !available)
      if (!chip.owned) action(item, 'Aggiungi', async () => {
        await api('/chips/' + chip.id + '/import', 'POST')
        await refresh()
      })
      if (chip.author === data.username) action(item, 'Ritira', async () => {
        await api('/chips/' + chip.id + '/publication', 'DELETE')
        await refresh()
      })
      return item
    }), 'Nessun chip pubblicato.')
    filterLibrary()
    byId('world-count').textContent = String(data.worlds.length)
    byId('public-count').textContent = String(data.chips.length)
    const previous = restore ? currentVisit() : null
    try {
      if (previous && available) {
        if (previous.chipId) await visit(previous.chipId)
        else {
          const world = data.worlds.find(world => world.id === previous.worldId)
          if (world) await open(world, true)
          else saveVisit(null)
        }
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) saveVisit(null)
      throw error
    } finally {
      home.hidden = account.hidden = page.hidden
    }
    if (!available) notice('Il gioco richiede WebGL2. Attiva l’accelerazione grafica nel browser.')
  }

  async function task(run: () => Promise<void>, button?: HTMLButtonElement, login = false) {
    if (busy) return
    busy = true
    if (button) button.disabled = true
    page.setAttribute('aria-busy', 'true')
    notice()
    try { await run() }
    catch (error) {
      if (!login && error instanceof ApiError && error.status === 401) signedOut()
      else notice(error instanceof Error && error.message !== 'Failed to fetch' ? error.message : 'Server non disponibile.')
    } finally {
      if (button) button.disabled = false
      page.removeAttribute('aria-busy')
      busy = false
    }
  }

  function setRegistration(value: boolean) {
    registration = value
    byId('auth-title').textContent = registration ? 'Crea un account' : 'Accedi al laboratorio'
    authButton.textContent = registration ? 'Registrati' : 'Accedi'
    toggle.textContent = registration ? 'Hai già un account? Accedi' : 'Crea un account'
    password.autocomplete = registration ? 'new-password' : 'current-password'
    notice()
  }
  toggle.onclick = () => setRegistration(!registration)
  authForm.onsubmit = event => {
    event.preventDefault()
    void task(async () => {
      await api(registration ? '/register' : '/login', 'POST', Object.fromEntries(new FormData(authForm)))
      authForm.reset()
      setRegistration(false)
      await refresh()
    }, authButton, true)
  }
  worldForm.onsubmit = event => {
    event.preventDefault()
    void task(async () => {
      const world = await api<WorldInfo>('/worlds', 'POST', Object.fromEntries(new FormData(worldForm)))
      worldForm.reset()
      await refresh()
      await open(world)
    }, event.submitter as HTMLButtonElement)
  }
  byId('logout').onclick = () => void task(async () => { await api('/logout', 'POST'); signedOut() })

  async function show(message?: string) {
    page.hidden = false
    await task(refresh)
    if (message) notice(message)
  }
  void task(() => refresh(true))
  return show
}
