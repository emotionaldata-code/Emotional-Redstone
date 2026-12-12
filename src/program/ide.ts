/// <reference types="vite/client" />
import decimal from '../../examples/decimal.red?raw'
import wide from '../../examples/wide.red?raw'
import { api } from '../lobby'
import { rates, type Action, type Update } from '../session'
import { assemblyExample, CompileError, programSize, type Program } from './assembler'
import { pane, type Pane } from './pane'
import { redExample } from './red'
import { translate, type ProgramFile } from './translate'
import type { DebugState } from './runtime'
import './ide.css'

const html = `
<header>
  <strong><i></i> CPU 32 bit</strong>
  <select id="files" aria-label="Apri programma"></select>
  <input id="filename" aria-label="Nome programma" maxlength="48" placeholder="Nome programma">
  <button id="save">Salva</button>
  <button id="remove" title="Elimina il programma salvato">Elimina</button>
  <button id="world">Mondo <kbd>Esc</kbd></button>
</header>
<nav>
  <button id="run" class="primary" title="Esegui dall’inizio (Ctrl + Invio)">▶ Esegui</button>
  <button id="load">Carica</button>
  <button id="pause">Continua</button>
  <button id="instruction">Istruzione</button>
  <button id="cycle">Ciclo</button>
  <button id="tick">Tick</button>
  <button id="stop" title="Ripristina il circuito originale">Termina debug</button>
  <select id="speed" aria-label="Velocità"></select><span id="tps"></span>
</nav>
<div class="tabs">
  <button data-tab="red">Red</button>
  <button data-tab="assembly">Assembly</button>
  <button data-tab="machine">Machine Code</button>
  <button data-tab="all">Affianca</button>
  <span id="usage"></span>
</div>
<main class="panes">
  <section><h3>Red <small>Sorgente</small></h3><div id="red" aria-label="Red"></div></section>
  <section><h3>Assembly <small id="generated">Generato</small></h3><div id="assembly" aria-label="Assembly"></div></section>
  <section><h3>Machine Code <small>PC · HEX · BIN</small></h3><div id="machine" aria-label="Machine Code"></div></section>
</main>
<footer><span id="status"></span><span id="notice" role="status"></span></footer>
<div class="console">
  <section><h3>Input <select id="format-io" aria-label="Formato console"><option>Numeri</option><option>Testo</option></select>
    <button id="import">Importa</button><input id="file" type="file" hidden></h3>
    <textarea id="stdin" aria-label="Input" spellcheck="false" maxlength="524288"></textarea></section>
  <section><h3>Output <small id="consumed"></small></h3><pre id="stdout"></pre></section>
  <section><h3>Registri <small id="flags"></small></h3><div id="registers" class="cells"></div></section>
  <section><h3>RAM <input id="address" type="number" min="0" max="4080" value="0" aria-label="Indirizzo RAM">
    <button id="prev" aria-label="Pagina precedente">‹</button><button id="next" aria-label="Pagina successiva">›</button></h3>
    <div id="memory" class="cells"></div></section>
</div>`

type Saved = ProgramFile & { id: string; version: number }
const example: ProgramFile = { name: 'Somma', language: 'red', source: redExample, input: '12 0 -5 9', text: false }
const templates: Record<string, ProgramFile> = {
  red: { ...example, name: '', input: '', source: 'fn main() {\n  print(42)\n}' },
  assembly: { ...example, language: 'assembly', name: '', input: '', source: 'HALT' },
  sum: example,
  decimal: { ...example, name: 'Testo decimale', source: decimal, text: true, input: '-0042' },
  wide: { ...example, name: 'Somma e differenza 64 bit', source: wide, input: '1 0x80000000 0 0xffffffff' },
  asmSum: { ...example, language: 'assembly', source: assemblyExample }
}
const status = { running: 'In esecuzione', paused: 'In pausa', breakpoint: 'Breakpoint', halted: 'Terminato', fault: 'Errore CPU', limit: 'Limite raggiunto' }
const hex = (n: number) => '0x' + (n >>> 0).toString(16).padStart(8, '0').toUpperCase()
const machine = (n: number) => hex(n) + '  ' + n.toString(2).padStart(32, '0').match(/.{8}/g)!.join(' ')

function parseInput(input: string, text: boolean) {
  const values = text ? Array.from(input, c => c.codePointAt(0)!) : input.split(/[\s,]+/).filter(Boolean).map(s => {
    const n = Number(s)
    if (!/^(?:-?\d+|0x[\da-f]+|0b[01]+)$/i.test(s) || n < -2147483648 || n > 0xffffffff)
      throw Error('Intero a 32 bit non valido · ' + s.slice(0, 20))
    return n
  })
  if (values.length > 65536) throw Error('Massimo 65.536 valori in ingresso.')
  return values
}

export function createIde(send: (action: Action) => void, close: () => void, demo?: ProgramFile) {
  const dialog = document.createElement('dialog')
  dialog.id = 'ide'
  dialog.setAttribute('aria-label', 'Programma la CPU')
  dialog.innerHTML = html
  document.body.append(dialog)
  const elements = new Map(Array.from(dialog.querySelectorAll<HTMLElement>('[id]'), node => [node.id, node]))
  const el = <T extends HTMLElement = HTMLButtonElement>(id: string) => elements.get(id) as T
  const files = el<HTMLSelectElement>('files'), filename = el<HTMLInputElement>('filename')
  const stdin = el<HTMLTextAreaElement>('stdin'), format = el<HTMLSelectElement>('format-io')
  const speed = el<HTMLSelectElement>('speed'), address = el<HTMLInputElement>('address')
  const notice = (text: string, error = false) => {
    el('notice').textContent = text
    el('notice').classList.toggle('error', error)
  }
  const fail = (error: unknown) => notice((error as Error).message, true)
  let program: Program | undefined
  let debug: DebugState | undefined
  let saved: Saved[] = [], current: Saved | undefined
  let dirty = false, loading = false
  let selected = 'sum'
  let pc = -1, breaks: number[] = [], output: number[] = []
  let source: Pane, assembly: Pane
  const red = pane(el('red'), compile, (n, stop) => select(program?.sourceLines.indexOf(n), stop))
  const binary = pane(el('machine'), undefined, (n, stop) => select(n - 1, stop))

  function select(index: number | undefined, stop: boolean) {
    if (index === undefined || index < 0 || !program || index >= program.words.length) return
    if (stop) {
      breaks = breaks.includes(index) ? breaks.filter(x => x !== index) : [...breaks, index]
      if (debug?.status === 'running') send({ type: 'debug', op: 'continue', breakpoints: breaks })
    }
    pc = index
    mark()
  }
  function mark() {
    if (!program) return
    if (source === red) red.mark(program.sourceLines[pc], breaks.map(i => program!.sourceLines[i]))
    assembly.mark(program.lines[pc], breaks.map(i => program!.lines[i]))
    binary.mark(pc + 1, breaks.map(i => i + 1))
  }
  function stop() {
    if (debug || loading) send({ type: 'debug', op: 'stop' })
  }
  function changed() {
    dirty = true
    el('save').textContent = 'Salva •'
  }
  function compile() {
    stop()
    changed()
    breaks = []
    pc = -1
    try {
      program = translate({ language: source === red ? 'red' : 'assembly', source: source.value })
      if (source === red) assembly.replace(program.assembly)
      pc = program.sourceLines.indexOf(source.line)
      binary.replace(program.words.map(machine).join('\n'))
      el('usage').textContent = program.words.length + ' / ' + programSize + ' parole'
      notice('Clic sul numero di riga per un breakpoint')
      mark()
    } catch (error) {
      program = undefined
      binary.replace('')
      if (source === red) assembly.replace('')
      el('usage').textContent = ''
      if (error instanceof CompileError) source.mark(error.line, [], true)
      fail(error)
    }
    render()
  }

  function tabs(id: string) {
    for (const button of dialog.querySelectorAll<HTMLButtonElement>('[data-tab]')) {
      const tab = button.dataset.tab!
      button.hidden = tab === 'red' && source !== red
      button.setAttribute('aria-pressed', String(tab === id))
      if (tab !== 'all') el(tab).parentElement!.hidden = button.hidden || (id !== 'all' && tab !== id)
      button.onclick = () => tabs(tab)
    }
    mark()
  }
  function list() {
    files.replaceChildren(...(demo ? [new Option(demo.name, 'demo')] : []),
      new Option('Nuovo · Red', 'red'), new Option('Nuovo · Assembly', 'assembly'),
      new Option('Somma · Red', 'sum'), new Option('Somma · Assembly', 'asmSum'),
      new Option(templates.decimal.name, 'decimal'), new Option(templates.wide.name, 'wide'),
      ...saved.map(f => new Option(f.name, f.id)))
    files.value = selected
    el('remove').disabled = !current
    el('save').textContent = dirty ? 'Salva •' : 'Salva'
  }
  function open(id: string) {
    selected = id
    current = saved.find(f => f.id === id)
    const file = id === 'demo' && demo ? demo : current ?? templates[id]
    const generated = file.language === 'red'
    el('generated').textContent = generated ? 'Generato' : 'Sorgente'
    assembly?.destroy()
    assembly = pane(el('assembly'), generated ? undefined : compile, (n, stop) => select(program?.lines.indexOf(n), stop))
    source = generated ? red : assembly
    filename.value = file.name
    stdin.value = file.input
    format.selectedIndex = +file.text
    source.replace(file.source)
    compile()
    tabs(innerWidth < 920 ? file.language : 'all')
    dirty = false
    el('stdout').textContent = ''
    list()
  }
  files.onchange = () => {
    if (dirty && !confirm('Scartare le modifiche non salvate?')) { files.value = selected; return }
    open(files.value)
  }
  filename.oninput = changed
  stdin.oninput = format.onchange = () => { changed(); stop() }
  el('save').onclick = async () => {
    if (!filename.value.trim()) { filename.focus(); return notice('Scegli un nome.', true) }
    const body: ProgramFile = { language: source === red ? 'red' : 'assembly', name: filename.value.trim(), source: source.value, input: stdin.value, text: !!format.selectedIndex }
    files.disabled = el('save').disabled = el('remove').disabled = true
    try {
      const file = await api<Saved>(current ? '/programs/' + current.id : '/programs', 'POST',
        current ? { ...body, version: current.version } : body)
      saved = [file, ...saved.filter(f => f.id !== file.id)]
      current = file
      selected = file.id
      dirty = body.name !== filename.value.trim() || body.source !== source.value || body.input !== stdin.value || body.text !== !!format.selectedIndex
      list()
      notice('Salvato · ' + file.name)
    } catch (error) { fail(error) }
    finally { files.disabled = el('save').disabled = false; el('remove').disabled = !current }
  }
  el('remove').onclick = async () => {
    if (!current || !confirm('Eliminare ' + current.name + '?')) return
    files.disabled = el('save').disabled = el('remove').disabled = true
    try {
      await api('/programs/' + current.id + '/delete', 'POST', { version: current.version })
      saved = saved.filter(f => f.id !== current!.id)
      open(demo ? 'demo' : 'sum')
    } catch (error) { fail(error) }
    finally { files.disabled = el('save').disabled = false; el('remove').disabled = !current }
  }
  const file = el<HTMLInputElement>('file')
  el('import').onclick = () => file.click()
  file.onchange = async () => {
    const first = file.files?.[0]
    if (!first) return
    file.value = ''
    if (first.size > stdin.maxLength) return notice('File troppo grande.', true)
    stdin.value = await first.text()
    changed()
    stop()
  }

  function load(run: boolean) {
    if (!program || loading) return
    try {
      const input = parseInput(stdin.value, !!format.selectedIndex)
      loading = true
      output = []
      el('stdout').textContent = ''
      notice('Caricamento…')
      render()
      send({ type: 'load', words: program.words, input, breakpoints: breaks, run })
    } catch (error) { loading = false; fail(error) }
  }
  for (const [mode, rate] of Object.entries(rates)) speed.add(new Option(mode, String(rate)))
  speed.onchange = () => send({ type: 'rate', rate: +speed.value })
  el('run').onclick = () => load(true)
  el('load').onclick = () => load(false)
  el('stop').onclick = stop
  el('pause').onclick = () => send({ type: 'debug', op: debug?.status === 'running' ? 'pause' : 'continue', breakpoints: breaks })
  for (const op of ['tick', 'cycle', 'instruction'] as const) el(op).onclick = () => send({ type: 'debug', op })
  function ram(delta = 0) {
    const ramStart = Math.max(0, Math.min(4080, Math.floor(+address.value + delta)))
    address.value = String(ramStart)
    if (debug) send({ type: 'debug', op: 'ram', ramStart })
  }
  address.onchange = () => ram()
  el('prev').onclick = () => ram(-16)
  el('next').onclick = () => ram(16)
  el('world').onclick = close
  dialog.oncancel = e => { e.preventDefault(); close() }
  dialog.onkeydown = e => {
    if (!e.metaKey && !e.ctrlKey) return
    if (e.key === 'Enter') { e.preventDefault(); load(true) }
    if (e.code === 'KeyS') { e.preventDefault(); el('save').click() }
  }
  function cells(id: string, words: number[] | undefined, label: (i: number) => string) {
    const root = el(id)
    for (let i = 0; i < (id === 'memory' ? 16 : 8); i++) {
      if (!root.children[i]) root.insertAdjacentHTML('beforeend', '<span><b></b><samp></samp></span>')
      const cell = root.children[i] as HTMLElement
      const value = words?.[i]
      const text = value === undefined ? '—' : String(value)
      const key = label(i)
      if (cell.firstChild!.textContent !== key) cell.firstChild!.textContent = key
      if (cell.lastChild!.textContent !== text) {
        cell.lastChild!.textContent = text
        cell.title = value === undefined ? '' : text + ' · ' + hex(value)
      }
    }
  }
  function render() {
    const running = debug?.status === 'running'
    const finished = !debug || debug.status === 'halted' || debug.status === 'fault'
    el('run').disabled = el('load').disabled = !program || loading
    el('load').textContent = debug ? 'Reset' : 'Carica'
    el('pause').textContent = running ? 'Pausa' : 'Continua'
    el('pause').disabled = finished || loading
    el('stop').disabled = !debug || loading
    for (const op of ['tick','cycle','instruction']) el(op).disabled = running || finished || loading
    for (const id of ['address','prev','next']) el(id).disabled = !debug
    el('status').textContent = debug ? status[debug.status] + '  ·  PC ' + debug.pc + '  ·  ' +
      (finished ? '' : (debug.phase === 'execute' ? 'Esecuzione' : 'Lettura') + '  ·  ') + 'IR ' + hex(debug.ir) + '  ·  ' + debug.instructions + ' istr.' : 'Pronto'
    el('flags').textContent = debug ? Object.entries(debug.flags).map(([k, v]) => (k === 'eof' ? 'EOF' : k[0].toUpperCase()) + +v).join('  ') : ''
    el('consumed').textContent = debug ? debug.consumed + ' letti' : ''
    cells('registers', debug?.registers, i => 'R' + i)
    cells('memory', debug?.ram, i => String((debug?.ramStart ?? 0) + i))
    if (debug && document.activeElement !== address) address.value = String(debug.ramStart)
    mark()
  }
  let lastRender = 0
  function update(state: Update) {
    if (state.type === 'error') { loading = false; fail(Error(state.message)); render(); return }
    if (state.type === 'snapshot' && loading) {
      loading = false
      notice('Clic sul numero di riga per un breakpoint')
    }
    if (speed.value !== String(state.rate)) {
      if (speed.options.length > 4) speed.remove(4)
      if (!Object.values<number>(rates).includes(state.rate)) speed.add(new Option(String(state.rate), String(state.rate)))
      speed.value = String(state.rate)
    }
    const tps = state.effective.toLocaleString('it-IT') + ' tick/s'
    if (el('tps').textContent !== tps) el('tps').textContent = tps
    if (!state.debug && !debug) return
    debug = state.debug
    pc = debug?.pc ?? -1
    if (debug?.output.length) {
      output = output.concat(debug.output).slice(-1024)
      const values = output
      const text = format.selectedIndex ? values.map(n => n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '�').join('') : values.join('\n')
      const out = el('stdout')
      out.textContent = (debug.outputStart + debug.output.length > values.length ? '…\n' : '') + text
      out.scrollTop = out.scrollHeight
    }
    if (!dialog.open || (debug?.status === 'running' && state.request === undefined && performance.now() - lastRender < 65)) return
    lastRender = performance.now()
    render()
  }
  open(demo ? 'demo' : 'sum')
  api<Saved[]>('/programs').then(data => { saved = data; list() }).catch(fail)
  return {
    show() { dialog.showModal(); render(); source.focus() },
    hide() { dialog.close() },
    update,
    destroy() { [red, assembly, binary].forEach(p => p.destroy()); dialog.remove() }
  }
}
