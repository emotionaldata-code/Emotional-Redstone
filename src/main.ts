import '@fontsource/barlow/latin-500.css'
import '@fontsource/barlow/latin-600.css'
import './style.css'
import { iconFor } from './assets'
import { Editor, type Item, type Pose } from './editor'
import type { Example } from './examples'
import type { Action, Command, Update } from './session'
import { markup, names, probeIcon } from './ui'
import { localPins, turn, type Vec } from './world'

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
$('app').innerHTML = markup
const canvas = $<HTMLCanvasElement>('scene')
const dialog = $<HTMLDialogElement>('dialog')
const start = $('start')
const enter = $<HTMLButtonElement>('enter')
const inventoryBar = $('inventory-bar')
const hotbar = $('hotbar')
const form = $<HTMLFormElement>('chip-form')
const nameField = $<HTMLInputElement>('chip-name')
const portForm = $<HTMLFormElement>('port-form')
const portField = $<HTMLInputElement>('port-name')
const rateField = $<HTMLInputElement>('rate')

let editor: Editor | undefined
try {
  editor = new Editor(canvas)
} catch {
  enter.textContent = 'WebGL2 richiesto'
  start.querySelector('p')!.textContent = 'Attiva l’accelerazione grafica nel browser e ricarica.'
}
if (editor) run(editor)

function run(view: Editor) {
  const worker = new Worker(new URL('./session.worker.ts', import.meta.url), { type: 'module' })
  const slots: (Item | undefined)[] = ['wire', 'lever', 'lamp', 'nand', 'probe', undefined, undefined, undefined]
  let selected = 1
  let assign = 1
  view.item = 'lever'
  let mode: 'start' | 'play' | 'menu' | 'items' | 'chip' | 'port' = 'start'
  let portId: string | undefined
  let world = 0
  let request = 0
  let transition: number | undefined
  let saved: Pose | undefined
  let hasEntered = false
  let feedbackTimer = 0
  let feedbackPoint: Vec | undefined
  const responses = new Map<number, { pos?: Vec; circuit?: boolean }>()

  const name = (item: Item) => item in names ? names[item as keyof typeof names] : view.catalogue.get(item)?.name ?? item
  const label = (item: Item | undefined) => item ? name(item) : 'Vuoto'
  const icon = (item: Item) => item === 'probe' ? probeIcon : iconFor(item.startsWith('chip-') ? 'chip' : item)
  const active = () => mode === 'play' && view.locked && !transition

  function setText(element: HTMLElement, value: string) {
    if (element.textContent !== value) element.textContent = value
  }

  function send(action: Action, response: { pos?: Vec; circuit?: boolean } = {}) {
    if (!world || transition) return
    const id = ++request
    responses.set(id, response)
    if (action.type === 'project' || action.type === 'save' || action.type === 'discard') transition = id
    worker.postMessage({ world, request: id, action } satisfies Command)
  }

  function announce(message: string, point?: Vec) {
    if (dialog.open) {
      $('menu-error').hidden = false
      setText($('menu-error'), message)
      return
    }
    const sign = $('feedback')
    feedbackPoint = point
    sign.hidden = false
    positionFeedback()
    setText(sign, message)
    clearTimeout(feedbackTimer)
    feedbackTimer = window.setTimeout(() => { sign.hidden = true }, 2300)
  }

  function positionFeedback() {
    const sign = $('feedback')
    if (sign.hidden) return
    const screen = feedbackPoint ? view.screen(feedbackPoint) : { x: 50, y: 54 }
    sign.style.left = Math.max(12, Math.min(88, screen.x)) + '%'
    sign.style.top = Math.max(12, Math.min(78, screen.y)) + '%'
  }

  function switchSlot(slot: number) {
    selected = (slot + slots.length) % slots.length
    const item = slots[selected]
    if (view.item !== item) {
      view.draft = undefined
      view.free = false
    }
    view.item = item
    renderSlots()
    view.invalidate()
  }

  function renderSlots() {
    function items(list: HTMLElement, interactive: boolean) {
      const current = interactive ? assign : selected
      list.replaceChildren(...slots.map((item, index) => {
        const li = document.createElement('li')
        const cell = interactive ? document.createElement('button') : document.createElement('div')
        if (cell instanceof HTMLButtonElement) {
          cell.type = 'button'
          cell.onclick = () => { assign = index; renderSlots() }
          cell.setAttribute('aria-pressed', String(current === index))
        } else if (current === index) cell.setAttribute('aria-current', 'true')
        cell.className = 'slot'
        cell.classList.toggle('selected', current === index)
        cell.dataset.slot = String(index + 1)
        cell.dataset.item = item ?? ''
        cell.setAttribute('aria-label', (index + 1) + ' · ' + label(item))
        const shortcut = document.createElement('kbd')
        shortcut.textContent = String(index + 1)
        cell.append(shortcut)
        if (item) cell.insertAdjacentHTML('beforeend', icon(item))
        const title = document.createElement('span')
        title.className = 'slot-name'
        title.textContent = label(item)
        cell.append(title)
        li.append(cell)
        return li
      }))
    }
    items(hotbar, false)
    if (mode === 'items') items(inventoryBar, true)
  }

  function renderCatalogue() {
    const list: Item[] = ['wire', 'lever', 'lamp', 'nand', 'probe', ...[...view.catalogue.values()].map(chip => chip.id)]
    $('catalogue').replaceChildren(...list.map(item => {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'item'
      button.dataset.item = item
      button.innerHTML = icon(item)
      const title = document.createElement('span')
      title.textContent = name(item)
      button.append(title)
      const chip = view.catalogue.get(item)
      if (chip) {
        const info = document.createElement('small')
        info.textContent = chip.inputs + ' ingressi · ' + chip.outputs + ' uscite'
        button.append(info)
      }
      button.onclick = () => {
        slots[assign] = item
        switchSlot(assign)
      }
      return button
    }))
  }

  function renderState() {
    const state = view.state
    if (!state) return
    const { project, tick, running, layout } = state
    document.documentElement.dataset.world = String(state.world)
    document.documentElement.dataset.tick = String(tick)
    document.documentElement.dataset.blocks = String(layout.blocks.size)
    document.documentElement.dataset.wires = String(layout.wires.size)
    document.documentElement.dataset.library = String(state.catalogue.length)
    $('paused').hidden = running
    setText($('run'), running ? 'Pausa' : 'Esegui')
    $('project').hidden = project
    $('create').hidden = $('discard').hidden = !project
    $('examples').hidden = layout.blocks.size > 0
    if (mode === 'chip') {
      const blocks = [...layout.blocks.values()]
      const inputs = blocks.filter(b => b.kind === 'lever').length
      const outputs = blocks.filter(b => b.kind === 'lamp').length
      setText($('chip-ports'), inputs + ' ingressi dalle leve · ' + outputs + ' uscite dalle lampade')
    }
  }

  function renderAim() {
    positionFeedback()
    const aim = view.aim
    const probe = view.probe()
    const activeItem = slots[selected]
    $('flight').hidden = !view.pose.flying
    $('probe').hidden = !probe || mode !== 'play'
    if (probe) {
      setText($('probe-bit'), String(probe.bit))
      setText($('probe-detail'), 'Tick ' + probe.tick + ' · ' + probe.driver + ' → ' + probe.readers +
        ' ingressi · ' + probe.branches + ' tratti' + (view.pinned ? ' · Fissata' : ''))
    }
    let text = ''
    setText($('e-action'), mode === 'play' && aimedPort() ? 'Rinomina porta' : 'Inventario')
    if (mode === 'play') {
      const target = aim?.contact?.end
      const possible = (aim?.candidates ?? 0) > 1
        ? ' · C  Filo ' + (aim!.candidate + 1) + '/' + aim!.candidates : ''
      if (target?.type === 'pin' && view.state) {
        const block = view.state.layout.blocks.get(target.block)!
        const contact = localPins(block.kind, view.catalogue).find(p => p.id === target.pin)!
        const port = block.name ?? contact.name ?? contact.id
        text = name(block.kind) + ' · ' + (contact.output ? 'Uscita ' : 'Ingresso ') + port + ' = ' + view.state.values[aim!.contact!.net]
      } else if (target) text = 'Giunzione'
      else if (aim?.wire) text = 'Filo · ' + view.state?.values[aim.wire.net]
      else if (aim?.cell?.block.kind === 'lever') {
        text = (aim.cell.block.name ? aim.cell.block.name + ' · ' : '') + 'Q  Aziona leva'
      } else if (aim?.cell?.block.kind === 'lamp' && view.state) {
        const block = aim.cell.block
        text = (block.name ?? 'Lampada') + ' · ' + view.state.values[view.state.contacts.get(block.id + ':A')!]
      } else if (aim?.cell?.block.kind.startsWith('chip-')) text = name(aim.cell.block.kind)
      if (!text) {
        if (activeItem === 'wire') text = view.draft ? 'Clic  Fissa curva o collega · X  Annulla' : 'Clic su un pin per iniziare un filo'
        else if (activeItem === 'probe') text = 'Punta una rete · Clic per fissarla'
        else if (activeItem) text = name(activeItem) + ' · Clic  Posa · R  Ruota'
      }
      if (activeItem === 'probe' && probe) text += view.pinned ? ' · X  Libera' : ' · Clic  Fissa'
      if (view.free && activeItem !== 'wire') text += ' · Quota ' + view.layer
      text += possible
    }
    setText($('context'), text)
    $('reticle').classList.toggle('target', !!(aim?.contact || aim?.wire))
  }

  function aimedPort() {
    if (!view.state?.project) return
    const end = view.aim?.contact?.end
    const block = end?.type === 'pin' ? view.state.layout.blocks.get(end.block) : view.aim?.cell?.block
    if (block?.kind === 'lever' || block?.kind === 'lamp') return block
  }

  function open(next: 'menu' | 'items' | 'chip' | 'port', portTitle = '') {
    mode = next
    view.clearInput()
    view.invalidate()
    if (view.locked) document.exitPointerLock()
    start.hidden = true
    $('menu-error').hidden = true
    $('menu').hidden = next !== 'menu'
    $('items').hidden = next !== 'items'
    form.hidden = next !== 'chip'
    portForm.hidden = next !== 'port'
    setText($('dialog-title'), next === 'menu' ? 'Menu di gioco' : next === 'items' ? 'Inventario' :
      next === 'chip' ? 'Crea chip' : portTitle)
    if (next === 'items') {
      assign = selected
      renderCatalogue()
      renderSlots()
    }
    if (next === 'menu' && view.state) rateField.value = String(view.state.rate)
    renderState()
    if (!dialog.open) dialog.showModal()
    if (next === 'chip') nameField.focus()
    if (next === 'port') { portField.focus(); portField.select() }
  }

  function play() {
    if (transition || !world) return
    mode = 'play'
    dialog.close()
    start.hidden = true
    try {
      const result = canvas.requestPointerLock()
      result?.catch(() => open('menu'))
    } catch { open('menu') }
  }

  worker.addEventListener('message', (event: MessageEvent<Update>) => {
    const update = event.data
    const id = update.request
    const switching = transition !== undefined && id === transition
    if (world && update.world !== world && !(switching && update.type === 'snapshot')) return
    const response = id === undefined ? undefined : responses.get(id)
    if (id !== undefined) responses.delete(id)
    if (switching) transition = undefined
    if (update.type === 'error') {
      announce(update.message, response?.pos)
      view.invalidate()
      return
    }
    if (update.type === 'snapshot') {
      const switched = update.world !== world
      if (switched) {
        responses.clear()
        if (update.project) saved = structuredClone(view.pose)
        world = update.world
      }
      view.setState(update, switched)
      if (switched) view.restore(update.project ? view.spawn() : saved ?? view.spawn())
      if (switching) {
        open('menu')
        if (update.project) setText($('dialog-title'), 'Progetto chip')
        else if (update.catalogue.length) setText($('dialog-title'), 'Laboratorio')
      }
      if (response?.circuit) view.draft = undefined
      if (mode === 'items') renderCatalogue()
      enter.disabled = false
    } else if (view.state) {
      Object.assign(view.state, { tick: update.tick, running: update.running, rate: update.rate })
      view.apply(update.values, update.lever)
    }
    renderState()
  })
  worker.addEventListener('error', () => {
    enter.disabled = true
    enter.textContent = 'Simulatore non disponibile'
    if (dialog.open) announce('Il simulatore si è interrotto. Ricarica il laboratorio.')
  })

  enter.onclick = play
  $('resume').onclick = play
  $('inventory-done').onclick = play
  $('cancel-port').onclick = play
  $('inventory').onclick = () => open('items')
  $('close').onclick = () => mode === 'chip' ? open('menu') : play()
  $('back').onclick = () => open('menu')
  $('project').onclick = () => send({ type: 'project' })
  $('create').onclick = () => {
    nameField.value = ''
    open('chip')
  }
  $('discard').onclick = () => send({ type: 'discard' })
  $('run').onclick = () => send({ type: 'run' })
  $('step').onclick = () => send({ type: 'step' })
  rateField.onchange = () => {
    if (rateField.reportValidity()) send({ type: 'rate', rate: rateField.valueAsNumber })
  }
  rateField.onkeydown = e => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    if (rateField.reportValidity()) rateField.blur()
  }
  form.onsubmit = e => {
    e.preventDefault()
    send({ type: 'save', name: nameField.value })
  }
  portForm.onsubmit = e => {
    e.preventDefault()
    if (portId) send({ type: 'rename-port', id: portId, name: portField.value })
    play()
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-example]')) {
    button.onclick = () => send({ type: 'example', example: button.dataset.example as Example })
  }

  dialog.addEventListener('cancel', e => {
    e.preventDefault()
    if (transition) return
    if (mode === 'items' || mode === 'chip' || mode === 'port') open('menu')
  })
  document.addEventListener('pointerlockchange', () => {
    view.clearInput()
    view.invalidate()
    if (view.locked) {
      hasEntered = true
      document.body.classList.add('locked')
    } else {
      document.body.classList.remove('locked')
      if (mode === 'play' && hasEntered) open('menu')
    }
  })
  document.addEventListener('pointerlockerror', () => {
    if (mode === 'play') {
      open('menu')
      announce('Il mouse non è stato catturato. Usa Riprendi per riprovare.')
    }
  })

  window.addEventListener('blur', () => view.clearInput())
  window.addEventListener('keyup', e => view.keys.delete(e.code))
  document.addEventListener('mousemove', e => {
    if (active() && (e.movementX || e.movementY)) view.look(e.movementX, e.movementY)
  })
  canvas.addEventListener('wheel', e => {
    if (!active()) return
    e.preventDefault()
    if (e.deltaY) switchSlot(selected + Math.sign(e.deltaY))
  }, { passive: false })

  window.addEventListener('keydown', e => {
    const code = e.code
    if (code === 'KeyE' && !e.repeat && mode !== 'chip' && mode !== 'port' && !transition) {
      e.preventDefault()
      if (mode === 'items') { play(); return }
      if (active()) {
        view.refresh()
        const block = aimedPort()
        if (block) {
          portId = block.id
          portField.value = block.name ?? ''
          open('port', block.kind === 'lever' ? 'Nome dell’ingresso' : 'Nome dell’uscita')
          return
        }
      }
      open('items')
      return
    }
    if (!active()) {
      if (mode === 'items' && /^Digit[1-8]$/.test(code)) {
        assign = Number(code.at(-1)) - 1
        renderSlots()
      }
      return
    }
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight'].includes(code)) {
      e.preventDefault()
      view.keys.add(code)
      if (!e.repeat && code === 'Space') view.requestJump(e.timeStamp)
      return
    }
    if (e.repeat && code !== 'PageUp' && code !== 'PageDown') return
    if (/^Digit[1-8]$/.test(code)) {
      switchSlot(Number(code.at(-1)) - 1)
      return
    }
    const aim = code === 'KeyQ' || code === 'KeyT' ? view.refresh() : view.aim
    switch (code) {
      case 'Escape': e.preventDefault(); open('menu'); break
      case 'KeyP': send({ type: 'run' }); break
      case 'KeyO': send({ type: 'step' }); break
      case 'KeyR': view.rotation = turn(view.rotation + 1); break
      case 'KeyT':
        if (aim?.cell) {
          const block = aim.cell.block
          if (!view.valid({ ...block, rotation: turn(block.rotation + 1) }, block.id))
            announce('L’impronta è occupata.', aim.point)
          else send({ type: 'rotate', id: block.id }, { pos: aim.point })
        }
        break
      case 'KeyQ':
        if (aim?.cell?.block.kind === 'lever') send({ type: 'toggle', id: aim.cell.block.id }, { pos: aim.point })
        else announce('Punta una leva.', aim?.point)
        break
      case 'KeyC': view.cycle(); break
      case 'KeyX': view.draft = view.pinned = undefined; break
      case 'KeyG':
        if (view.item === 'wire') return
        view.free = !view.free
        if (view.free) view.layer = Math.max(0, Math.round(view.pose.foot[1]))
        break
      case 'PageUp':
      case 'PageDown': {
        e.preventDefault()
        if (view.item === 'wire') return
        view.free = true
        const delta = code === 'PageUp' ? 1 : -1
        view.layer = Math.max(0, view.layer + delta)
        break
      }
      default: return
    }
    view.invalidate()
  })

  canvas.addEventListener('contextmenu', e => e.preventDefault())
  canvas.addEventListener('mousedown', e => {
    if (!active()) {
      if (mode === 'start' && e.button === 0) play()
      return
    }
    const aim = view.refresh()
    if (!aim) return
    if (e.button === 2) {
      if (view.draft) {
        view.draft = undefined
        view.invalidate()
        return
      }
      const id = aim.contact?.end.type === 'pin' ? aim.contact.end.block : aim.wire?.id ?? aim.cell?.block.id
      if (id) send({ type: 'remove', id }, { pos: aim.contact?.pos ?? aim.wire?.pos ?? aim.point })
      return
    }
    if (e.button !== 0 || !slots[selected]) return
    if (view.item === 'probe') {
      view.pinned = view.pinned ? undefined : aim.contact?.end ?? (aim.wire && { wire: aim.wire.id })
      view.invalidate()
      return
    }
    if (view.item === 'wire') {
      const target = view.attachment(aim)
      if (!view.draft) {
        const source = aim.contact ?? aim.wire
        if (target && source) view.draft = { from: target, startHeight: source.pos[1], bends: [] }
        else announce('Punta un pin o un filo da diramare.', aim.point)
      } else if (target) {
        if ([...responses.values()].some(pending => pending.circuit)) return
        send({ type: 'connect', from: view.draft.from, bends: view.draft.bends, to: target }, {
          pos: aim.contact?.pos ?? aim.wire?.pos, circuit: true
        })
      } else if (aim.waypoint) view.draft.bends.push(aim.waypoint)
      view.invalidate()
      return
    }
    const block = view.placement(aim)
    if (!block) announce('Punta una superficie o attiva la posa libera con G.')
    else if (!view.valid(block)) announce('L’impronta è occupata.', [block.pos[0], block.pos[1] + 0.55, block.pos[2]])
    else {
      const { kind, pos, rotation } = block
      send({ type: 'place', placement: { kind, pos, rotation } }, { pos })
    }
  })
  view.onAim = renderAim
  renderSlots()
}
