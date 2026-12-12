import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { bracketMatching, HighlightStyle, StreamLanguage, syntaxHighlighting } from '@codemirror/language'
import { EditorState, StateEffect, StateField, type Extension } from '@codemirror/state'
import { Decoration, EditorView, keymap, lineNumbers, type DecorationSet } from '@codemirror/view'
import { tags } from '@lezer/highlight'

const language = (red: boolean) => StreamLanguage.define({
  token(s) {
    if (s.eatSpace()) return null
    if (s.match(red ? /\/\/.*/ : /(?:;|#|\/\/).*/)) return 'comment'
    if (red) {
      if (s.match(/(?:fn|let|if|else|while|break|continue|return|true|false)\b/)) return 'keyword'
      if (s.match(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/)) return 'string'
      if (s.match(/[a-z_]\w*(?=\s*\()/i)) return 'variableName.special'
      if (s.match(/[a-z_]\w*/i)) return null
    }
    if (s.match(/(?:0x[\da-f]+|0b[01]+|\d+)/i)) return 'number'
    if (s.match(/R[0-7]\b/i)) return 'variableName.special'
    if (s.match(/\w+:/)) return 'labelName'
    if (s.match(/[A-Z]+\b/)) return 'keyword'
    if (s.match(/\w+/)) return null
    s.next()
    return null
  }
})
const colors = HighlightStyle.define([
  { tag: tags.keyword, color: '#ffac84' },
  { tag: tags.string, color: '#bce99c' },
  { tag: tags.number, color: '#e9da8c' },
  { tag: tags.special(tags.variableName), color: '#8fdad2' },
  { tag: tags.labelName, color: '#c6b1f1' },
  { tag: tags.comment, color: '#9da699', fontStyle: 'italic' }
])

const highlight = StateEffect.define<DecorationSet>()
const lines = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(highlight)) return effect.value
    return tr.docChanged ? Decoration.none : value
  },
  provide: f => EditorView.decorations.from(f)
})

export type Pane = ReturnType<typeof pane>

export function pane(parent: HTMLElement, changed: (() => void) | undefined, select: (line: number, stop: boolean) => void) {
  const extensions: Extension = [
    EditorView.theme({}, { dark: true }), lines, language(parent.id === 'red'), syntaxHighlighting(colors), bracketMatching(),
    EditorView.contentAttributes.of({ 'aria-label': parent.getAttribute('aria-label')! }),
    lineNumbers({
      formatNumber: n => parent.id === 'machine' ? String(n - 1).padStart(3, '0') : String(n),
      domEventHandlers: {
        mousedown(view, line) { select(view.state.doc.lineAt(line.from).number, true); return true }
      }
    }),
    changed ? [history(), keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab])]
      : [EditorState.readOnly.of(true), EditorView.editable.of(false)],
    EditorView.updateListener.of(update => {
      if (changed && update.docChanged) queueMicrotask(changed)
      else if (update.selectionSet && view.hasFocus)
        queueMicrotask(() => select(view.state.doc.lineAt(view.state.selection.main.head).number, false))
    }),
    EditorView.domEventHandlers({
      click(event, v) {
        const pos = v.posAtCoords({ x: event.clientX, y: event.clientY })
        if (pos !== null) select(v.state.doc.lineAt(pos).number, false)
      }
    })
  ]
  const view = new EditorView({ parent, extensions })
  let last = ''
  return {
    get line() { return view.state.doc.lineAt(view.state.selection.main.head).number },
    get value() { return view.state.doc.toString() },
    replace(text: string) {
      if (text === view.state.doc.toString()) return
      last = ''
      if (changed) view.setState(EditorState.create({ doc: text, extensions }))
      else view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } })
    },
    mark(active: number, breaks: number[], error = false) {
      const key = [active, error, ...breaks].join()
      if (key === last) return
      last = key
      const { doc } = view.state
      const marks = [...new Set([active, ...breaks])].filter(n => n && n <= doc.lines).map(n =>
        Decoration.line({ class: (n === active ? error ? 'invalid' : 'current' : '') +
          (breaks.includes(n) ? ' breakpoint' : '') }).range(doc.line(n).from))
      const effects: StateEffect<unknown>[] = [highlight.of(Decoration.set(marks, true))]
      if (active && active <= doc.lines && !view.hasFocus)
        effects.push(EditorView.scrollIntoView(doc.line(active).from, { y: 'nearest', yMargin: 36 }))
      view.dispatch({ effects })
    },
    focus: () => view.focus(),
    destroy: () => view.destroy()
  }
}
