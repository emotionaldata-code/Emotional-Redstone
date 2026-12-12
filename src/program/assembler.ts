import { PROGRAM_SIZE as programSize } from './hardware'

export { programSize }
export const sourceLimit = 65536
export const assemblyExample = `  LDI R0, 0
loop:
  IN R1
  JEOF end
  ADD R0, R0, R1
  JMP loop
end:
  OUT R0
  HALT`

/** Both maps use the PC as index and one-based editor lines as values. */
export type Program = { assembly: string, words: number[], lines: number[], sourceLines: number[] }

export class CompileError extends Error {
  constructor(readonly line: number, message: string) {
    super(`Riga ${line} · ${message}`)
  }
}

// D = destination, A/B = sources, M = address in A, I = immediate, J = jump target.
const isa: Record<string, [number, string]> = {
  NOP: [0, ''], HALT: [1, ''], MOV: [2, 'DA'], LDI: [3, 'DI'], LUI: [4, 'DI'],
  CMP: [5, 'AB'], SAR: [6, 'DA'], ADD: [8, 'DAB'], SUB: [9, 'DAB'], AND: [10, 'DAB'],
  OR: [11, 'DAB'], XOR: [12, 'DAB'], NOT: [13, 'DA'], SHL: [14, 'DA'], SHR: [15, 'DA'],
  LOAD: [16, 'DM'], STORE: [17, 'MB'], IN: [18, 'D'], OUT: [19, 'A'],
  JMP: [24, 'J'], JZ: [25, 'J'], JNZ: [26, 'J'], JLT: [27, 'J'], JLTU: [28, 'J'],
  JR: [29, 'A'], JEOF: [30, 'J']
}

export function assemble(source: string): Program {
  if (source.length > sourceLimit) throw new CompileError(1, 'Sorgente troppo lungo.')
  const labels = new Map<string, number>()
  const code: string[] = [], lines: number[] = []
  source.split('\n').forEach((raw, i) => {
    let text = raw.split(/;|#|\/\//, 1)[0].trim()
    const label = /^([a-z_]\w*):/i.exec(text)
    if (label) {
      if (labels.has(label[1])) throw new CompileError(i + 1, 'Etichetta duplicata ' + label[1])
      labels.set(label[1], code.length)
      text = text.slice(label[0].length).trim()
    }
    if (!text) return
    if (code.length === programSize) throw new CompileError(i + 1, `Massimo ${programSize} istruzioni.`)
    code.push(text)
    lines.push(i + 1)
  })
  if (!code.length) throw new CompileError(1, 'Manca un’istruzione.')

  const words = code.map((text, pc) => {
    const line = lines[pc]
    const op = text.split(/\s/, 1)[0].toUpperCase()
    if (!Object.hasOwn(isa, op)) throw new CompileError(line, 'Istruzione sconosciuta ' + op)
    const [opcode, format] = isa[op]
    const args = text.length === op.length ? [] : text.slice(op.length).split(',').map(s => s.trim())
    if (args.length !== format.length) throw new CompileError(line, `${op} richiede ${format.length} operandi.`)
    let word = opcode << 26
    args.forEach((arg, i) => {
      const field = format[i]
      if (field === 'I' || field === 'J') {
        const value = labels.get(arg) ?? (/^(?:\d+|0x[\da-f]+|0b[01]+)$/i.test(arg) ? Number(arg) : NaN)
        const max = field === 'J' ? programSize - 1 : 65535
        if (!(value <= max)) throw new CompileError(line, `Atteso un numero 0…${max} o un’etichetta definita (${arg}).`)
        word |= value
      } else {
        const reg = field === 'M' ? arg.replace(/^\[(R[0-7])\]$/i, '$1') : arg
        if (!/^R[0-7]$/i.test(reg)) throw new CompileError(line, `Atteso un registro R0…R7 (${arg}).`)
        word |= Number(reg[1]) << (field === 'D' ? 23 : field === 'B' ? 17 : 20)
      }
    })
    return word >>> 0
  })
  return { assembly: source, words, lines, sourceLines: lines }
}
