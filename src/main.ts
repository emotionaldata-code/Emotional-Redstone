import '@fontsource/barlow/latin-500.css'
import '@fontsource/barlow/latin-600.css'
import './style.css'
import { iconFor } from './assets'
import { Editor, type Item } from './editor'
import { currentVisit, lobby, saveVisit, type WorldConnection, type WorldEntry } from './lobby'
import { unpackUpdate, type WorldAction, type WorldCommand } from './protocol'
import { MAX_RATE, rates, type Action, type Update } from './session'
import { controls, markup, names, probeIcon } from './ui'
import { startVisit } from './visit'
import { display, parseWord, readBus, widthOf, type Format } from './bus'
import { dimensions, type Block, localPins, MAX_NAME_LENGTH, turn, type Vec } from './world'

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
const chipSubmit = form.querySelector<HTMLButtonElement>('[type=submit]')!
const chatForm = $<HTMLFormElement>('chat-form')
const chatField = $<HTMLInputElement>('chat-input')
const chatLog = $('chat-log')
const portForm = $<HTMLFormElement>('port-form')
const portField = $<HTMLInputElement>('port-name')
const chipCommands = ['/create-chip', '/publish-chip', '/unpublish-chip']
const commands = [
  ['/help', 'Elenca i comandi'],
  ['/set-mode [nome]', 'Debug, Normale, Veloce o Turbo'],
  ['/program', 'Apri l’editor della CPU'],
  ['/set-tick [intero]', `Imposta i tick/s da 1 a ${MAX_RATE}`],
  ['/create-chip', 'Seleziona un volume e salvalo come chip'],
  ['/pause', 'Ferma il tick automatico'],
  ['/step', 'Avanza di un tick e resta in pausa'],
  ['/continue', 'Riprende il tick automatico'],
  ['/publish-chip [nome]', 'Pubblica un tuo chip e rendi visitabile il mondo di origine'],
  ['/unpublish-chip [nome]', 'Ritira un tuo chip dalla libreria'],
  ['/home', 'Torna alla lista dei mondi']
]

let editor: Editor | undefined
try {
  editor = new Editor(canvas)
} catch {}
const enterWorld = editor && run(editor, message => { void showHome(message) })
const showHome = lobby(entry => enterWorld?.(entry), !!editor)

function run(view: Editor, onHome: (message?: string) => void) {
  let room: WorldConnection | undefined
  let worldId: string | undefined
  let preview: ReturnType<typeof startVisit> | undefined
  let ide: ReturnType<typeof import('./program/ide').createIde> | undefined
  let visitChipId: number | undefined
  const inspecting = () => !!view.state?.path.length
  const editable = () => !visitChipId && !inspecting() && !view.state?.debug
  const allowedCommands = () => commands.filter(([syntax]) => {
    const cmd = syntax.split(' ')[0]
    if (cmd === '/program') return view.state?.cpu
    return editable() || !chipCommands.includes(cmd)
  })
  const defaultSlots: (Item | undefined)[] = ['wire', 'lever', 'lamp', 'nand', 'probe', 'splitter', undefined, undefined]
  let slots = [...defaultSlots]
  let selected = 1
  let assign = 1
  view.item = 'lever'
  let mode: 'home' | 'program' | 'start' | 'play' | 'chat' | 'menu' | 'guide' | 'items' | 'chip' | 'port' | 'bus' = 'home'
  let portId: string | undefined
  let completion: { choices: string[]; index: number } | undefined
  let request = 0
  let hasEntered = false
  let chatTimer = 0
  let chatNotice = false
  let feedbackTimer = 0
  let feedbackPoint: Vec | undefined
  const responses = new Map<number, { pos?: Vec; circuit?: boolean; chat?: string; chip?: boolean }>()

  const name = (item: Item) => item in names ? names[item as keyof typeof names] : view.catalogue.get(item)?.name ?? item
  const label = (item: Item | undefined) => item ? name(item) : 'Vuoto'
  const icon = (item: Item) => item === 'probe' ? probeIcon : iconFor(item.startsWith('chip-') ? 'chip' : item)
  const active = () => mode === 'play' && view.locked

  function setText(element: HTMLElement, value: string) {
    if (element.textContent !== value) element.textContent = value
  }

  function send(action: WorldAction, response: { pos?: Vec; circuit?: boolean; chat?: string; chip?: boolean } = {}) {
    if ((!room && !preview) || !view.state) return
    const id = ++request
    responses.set(id, response)
    if (preview) return preview.command({ request: id, action: action as Action })
    room?.send('command', { request: id, action } satisfies WorldCommand)
  }

  function renderChat() {
    $('chat').hidden = mode !== 'chat' && !(mode === 'play' && chatNotice)
    chatForm.hidden = mode !== 'chat'
    $('equipment').hidden = mode !== 'play'
    if (mode === 'chat') chatLog.scrollTop = chatLog.scrollHeight
  }

  function message(text: string, kind: 'command' | 'error' | 'reply' = 'reply') {
    const line = document.createElement('p')
    line.className = kind
    line.textContent = text
    chatLog.append(line)
    while (chatLog.childElementCount > 40) chatLog.firstElementChild!.remove()
    chatNotice = true
    renderChat()
    chatLog.scrollTop = chatLog.scrollHeight
    clearTimeout(chatTimer)
    chatTimer = window.setTimeout(() => { chatNotice = false; renderChat() }, 6000)
  }

  function openChat(prefix: string) {
    completion = undefined
    mode = 'chat'
    view.clearInput()
    document.exitPointerLock()
    view.invalidate()
    chatField.value = prefix
    renderChat()
    renderState()
    chatField.focus()
  }

  chatForm.onsubmit = e => {
    e.preventDefault()
    const input = chatField.value.trim()
    if (mode !== 'chat' || !input) return
    const [command] = input.split(/\s+/, 1)
    const args = input.slice(command.length).trim()
    completion = undefined
    chatField.value = ''
    message(input, 'command')
    function error(text: string) {
      message(text, 'error')
      chatField.value = input
      chatField.select()
    }
    if (visitChipId && !allowedCommands().some(([cmd]) => cmd.split(' ')[0] === command)) {
      error('Mondo in sola visita. Usa /home per uscire.')
      return
    }
    if (view.state?.debug && chipCommands.includes(command)) {
      error('Termina il debug prima di modificare i chip.')
      return
    }
    if (inspecting() && chipCommands.includes(command)) {
      error('Chiudi la chat con Esc e premi O per risalire di un livello.')
      return
    }
    if (args && ['/help', '/program', '/create-chip', '/pause', '/step', '/continue', '/home'].includes(command)) {
      error('Uso: ' + command)
      return
    }
    switch (command) {
      case '/help':
        message(allowedCommands().map(([syntax, description]) => syntax + ' · ' + description).join('\n'))
        return
      case '/program':
        if (!view.state?.cpu) return error('Apri il mondo CPU 32 bit.')
        void program()
        return
      case '/set-mode': {
        const mode = args.toLowerCase()
        if (!Object.hasOwn(rates, mode)) return error('Uso: /set-mode debug | normale | veloce | turbo')
        send({ type: 'rate', rate: rates[mode as keyof typeof rates] }, { chat: 'Modalità ' + mode + '.' })
        break
      }
      case '/set-tick': {
        const rate = Number(args)
        if (!/^\d+$/.test(args) || rate < 1 || rate > MAX_RATE) {
          error(`Uso: /set-tick [intero da 1 a ${MAX_RATE}]`)
          return
        }
        send({ type: 'rate', rate }, { chat: 'Velocità impostata a ' + rate + ' tick/s.' })
        break
      }
      case '/create-chip':
        view.draft = view.pinned = undefined
        view.chipSelection = {}
        view.free = false
        message('Clic sinistro per selezionare il volume, clic destro per confermare. Esc per annullare.')
        break
      case '/pause': send({ type: 'pause' }, { chat: 'Simulazione in pausa.' }); break
      case '/step': send({ type: 'step' }, { chat: 'Avanzato di un tick.' }); break
      case '/continue': send({ type: 'continue' }, { chat: 'Simulazione ripresa.' }); break
      case '/publish-chip':
      case '/unpublish-chip':
        if (!args || args.length > MAX_NAME_LENGTH) { error('Uso: ' + command + ' [nome]'); return }
        send({ type: command === '/publish-chip' ? 'publish-chip' : 'unpublish-chip', name: args },
          { chat: command === '/publish-chip' ? 'Chip pubblicato nella libreria.' : 'Chip ritirato dalla libreria.' })
        break
      case '/home':
        void leaveWorld()
        return
      default:
        error('Comando sconosciuto. Usa /help.')
        return
    }
    play()
  }

  chatField.addEventListener('input', () => { completion = undefined })

  function complete(backward: boolean) {
    if (!completion) {
      const input = chatField.value.trimStart()
      const prefix = ['/publish-chip ', '/unpublish-chip '].find(prefix => input.startsWith(prefix))
      const choices = input.startsWith('/set-mode ') ? Object.keys(rates).map(name => '/set-mode ' + name)
        : prefix && editable()
        ? (view.state?.catalogue ?? []).map(chip => prefix + chip.name)
        : allowedCommands().map(([syntax]) => syntax.split(' ')[0] + (syntax.includes(' ') ? ' ' : ''))
      completion = { choices: choices.filter(choice => choice.toLowerCase().startsWith(input.toLowerCase())), index: -1 }
    }
    const { choices, index } = completion
    if (!choices.length) return
    completion.index = (index < 0 && backward ? choices.length - 1
      : (index + (backward ? -1 : 1) + choices.length) % choices.length)
    chatField.value = choices[completion.index]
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
    const list: Item[] = ['wire', 'lever', 'lamp', 'nand', 'probe', 'splitter', ...(view.state?.catalogue ?? []).map(chip => chip.id)]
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
        const [w,,d] = dimensions(chip.inputs,chip.outputs)
        info.textContent = w+'×'+d+' · '+chip.inputs+' in · '+chip.outputs+' out'
        button.title = chip.ports.map(p => p.name + ' [' + p.width + ']').join(' · ')
        button.append(info)
      }
      button.onclick = () => {
        slots[assign] = item
        switchSlot(assign)
      }
      return button
    }))
  }

  function deleteInventoryItem(event: Event) {
    if (mode !== 'items' || !(event.target instanceof Element)) return
    const button = event.target.closest<HTMLButtonElement>('button[data-item]')
    if (!button) return
    event.preventDefault()
    const chip = view.catalogue.get(button.dataset.item ?? '')
    if (chip && window.confirm(`Eliminare «${chip.name}» dal tuo inventario e ritirare l’eventuale pubblicazione? I pezzi già posati continueranno a funzionare.`)) {
      send({ type: 'delete-chip', key: chip.id })
    }
  }

  $('items').addEventListener('contextmenu', deleteInventoryItem)
  $('items').addEventListener('keydown', event => {
    if (event.key === 'Delete') deleteInventoryItem(event)
  })

  let showPorts = false
  let cursor = 0
  let panelsFor: typeof view.state
  let inputs: Block[] = []
  const readings = new Map<Block, HTMLElement>()
  function renderPorts() {
    const state = view.state
    const visible = mode === 'play' && showPorts
    if (!visible) $('inputs').hidden = $('outputs').hidden = true
    if (!visible || !state) return
    if (panelsFor !== state) {
      panelsFor = state
      readings.clear()
      for (const kind of ['lever','lamp']) {
        const input = kind === 'lever'
        const ports = [...state.layout.blocks.values()].filter(b => b.kind === kind)
        if (input) inputs = ports
        const pane = $(input ? 'inputs' : 'outputs')
        const title = document.createElement('header')
        title.textContent = input ? 'Ingressi' : 'Uscite'
        pane.replaceChildren(title)
        for (const block of ports) {
          const row = document.createElement('div')
          const value = document.createElement('b')
          row.append(block.name ?? block.id,value)
          pane.append(row)
          readings.set(block,value)
        }
        if (input && !state.path.length && !state.debug) {
          const help = document.createElement('footer')
          help.textContent = '↑ ↓ Seleziona · Invio'
          pane.append(help)
        }
      }
      cursor = Math.min(cursor, Math.max(0,inputs.length - 1))
    }
    $('inputs').hidden = !inputs.length
    $('outputs').hidden = readings.size === inputs.length
    for (const [block,field] of readings) {
      const nets = state.contacts.get(block.id+(block.kind === 'lever' ? ':Y' : ':A'))!
      const n = readBus(nets,state.values)
      setText(field, display(n,nets.length,block.format,block.signed))
      field.classList.toggle('on',n !== 0n)
      field.parentElement!.classList.toggle('current',!state.path.length && !state.debug && block === inputs[cursor])
    }
  }

  function renderState() {
    renderPorts()
    const state = view.state
    if (!state) return
    const { tick, rate, running, layout } = state
    document.documentElement.dataset.tick = String(tick)
    document.documentElement.dataset.rate = String(rate)
    document.documentElement.dataset.blocks = String(layout.blocks.size)
    document.documentElement.dataset.wires = String(layout.wires.size)
    document.documentElement.dataset.library = String(state.catalogue.length)
    $('simulation').hidden = mode !== 'play' && mode !== 'chat'
    $('path').hidden = $('exit-hint').hidden = !inspecting()
    setText($('chip-path'), state.path.join(' › '))
    hotbar.hidden = $('inventory').hidden = !editable()
    $('program-hint').hidden = !state.cpu
    $('ports-hint').hidden = !view.hasPorts
    $('paused').hidden = running
    const speed = Object.entries(rates).find(([, target]) => rate === target)?.[0]
    setText($('tick-rate'), (speed ?? rate.toLocaleString('it-IT')) + ' · ' + state.effective.toLocaleString('it-IT') + ' tick/s')
  }

  function renderAim() {
    renderPorts()
    positionFeedback()
    const aim = view.aim
    const selecting = view.chipSelection
    const probe = selecting || inspecting() ? undefined : view.probe()
    const activeItem = editable() ? slots[selected] : undefined
    const block = aimedBlock()
    const isPort = block?.kind === 'lever' || block?.kind === 'lamp'
    const chip = block?.kind.startsWith('chip-')
    $('inspect-hint').hidden = !chip || !!selecting
    $('inventory-hint').hidden = !editable() || isPort || !!selecting
    $('menu-hint').hidden = !!selecting
    $('layer-hint').hidden = !editable() || !view.free
    if (view.free) setText($('layer'), String(view.layer))
    $('flight').hidden = !view.pose.flying
    $('probe').hidden = !probe || mode !== 'play'
    if (probe) {
      setText($('probe-bit'), String(probe.bit))
      setText($('probe-detail'), probe.driver + ' → ' + probe.readers +
        ' ingressi · ' + probe.branches + ' tratti' + (view.pinned ? ' · Fissata' : ''))
    }
    const value = (nets: number[]) => {
      const n = readBus(nets,view.state!.values)
      return nets.length === 1 ? String(n) : nets.length+' bit · '+n+' · '+display(n,nets.length,'HEX')+' · '+display(n,nets.length,'BIN')
    }
    let text = ''
    if (mode === 'play' && selecting) {
      const bounds = view.chipRegion()
      const dimensions = bounds?.[0].map((value, i) => bounds[1][i] - value + 1).join(' × ')
      text = selecting.first
        ? `${dimensions} · Clic sinistro per fissare · Destro per confermare · Esc Annulla`
        : 'Clic sinistro per il primo angolo · Esc Annulla'
      if (!view.free) text += ' · G Posa libera'
    } else if (mode === 'play') {
      const target = aim?.contact?.end
      const possible = (aim?.candidates ?? 0) > 1
        ? ' · C  Filo ' + (aim!.candidate + 1) + '/' + aim!.candidates : ''
      if (target?.type === 'pin' && view.state) {
        const block = view.state.layout.blocks.get(target.block)!
        const contact = localPins(block, view.catalogue).find(p => p.id === target.pin)!
        const port = block.name ?? contact.name ?? contact.id
        text = name(block.kind) + ' · ' + (contact.output ? 'Uscita ' : 'Ingresso ') + port + ' = ' + value(aim!.contact!.net)
      } else if (target) text = 'Giunzione · '+value(aim!.contact!.net)
      else if (aim?.wire) text = 'Filo · ' + value(aim.wire.net)
      else if (isPort) {
        text = block.name ?? name(block.kind)
        if (view.state) text += ' · ' + value(view.state.contacts.get(block.id + (block.kind === 'lever' ? ':Y' : ':A'))!)
      } else if (block && chip) text = name(block.kind)
      if (!inspecting() && block?.kind === 'lever') text += (block.width ?? 1) > 1 ? ' · Q Modifica' : ' · Q Aziona'
      if (editable() && isPort) text += ' · E Rinomina'
      if (!text) {
        if (activeItem === 'wire') text = view.draft ? 'Clic  Fissa curva o collega · X  Annulla' : 'Clic su un pin per iniziare un filo'
        else if (activeItem === 'probe') text = 'Punta una rete · Clic per fissarla'
        else if (activeItem === 'splitter') text = (view.merge ? 'Unisci ' : 'Dividi ')+view.parts.join('+')+' · B Configura'
        else if (activeItem === 'lever' || activeItem === 'lamp') text = name(activeItem)+' · '+view.width+' bit · B Configura'
        else if (activeItem) text = name(activeItem) + ' · Clic Posa · R Ruota'
        if (view.placeableItem && !view.free) text += ' · G Posa libera'
      }
      if (activeItem === 'probe' && probe) text += view.pinned ? ' · X  Libera' : ' · Clic  Fissa'
      text += possible
    }
    $('aim-info').hidden = !text && $('inspect-hint').hidden && $('layer-hint').hidden
    setText($('context'), text)
    $('reticle').classList.toggle('target', !!(aim?.contact || aim?.wire))
  }

  function aimedBlock() {
    const end = view.aim?.contact?.end
    return end?.type === 'pin' ? view.state?.layout.blocks.get(end.block) : view.aim?.cell?.block
  }

  function aimedPort() {
    const block = aimedBlock()
    if (block?.kind === 'lever' || block?.kind === 'lamp') return block
  }

  const busForm = $<HTMLFormElement>('bus-form')
  const field = $<HTMLInputElement>('bus-value')
  function configure(block?: Block) {
    const split = !block && view.item === 'splitter'
    const width = block?.width ?? view.width
    const merge = $<HTMLInputElement>('merge')
    const format = $<HTMLSelectElement>('format')
    const signed = $<HTMLInputElement>('signed')
    merge.checked = view.merge
    format.value = view.format
    signed.checked = view.signed
    $('bus-options').hidden = !!block || split
    $('bus-direction').hidden = !split
    $('bus-tools').hidden = !block
    $('bus-hint').textContent = block ? width+' bit · Decimale, 0x… o 0b… · Bit 0 a destra'
      : split ? 'Sezioni dal bit basso al bit alto, ad esempio 16+8+4+4' : 'Larghezza da 1 a 64 bit. A 1 bit usi leva e lampada.'
    field.value = block ? String(readBus(view.state!.contacts.get(block.id+':Y')!,view.state!.values))
      : split ? view.parts.join('+') : String(width)
    const bits = $('bus-bits')
    bits.replaceChildren()
    const number = () => parseWord(field.value.trim(),width)
    function refresh() {
      if (!block) return
      let n: bigint
      try { n = number() } catch { bits.replaceChildren(); return }
      bits.replaceChildren(...Array.from({ length: width }, (_,i) => {
        const bit = width-1-i, mask = 1n << BigInt(bit)
        const button = document.createElement('button')
        button.type = 'button'
        button.title = 'Bit '+bit
        button.textContent = n & mask ? '1' : '0'
        button.onclick = () => { field.value = String(n ^ mask); refresh() }
        return button
      }))
    }
    field.oninput = refresh
    refresh()
    $('bus-tools').onclick = e => {
      const step = (e.target as HTMLElement).dataset.step
      if (step === undefined) return
      try { field.value = step === '0' ? '0' : String(BigInt.asUintN(width, number()+BigInt(step))); refresh() }
      catch { field.focus() }
    }
    busForm.onsubmit = e => {
      e.preventDefault()
      try {
        if (block) send({ type: 'set', id: block.id, value: String(number()) })
        else if (split) {
          const parts = field.value.split('+').map(v => widthOf(Number(v)))
          if (parts.length < 2) throw Error('Servono almeno due sezioni.')
          widthOf(parts.reduce((a,b) => a+b))
          view.parts = parts
          view.merge = merge.checked
        } else {
          view.width = widthOf(Number(field.value))
          view.format = format.value as Format
          view.signed = signed.checked
        }
        play()
      } catch (error) {
        $('menu-error').hidden = false
        $('menu-error').textContent = (error as Error).message
      }
    }
    open('bus',block?.name ?? (block ? 'Imposta valore' : split ? 'Splitter' : 'Configura bus'))
  }

  function selectTab(guide: boolean) {
    $('menu').hidden = guide
    $('controls').hidden = !guide
    if (guide) {
      $('controls').innerHTML = controls(inspecting(), !!visitChipId, allowedCommands())
      $('controls').scrollTop = 0
    }
    for (const id of ['game-tab', 'controls-tab']) {
      const selected = (id === 'controls-tab') === guide
      $(id).setAttribute('aria-selected', String(selected))
      $(id).tabIndex = selected ? 0 : -1
    }
  }

  $('controls').addEventListener('toggle', e => {
    if (e.target instanceof HTMLDetailsElement && e.target.open)
      e.target.scrollIntoView({ block: 'nearest' })
  }, true)
  $('game-tab').onclick = () => selectTab(false)
  $('controls-tab').onclick = () => selectTab(true)
  $('menu-tabs').onkeydown = event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const guide = event.key === 'End' || (event.key !== 'Home' && $('controls').hidden)
    selectTab(guide)
    $(guide ? 'controls-tab' : 'game-tab').focus()
  }

  function open(next: 'menu' | 'guide' | 'items' | 'chip' | 'port' | 'bus', title?: string) {
    mode = next
    view.clearInput()
    view.invalidate()
    if (view.locked) document.exitPointerLock()
    start.hidden = true
    $('menu-error').hidden = true
    $('menu-tabs').hidden = next !== 'menu'
    $('dialog-title').hidden = next === 'menu'
    dialog.setAttribute('aria-labelledby', next === 'menu' ? 'game-tab' : 'dialog-title')
    if (next === 'menu' || next === 'guide') {
      $('controls').setAttribute('role', next === 'guide' ? 'region' : 'tabpanel')
      $('controls').setAttribute('aria-labelledby', next === 'guide' ? 'dialog-title' : 'controls-tab')
      selectTab(next === 'guide')
    } else $('menu').hidden = $('controls').hidden = true
    $('items').hidden = next !== 'items'
    form.hidden = next !== 'chip'
    busForm.hidden = next !== 'bus'
    portForm.hidden = next !== 'port'
    setText($('dialog-title'), title ?? (next === 'menu' ? 'Menu di gioco' : next === 'items' ? 'Inventario' : 'Nome del chip'))
    if (next === 'items') {
      room?.send('sync')
      assign = selected
      renderCatalogue()
      renderSlots()
    }
    renderState()
    renderChat()
    if (!dialog.open) dialog.showModal()
    if (next === 'menu') $('game-tab').focus()
    if (next === 'bus') { field.focus(); field.select() }
    if (next === 'chip') nameField.focus()
    if (next === 'port') { portField.focus(); portField.select() }
  }

  async function program() {
    const id = worldId
    mode = 'program'
    start.hidden = true
    view.clearInput()
    document.exitPointerLock()
    renderState()
    renderChat()
    try {
      const { createIde } = await import('./program/ide')
      if (id !== worldId || mode !== 'program') return
      if (!ide) {
        ide = createIde(send, play, view.state?.demo)
        ide.update(view.state!)
      }
      ide.show()
    } catch (error) {
      open('menu')
      announce((error as Error).message)
    }
  }

  function play() {
    if (!view.state || chipSubmit.disabled) return
    mode = 'play'
    ide?.hide()
    dialog.close()
    start.hidden = true
    renderState()
    renderChat()
    view.invalidate()
    if (view.locked) return
    try {
      const result = canvas.requestPointerLock()
      result?.catch(() => open('menu'))
    } catch { open('menu') }
  }

  function receive(update: Update) {
    ide?.update(update)
    const id = update.request
    const response = id === undefined ? undefined : responses.get(id)
    if (id !== undefined) responses.delete(id)
    if (response?.chip) chipSubmit.disabled = false
    if (update.type === 'error') {
      if (mode === 'program') return
      if (response?.chat) message(update.message, 'error')
      else announce(update.message, response?.pos)
      view.invalidate()
      return
    }
    if (update.type === 'snapshot') {
      view.setState(update)
      $('start-program').hidden = !update.cpu || !update.demo
      const removed = (item: Item | undefined) => item && !(item in names) && !update.catalogue.some(chip => chip.id === item)
      if (slots.some(removed)) {
        slots = slots.map(item => removed(item) ? undefined : item)
        switchSlot(selected)
      }
      if (response?.chip) {
        endSelection()
        message('Chip aggiunto all’inventario.')
        play()
      }
      if (response?.circuit) view.draft = undefined
      if (mode === 'items') renderCatalogue()
      enter.disabled = false
    } else if (view.state) {
      Object.assign(view.state, { debug: update.debug, effective: update.effective, tick: update.tick, running: update.running, rate: update.rate })
      view.apply(update.values, update.lever)
    }
    if (response?.chat) message(response.chat)
    renderState()
  }

  async function leaveWorld(lost = false) {
    const connection = room
    if (!worldId) return
    ide?.destroy()
    ide = undefined
    saveVisit(null)
    view.onFrame = preview = undefined
    visitChipId = undefined
    worldId = undefined
    room = undefined
    mode = 'home'
    document.exitPointerLock()
    dialog.close()
    start.hidden = $('hud').hidden = true
    view.clearInput()
    view.state = undefined
    view.chipSelection = view.draft = view.pinned = undefined
    responses.clear()
    chatLog.replaceChildren()
    chatNotice = hasEntered = false
    chipSubmit.disabled = false
    $('feedback').hidden = true
    if (!lost) await connection?.leave()
    onHome(lost ? 'Connessione interrotta. Riapri il mondo dalla lista.' : undefined)
  }

  enter.onclick = play
  $('start-program').onclick = program
  $('start-back').onclick = $('menu-home').onclick = () => { void leaveWorld() }
  $('resume').onclick = play
  $('inventory-done').onclick = play
  $('inventory').onclick = () => open('items')
  $('start-controls').onclick = () => open('guide', 'Comandi')
  function closeDialog() {
    if (mode !== 'guide') return play()
    mode = 'start'
    start.hidden = false
    dialog.close()
    $('start-controls').focus()
  }
  $('close').onclick = closeDialog
  $('back').onclick = play
  form.onsubmit = e => {
    e.preventDefault()
    const region = view.chipRegion()
    if (!region || chipSubmit.disabled) return
    $('menu-error').hidden = true
    chipSubmit.disabled = true
    send({ type: 'create-chip', region, name: nameField.value }, { chip: true })
  }

  portForm.onsubmit = e => {
    e.preventDefault()
    if (portId) send({ type: 'rename-port', id: portId, name: portField.value })
    play()
  }

  function endSelection() {
    if (!view.chipSelection) return
    view.chipSelection = undefined
    view.free = false
    view.invalidate()
  }

  dialog.addEventListener('cancel', e => {
    e.preventDefault()
    if (chipSubmit.disabled) return
    if (mode === 'guide' || mode === 'bus') { closeDialog(); return }
    if (mode === 'menu' && !$('controls').hidden) {
      selectTab(false)
      $('game-tab').focus()
      return
    }
    if (mode === 'chip' && view.chipSelection) {
      endSelection()
      play()
    } else if (mode === 'items' || mode === 'port') open('menu')
  })
  document.addEventListener('pointerlockchange', () => {
    view.clearInput()
    view.invalidate()
    if (view.locked) {
      hasEntered = true
      document.body.classList.add('locked')
    } else {
      document.body.classList.remove('locked')
      if (mode === 'play' && hasEntered) {
        endSelection()
        open('menu')
      }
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

  function changeLayer(delta: number) {
    if (!view.chipSelection && !view.placeableItem) return
    const base = view.free ? view.layer : Math.round(view.pose.foot[1])
    view.layer = Math.max(0, base + delta)
    view.free = true
    view.invalidate()
  }

  canvas.addEventListener('wheel', e => {
    if (!active() || e.ctrlKey || e.metaKey) return
    e.preventDefault()
    if (!editable() || !e.deltaY) return
    if (view.free) changeLayer(-Math.sign(e.deltaY))
    else if (!view.chipSelection) switchSlot(selected + Math.sign(e.deltaY))
  }, { passive: false })

  window.addEventListener('keydown', e => {
    const code = e.code
    if (mode === 'chat') {
      if (code === 'Tab') {
        e.preventDefault()
        complete(e.shiftKey)
      }
      if (code === 'Escape') {
        e.preventDefault()
        chatNotice = false
        play()
      }
      return
    }
    if (!e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey &&
      (code === 'KeyT' || e.key === '/') && active()) {
      e.preventDefault()
      openChat(e.key === '/' ? '/' : '')
      return
    }
    if (editable() && code === 'KeyE' && !e.repeat &&
      (mode === 'items' || (mode === 'menu' && !$('menu').hidden) || (active() && !view.chipSelection))) {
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
    if (code === 'KeyL' && !e.repeat && view.state?.cpu && !view.chipSelection) {
      void program()
      return
    }
    if (!e.repeat && code === 'KeyP') {
      if (!view.hasPorts) announce('Il circuito non ha ingressi o uscite.')
      else { showPorts = !showPorts; renderPorts() }
      return
    }
    if (!view.state?.debug && !inspecting() && showPorts && inputs.length && ['ArrowDown','ArrowUp','Enter'].includes(code)) {
      e.preventDefault()
      if (code === 'Enter' && !e.repeat) {
        const b = inputs[cursor]
        if ((b.width ?? 1) > 1) configure(b)
        else send({ type: 'toggle', id:b.id })
      } else if (code !== 'Enter') {
        cursor = (cursor + (code === 'ArrowDown' ? 1 : -1) + inputs.length) % inputs.length
        renderPorts()
        readings.get(inputs[cursor])?.scrollIntoView({ block:'nearest' })
      }
      return
    }
    if (!e.repeat && code === 'KeyV') { view.overview(); return }
    if (!e.repeat && code === 'KeyI' && !view.chipSelection) {
      view.refresh()
      const block = aimedBlock()
      if (block?.kind.startsWith('chip-')) send({ type: 'inspect', id: block.id })
      else announce('Punta un chip.')
      return
    }
    if (code === 'KeyC' && !e.repeat && !view.chipSelection) { view.cycle(); return }
    if (inspecting()) {
      if (code === 'KeyO' && !e.repeat) send({ type: 'inspect' })
      if (code !== 'Escape') return
    }
    if (view.state?.debug && code !== 'Escape') return
    if (visitChipId && code !== 'Escape' && code !== 'KeyQ') return
    if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === '+' || e.key === '-')) {
      e.preventDefault()
      changeLayer(e.key === '+' ? 1 : -1)
      return
    }
    if (e.repeat) return
    if (view.chipSelection && !['Escape', 'KeyX', 'KeyG'].includes(code)) return
    if (/^Digit[1-8]$/.test(code)) {
      switchSlot(Number(code.at(-1)) - 1)
      return
    }
    const aim = code === 'KeyQ' || code === 'KeyF' ? view.refresh() : view.aim
    switch (code) {
      case 'Escape':
        e.preventDefault()
        if (view.chipSelection) { endSelection(); chatNotice = false; renderChat() }
        else open('menu')
        break
      case 'KeyR': view.rotation = turn(view.rotation + 1); break
      case 'KeyF':
        if (aim?.cell) {
          const block = aim.cell.block
          if (!view.valid({ ...block, rotation: turn(block.rotation + 1) }, block.id))
            announce('L’impronta è occupata.', aim.point)
          else send({ type: 'rotate', id: block.id }, { pos: aim.point })
        }
        break
      case 'KeyB':
        if (view.item === 'lever' || view.item === 'lamp' || view.item === 'splitter') configure()
        break
      case 'KeyQ': {
        const block = aimedPort()
        if (block?.kind !== 'lever') announce('Punta una leva.', aim?.point)
        else if ((block.width ?? 1) > 1) configure(block)
        else send({ type: 'toggle', id: block.id })
        break
      }
      case 'KeyX':
        if (view.chipSelection) endSelection()
        else view.draft = view.pinned = undefined
        break
      case 'KeyG':
        if (view.free) view.free = false
        else changeLayer(0)
        break
      default: return
    }
    view.invalidate()
  })

  canvas.addEventListener('contextmenu', e => e.preventDefault())
  canvas.addEventListener('mousedown', e => {
    if (!active()) {
      if ((mode === 'start' || mode === 'chat') && e.button === 0) play()
      return
    }
    if (inspecting() || view.state?.debug) return
    const aim = view.refresh()
    const input = aimedPort()
    if (!view.draft && !view.chipSelection && e.button === 2 && !e.shiftKey && input?.kind === 'lever' && (input.width ?? 1) > 1) {
      configure(input)
      return
    }
    if (visitChipId) return
    if (!aim) return
    const selection = view.chipSelection
    if (selection) {
      const corner = view.corner(aim)
      if (e.button === 0 && corner) {
        if (selection.first) selection.last = corner
        else selection.first = corner
        view.invalidate()
      }
      if (e.button === 2 && selection.first && (selection.last || corner)) {
        selection.last ??= corner
        const [min, max] = view.chipRegion()!
        const included = [...view.state!.layout.blocks.values()].filter(({ pos }) =>
          pos.every((value, i) => value >= min[i] && value <= max[i]))
        if (!included.length) {
          selection.last = undefined
          announce('Includi almeno un componente nella selezione.')
          return
        }
        const inputs = included.filter(block => block.kind === 'lever').length
        const outputs = included.filter(block => block.kind === 'lamp').length
        const [w,,d] = dimensions(inputs,outputs)
        setText($('chip-ports'), `${inputs} ${inputs === 1 ? 'ingresso' : 'ingressi'} · ${outputs} ${outputs === 1 ? 'uscita' : 'uscite'} · ${w}×${d} blocchi`)
        nameField.value = ''
        open('chip')
      }
      return
    }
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
      const { id, ...placement } = block
      send({ type: 'place', placement }, { pos: block.pos })
    }
  })
  view.onAim = renderAim

  window.addEventListener('pagehide', () => {
    if (worldId) saveVisit({ worldId, chipId: visitChipId, pose: view.pose })
  })

  return (entry: WorldEntry) => {
    const { world } = entry
    const connection = 'room' in entry ? entry.room : undefined
    visitChipId = 'chipId' in entry ? entry.chipId : undefined
    const visit = currentVisit()
    const restoring = visit?.worldId === world.id && visit.chipId === visitChipId
    worldId = world.id
    room = connection
    mode = 'start'
    cursor = 0
    showPorts = !!visitChipId
    slots = visitChipId ? [] : [...defaultSlots]
    $('visit-label').hidden = !visitChipId
    view.pose = (restoring && visit.pose) || view.spawn()
    saveVisit({ worldId, chipId: visitChipId, pose: view.pose })
    view.rotation = 0
    view.free = false
    view.syncCamera()
    if (visitChipId) view.item = undefined
    else switchSlot(1)
    enter.disabled = true
    $('start-program').hidden = true
    setText(enter, restoring ? 'Riprendi' : visitChipId ? 'Inizia visita' : 'Entra nel mondo')
    setText($('world-title'), world.name)
    $('hud').hidden = start.hidden = false
    renderChat()
    if ('chipId' in entry) {
      preview = startVisit(entry, receive)
      view.onFrame = preview.frame
      enter.disabled = false
      renderState()
      return
    }
    entry.room.onMessage('update', payload => { if (room === connection) receive(unpackUpdate(payload)) })
    entry.room.onLeave(() => { if (room === connection) void leaveWorld(true) })
    entry.room.send('sync')
  }
}
