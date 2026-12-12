import { CompileError, sourceLimit } from './assembler'

type Token = { text: string, line: number }
export type Expr = Token & (
  | { kind: 'number', value: number }
  | { kind: 'name', index?: Expr }
  | { kind: 'call', args: Expr[] }
  | { kind: 'op', left?: Expr, right: Expr }
)
export type Statement = Token & (
  | { kind: 'let', size?: number, values: Expr[] }
  | { kind: 'set', index?: Expr, value: Expr }
  | { kind: 'expr' | 'return', value: Expr }
  | { kind: 'break' | 'continue' }
  | { kind: 'while' | 'if', test: Expr, body: Statement[], other: Statement[] }
)
export type Func = Token & { args: Token[], body: Statement[], end: number }

const precedence = ['||', '&&', '|', '^', '&', '== !=', '< <= > >=', '<< >> >>>', '+ -', '* / %']
const priority = new Map(precedence.flatMap((ops, i) => ops.split(' ').map(op => [op, i + 1] as const)))
const keywords = ['if', 'else', 'while', 'break', 'continue', 'let', 'return', 'fn', 'true', 'false']
const identifier = /^[a-z_]\w*$/i
const integer = /^(?:\d+|0x[\da-f]+|0b[01]+)$/i

function tokens(source: string) {
  if (source.length > sourceLimit) throw new CompileError(1, 'Sorgente troppo lungo.')
  const pattern = /\n|[^\S\n]+|\/\/[^\n]*|"([^"\\\n]|\\.)*"|'([^'\\\n]|\\.)*'|\w+|>>>|<<|>>|<=|>=|==|!=|&&|\|\||./g
  const result: Token[] = []
  let line = 1
  for (const [text] of source.matchAll(pattern)) {
    if (text === '\n') line++
    else if (!text.startsWith('//') && text.trim()) result.push({ text, line })
  }
  result.push({ text: '', line })
  return result
}

function characters(token: Token) {
  const { text, line } = token
  try {
    const string: string = JSON.parse(text.startsWith('"') ? text : '"' + text.slice(1, -1).replaceAll('"', '\\"') + '"')
    return Array.from(string, c => ({ ...token, kind: 'number' as const, value: c.codePointAt(0)! }))
  } catch {
    throw new CompileError(line, 'Stringa o sequenza di escape non valida.')
  }
}

export function parse(source: string): Func[] {
  const list = tokens(source)
  let i = 0
  const peek = () => list[i]
  function eat(s: string) {
    if (peek().text !== s) return false
    i++
    return true
  }
  function need(s: string) {
    if (!eat(s)) throw new CompileError(peek().line, `Atteso "${s}".`)
  }
  function name() {
    const t = peek()
    if (!identifier.test(t.text) || keywords.includes(t.text)) throw new CompileError(t.line, 'Atteso un nome.')
    i++
    return t
  }
  function comma<T>(read: () => T, end: string) {
    const items: T[] = []
    if (!eat(end)) {
      do items.push(read())
      while (eat(','))
      need(end)
    }
    return items
  }
  function depthCheck(depth: number) {
    if (depth > 64) throw new CompileError(peek().line, 'Troppi livelli di annidamento.')
  }

  function expr(depth: number, min = 1): Expr {
    depthCheck(depth)
    const t = peek(), { text, line } = t
    if (!text || text === '}' || text === ';')
      throw new CompileError(list[i - 1].line, 'Manca un’espressione.')
    let left: Expr
    if (eat('(')) {
      left = expr(depth + 1)
      need(')')
    } else if (eat('!') || eat('~') || eat('-') || eat('+')) {
      left = { ...t, kind: 'op', right: expr(depth + 1, 11) }
    } else if (integer.test(text) || text === 'true' || text === 'false') {
      i++
      const value = text === 'true' ? 1 : text === 'false' ? 0 : Number(text)
      if (value > 0xffffffff) throw new CompileError(line, 'Numero oltre i 32 bit.')
      left = { ...t, kind: 'number', value }
    } else if (text.startsWith("'")) {
      i++
      const chars = characters(t)
      if (chars.length !== 1) throw new CompileError(line, 'Atteso un solo carattere.')
      left = chars[0]
    } else {
      name()
      if (eat('(')) left = { ...t, kind: 'call', args: comma(() => expr(depth + 1), ')') }
      else {
        const index = eat('[') ? expr(depth + 1) : undefined
        if (index) need(']')
        left = { ...t, kind: 'name', index }
      }
    }
    while ((priority.get(peek().text) ?? 0) >= min) {
      const op = list[i++]
      depthCheck(++depth)
      left = { ...op, kind: 'op', left, right: expr(depth, priority.get(op.text)! + 1) }
    }
    return left
  }

  function statement(depth: number): Statement {
    const t = peek()
    if (eat('if') || eat('while')) {
      const test = expr(depth), body = block(depth + 1)
      const other = t.text === 'if' && eat('else') ? block(depth + 1) : []
      return { ...t, kind: t.text as 'while' | 'if', test, body, other }
    }
    if (eat('continue') || eat('break')) return { ...t, kind: t.text as 'break' | 'continue' }
    if (eat('return')) return { ...t, kind: 'return', value: expr(depth) }
    if (eat('let')) {
      const id = name()
      if (eat('[')) {
        const size = peek()
        if (!integer.test(size.text)) throw new CompileError(size.line, 'Attesa una dimensione costante.')
        i++
        need(']')
        return { ...id, kind: 'let', size: Number(size.text), values: [] }
      }
      need('=')
      if (eat('[') || peek().text.startsWith('"')) {
        const values = list[i - 1].text === '[' ? comma(() => expr(depth), ']') : characters(list[i++])
        return { ...id, kind: 'let', size: values.length, values }
      }
      return { ...id, kind: 'let', values: [expr(depth)] }
    }
    const value = expr(depth)
    if (value.kind === 'name' && eat('=')) return { ...value, kind: 'set', value: expr(depth) }
    if (value.kind === 'call') return { ...t, kind: 'expr', value }
    throw new CompileError(t.line, 'Attesa una chiamata o un’assegnazione.')
  }

  function block(depth: number) {
    depthCheck(depth)
    need('{')
    const body: Statement[] = []
    while (!eat('}')) {
      if (!peek().text) throw new CompileError(peek().line, 'Manca "}".')
      body.push(statement(depth))
      eat(';')
    }
    return body
  }

  const functions: Func[] = []
  while (peek().text) {
    need('fn')
    const id = name()
    need('(')
    functions.push({ ...id, args: comma(name, ')'), body: block(0), end: list[i - 1].line })
  }
  return functions
}
