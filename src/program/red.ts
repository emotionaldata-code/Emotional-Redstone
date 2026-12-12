import { assemble, CompileError, programSize, type Program } from './assembler'
import { parse, type Expr, type Func, type Statement } from './parser'

export const redExample = `fn main() {
  let sum = 0
  while true {
    let n = read()
    if eof() { break }
    sum = sum + n
  }
  print(sum)
}`

type Local = { reg?: string, slot: number, size?: number }
type Loop = { start: string, end: string }
const binary = new Map(Object.entries({ '+': 'ADD', '-': 'SUB', '&': 'AND', '|': 'OR', '^': 'XOR' }))
const shift = new Map(Object.entries({ '<<': 'SHL', '>>': 'SAR', '>>>': 'SHR' }))
const builtin = new Map(Object.entries({ read: 0, print: 1, eof: 0, len: 1, ltu: 2 }))
const math = new Map(Object.entries({ '*': 'mul', '/': 'div', '%': 'mod' }))
const ramSize = 4096

export function compileRed(source: string): Program {
  const functions = new Map<string, Func>()
  for (const fn of parse(source)) {
    if (functions.has(fn.text) || builtin.has(fn.text)) throw new CompileError(fn.line, 'Funzione già definita ' + fn.text)
    functions.set(fn.text, fn)
  }
  const main = functions.get('main')
  if (!main || main.args.length) throw new CompileError(main?.line ?? 1, 'Serve fn main() senza argomenti.')

  const code: string[] = [], origin: number[] = []
  let serial = 0, count = 0, trap = 0, multiply = 0, divide = 0
  const label = (name: string) => name + '_' + serial++
  function emit(line: number, ...instructions: string[]) {
    for (const instruction of instructions) {
      const isLabel = instruction.endsWith(':')
      if (!isLabel && ++count > programSize) throw new CompileError(line, `Massimo ${programSize} istruzioni.`)
      code.push(isLabel ? instruction : '  ' + instruction)
      origin.push(line)
    }
  }

  // R0 result, R1…R3 locals, R4/R5 scratch, R6 return address, R7 frame base.
  function compile(fn: Func) {
    const locals = new Map<string, Local>()
    let regs = 0, sp = 0, max = 0
    function reserve(n: number, line: number) {
      sp += n
      max = Math.max(max, sp)
      if (max > ramSize) throw new CompileError(line, 'La funzione supera le 4096 parole di RAM.')
      return sp - n
    }
    function declare(text: string, line: number, local: Local) {
      if (locals.has(text)) throw new CompileError(line, 'Variabile duplicata ' + text)
      locals.set(text, local)
    }
    function lookup(text: string, line: number, array: boolean) {
      const local = locals.get(text)
      if (!local) throw new CompileError(line, 'Variabile sconosciuta ' + text)
      if (array !== !!local.size) throw new CompileError(line, array ? 'Atteso un array.' : 'Manca l’indice di ' + text)
      return local
    }

    function address(line: number, slot: number, index?: string) {
      if (slot) emit(line, `LDI R5, ${slot}`, 'ADD R5, R7, R5')
      const base = slot ? 'R5' : 'R7'
      if (!index) return base
      emit(line, `ADD R5, ${base}, ${index}`)
      return 'R5'
    }
    function element(line: number, local: Local, index: string) {
      const valid = label('valid')
      trap ||= line
      emit(line, `LDI R5, ${local.size}`, `CMP ${index}, R5`, 'JLTU ' + valid, 'JMP fault', valid + ':')
      return address(line, local.slot, index)
    }
    const load = (line: number, dst: string, slot: number) => emit(line, `LOAD ${dst}, [${address(line, slot)}]`)
    const save = (line: number, slot: number, src: string) => emit(line, `STORE [${address(line, slot)}], ${src}`)
    function move(line: number, dst: string, src: string) {
      if (dst !== src) emit(line, `MOV ${dst}, ${src}`)
      return dst
    }

    // Only R0 is volatile across subexpressions. Reuse an existing local whenever possible.
    function pair(left: Expr, right: Expr) {
      const a = value(left)
      if (a !== 'R0') return [a, value(right)]
      if (right.kind === 'number' || right.kind === 'name' && !right.index) return [a, value(right, 'R4')]
      const slot = reserve(1, left.line)
      save(left.line, slot, a)
      move(right.line, 'R4', value(right))
      load(left.line, 'R0', slot)
      sp = slot
      return ['R0', 'R4']
    }

    function call(line: number, target: string, args: Expr[]) {
      const start = sp, saved = Array.from({ length: regs }, (_, i) => 'R' + (i + 1))
      if (fn !== main) saved.push('R6')
      for (const r of saved) save(line, reserve(1, line), r)
      const frame = sp
      reserve(args.length, line)
      args.forEach((arg, i) => save(arg.line, frame + i, value(arg)))
      const ret = label('return')
      if (frame) emit(line, `LDI R5, ${frame}`, 'ADD R7, R7, R5')
      emit(line, 'LDI R6, ' + ret, 'JMP ' + target, ret + ':')
      if (frame) emit(line, `LDI R5, ${frame}`, 'SUB R7, R7, R5')
      saved.forEach((r, i) => load(line, r, start + i))
      sp = start
    }

    function value(e: Expr, dst?: string): string {
      const { line, text } = e, out = dst ?? 'R0'
      if (e.kind === 'number') {
        const hi = e.value >>> 16, lo = e.value & 65535
        if (!hi) emit(line, `LDI ${out}, ${lo}`)
        else {
          emit(line, `LUI ${out}, ${hi}`)
          if (lo) emit(line, `LDI R5, ${lo}`, `OR ${out}, ${out}, R5`)
        }
      } else if (e.kind === 'name') {
        const local = lookup(text, line, !!e.index)
        if (e.index) emit(line, `LOAD ${out}, [${element(line, local, value(e.index))}]`)
        else if (local.reg) return dst ? move(line, dst, local.reg) : local.reg
        else load(line, out, local.slot)
      } else if (e.kind === 'call' && text !== 'eof' && text !== 'ltu') {
        const n = builtin.get(text) ?? functions.get(text)?.args.length
        if (n === undefined || text === 'main') throw new CompileError(line, 'Funzione non chiamabile ' + text)
        if (e.args.length !== n) throw new CompileError(line, `${text} richiede ${n} argomenti.`)
        const arg = e.args[0]
        if (text === 'read') emit(line, 'IN ' + out)
        else if (text === 'print') {
          const reg = value(arg)
          emit(line, 'OUT ' + reg)
          return dst ? move(line, dst, reg) : reg
        } else if (text === 'len') {
          if (arg.kind !== 'name' || arg.index) throw new CompileError(line, 'len richiede un array.')
          emit(line, `LDI ${out}, ${lookup(arg.text, line, true).size}`)
        } else {
          call(line, 'fn_' + text, e.args)
          move(line, out, 'R0')
        }
      } else if (e.kind === 'op' && !e.left && text !== '!') {
        const reg = value(e.right)
        if (text === '-') emit(line, 'LDI R5, 0', `SUB ${out}, R5, ${reg}`)
        else if (text === '~') emit(line, `NOT ${out}, ${reg}`)
        else move(line, out, reg)
      } else if (e.kind === 'op' && e.left && binary.has(text)) {
        const [a, b] = pair(e.left, e.right)
        emit(line, `${binary.get(text)} ${out}, ${a}, ${b}`)
      } else if (e.kind === 'op' && e.left && math.has(text)) {
        if (text === '*') multiply ||= line
        else divide ||= line
        call(line, math.get(text)!, [e.left, e.right])
        move(line, out, 'R0')
      } else if (e.kind === 'op' && e.left && shift.has(text)) {
        const op = shift.get(text)
        if (e.right.kind === 'number' && e.right.value === 1) emit(line, `${op} ${out}, ${value(e.left)}`)
        else {
          const [a, b] = pair(e.left, e.right)
          const loop = label('shift'), done = label('done')
          emit(line, 'LDI R5, 31', `AND R4, ${b}, R5`)
          move(line, out, a)
          emit(line, 'JZ ' + done, 'LDI R5, 1', loop + ':', `${op} ${out}, ${out}`, 'SUB R4, R4, R5', 'JNZ ' + loop, done + ':')
        }
      } else {
        const yes = label('true'), done = label('done')
        branch(e, true, yes)
        emit(line, `LDI ${out}, 0`, 'JMP ' + done, yes + ':', `LDI ${out}, 1`, done + ':')
      }
      return out
    }

    function branch(e: Expr, when: boolean, target: string) {
      const { line, text } = e
      if (e.kind === 'number') {
        if (!!e.value === when) emit(line, 'JMP ' + target)
        return
      }
      if (e.kind === 'op' && text === '!') return branch(e.right, !when, target)
      if (e.kind === 'op' && e.left && (text === '&&' || text === '||')) {
        const short = text === '||', end = label('short')
        branch(e.left, short, when === short ? target : end)
        branch(e.right, when, target)
        if (when !== short) emit(line, end + ':')
        return
      }
      let jump = 'JNZ'
      if (e.kind === 'call' && text === 'ltu') {
        if (e.args.length !== 2) throw new CompileError(line, 'ltu richiede 2 argomenti.')
        const [a, b] = pair(e.args[0], e.args[1])
        emit(line, `CMP ${a}, ${b}`)
        jump = 'JLTU'
      } else if (e.kind === 'call' && text === 'eof') {
        if (e.args.length) throw new CompileError(line, 'eof richiede 0 argomenti.')
        jump = 'JEOF'
      } else if (e.kind === 'op' && e.left && ['==', '!=', '<', '>', '<=', '>='].includes(text)) {
        const [a, b] = pair(e.left, e.right)
        emit(line, text === '>' || text === '<=' ? `CMP ${b}, ${a}` : `CMP ${a}, ${b}`)
        jump = text === '==' ? 'JZ' : text === '!=' ? 'JNZ' : 'JLT'
        if (text === '<=' || text === '>=') when = !when
      } else {
        const r = value(e)
        emit(line, 'LDI R5, 0', `CMP ${r}, R5`)
      }
      if (when) emit(line, jump + ' ' + target)
      else if (jump === 'JZ' || jump === 'JNZ') emit(line, (jump === 'JZ' ? 'JNZ ' : 'JZ ') + target)
      else {
        const skip = label('skip')
        emit(line, jump + ' ' + skip, 'JMP ' + target, skip + ':')
      }
    }

    function body(statements: Statement[], loop?: Loop) {
      const scope = new Set(locals.keys()), start = sp, firstReg = regs
      for (const s of statements) {
        const { line, text } = s
        switch (s.kind) {
          case 'let': {
            if (s.size !== undefined) {
              if (!s.size) throw new CompileError(line, 'L’array deve avere almeno una parola.')
              const slot = reserve(s.size, line)
              if (s.values.length) s.values.forEach((v, i) => save(line, slot + i, value(v)))
              else {
                const zero = label('clear')
                emit(line, 'LDI R0, 0', 'LDI R4, ' + s.size, zero + ':', 'LDI R5, 1', 'SUB R4, R4, R5')
                emit(line, `STORE [${address(line, slot, 'R4')}], R0`, 'CMP R4, R0', 'JNZ ' + zero)
              }
              declare(text, line, { size: s.size, slot })
            } else if (regs < 3) {
              const reg = 'R' + (regs + 1)
              value(s.values[0], reg)
              regs++
              declare(text, line, { reg, slot: -1 })
            } else {
              const slot = reserve(1, line)
              save(line, slot, value(s.values[0]))
              declare(text, line, { slot })
            }
            break
          }
          case 'set': {
            const local = lookup(text, line, !!s.index)
            if (s.index) {
              const [index, v] = pair(s.index, s.value)
              emit(line, `STORE [${element(line, local, index)}], ${v}`)
            } else if (local.reg) value(s.value, local.reg)
            else save(line, local.slot, value(s.value))
            break
          }
          case 'expr': value(s.value); break
          case 'return':
            value(s.value, 'R0')
            emit(line, fn === main ? 'HALT' : 'JR R6')
            break
          case 'break': case 'continue':
            if (!loop) throw new CompileError(line, text + ' richiede un ciclo.')
            emit(line, 'JMP ' + (s.kind === 'break' ? loop.end : loop.start))
            break
          case 'while': {
            const start = label('while'), end = label('end')
            emit(line, start + ':')
            branch(s.test, false, end)
            body(s.body, { start, end })
            emit(line, 'JMP ' + start, end + ':')
            break
          }
          case 'if': {
            const action = s.body[0]?.kind
            if (loop && s.body.length === 1 && !s.other.length && (action === 'break' || action === 'continue')) {
              branch(s.test, true, action === 'break' ? loop.end : loop.start)
              break
            }
            const other = label('else'), end = label('end')
            branch(s.test, false, other)
            body(s.body, loop)
            if (s.other.length) emit(line, 'JMP ' + end)
            emit(line, other + ':')
            if (s.other.length) {
              body(s.other, loop)
              emit(line, end + ':')
            }
            break
          }
        }
      }
      for (const name of locals.keys()) if (!scope.has(name)) locals.delete(name)
      sp = start
      regs = firstReg
    }

    emit(fn.line, 'fn_' + fn.text + ':')
    const guard = code.length
    if (fn === main) emit(fn.line, 'LDI R7, 0')
    else {
      trap ||= fn.line
      // Fill the maximum safe frame base once all stack allocations are known.
      emit(fn.line, 'LDI R5, 0', 'CMP R5, R7', 'JLTU fault')
    }
    for (const arg of fn.args) {
      const slot = reserve(1, arg.line), reg = regs < 3 ? 'R' + ++regs : undefined
      if (reg) load(arg.line, reg, slot)
      declare(arg.text, arg.line, { slot, reg })
    }
    body(fn.body)
    if (fn !== main) code[guard] = '  LDI R5, ' + (ramSize - max)
    if (fn.body.at(-1)?.kind !== 'return') {
      if (fn === main) emit(fn.end, 'HALT')
      else emit(fn.end, 'LDI R0, 0', 'JR R6')
    }
  }

  compile(main)
  for (const fn of functions.values()) if (fn !== main) compile(fn)
  if (multiply) emit(multiply, ...mul)
  if (divide) {
    trap ||= divide
    emit(divide, ...divmod)
  }
  if (trap) emit(trap, 'fault:', 'LDI R5, ' + programSize, 'JR R5')
  const program = assemble(code.join('\n'))
  program.sourceLines = program.lines.map(n => origin[n - 1])
  return program
}

// Arithmetic subroutines run on the same NAND datapath as user functions.
const operands = ['LOAD R1, [R7]', 'LDI R5, 1', 'ADD R5, R7, R5', 'LOAD R2, [R5]']
const mul = [
  'mul:', ...operands, 'LDI R0, 0', 'LDI R4, 1',
  'mul_loop:', 'AND R3, R2, R4', 'JZ mul_next', 'ADD R0, R0, R1',
  'mul_next:', 'SHL R1, R1', 'SHR R2, R2', 'JNZ mul_loop', 'JR R6'
]

// R3 keeps the sign of the result in bit 31 and selects the remainder in bit 0.
const divmod = [
  'div:', ...operands, 'XOR R3, R1, R2', 'SHR R3, R3', 'SHL R3, R3', 'JMP absolute',
  'mod:', ...operands, 'LDI R4, 1', 'OR R3, R1, R4',
  'absolute:', 'LDI R0, 0', 'CMP R2, R0', 'JZ fault', 'JLT neg_b', 'JMP abs_a',
  'neg_b:', 'SUB R2, R0, R2', 'abs_a:', 'CMP R1, R0', 'JLT neg_a', 'JMP scale',
  'neg_a:', 'SUB R1, R0, R1', 'scale:', 'LDI R5, 1',
  'align:', 'CMP R2, R0', 'JLT divide', 'CMP R1, R2', 'JLTU divide',
  'SHL R2, R2', 'SHL R5, R5', 'JMP align',
  'divide:', 'CMP R1, R2', 'JLTU next_bit', 'SUB R1, R1, R2', 'OR R0, R0, R5',
  'next_bit:', 'SHR R2, R2', 'SHR R5, R5', 'JNZ divide',
  'LDI R4, 1', 'AND R4, R4, R3', 'JZ sign', 'MOV R0, R1',
  'sign:', 'LDI R4, 0', 'CMP R3, R4', 'JLT negate', 'JR R6',
  'negate:', 'SUB R0, R4, R0', 'JR R6'
]
