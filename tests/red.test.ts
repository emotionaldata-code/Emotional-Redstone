import decimal from '../examples/decimal.red?raw'
import wide from '../examples/wide.red?raw'
import { beforeAll, describe, expect, it } from 'vitest'
import type { Lab } from '../src/lab'
import { assemble, CompileError } from '../src/program/assembler'
import { CLOCK_PERIOD } from '../src/program/hardware'
import { compileRed, redExample } from '../src/program/red'
import { Runtime } from '../src/program/runtime'
// @ts-expect-error Use the real public circuit, including its 4096-word data RAM.
import { assemble as cpu } from '../scripts/cpu.mjs'

describe('Compilatore Red', () => {
  it('associa PC, riga di assembly e sorgente senza generare un secondo eseguibile', () => {
    const { words, lines, sourceLines, assembly } = compileRed(redExample)
    expect(assemble(assembly).words).toEqual(words)
    expect(lines).toHaveLength(words.length)
    expect(sourceLines).toHaveLength(words.length)
    const pc = sourceLines.indexOf(6)
    expect(assembly.split('\n')[lines[pc] - 1]).toContain('ADD')
    expect(words[pc] >>> 26).toBe(8)
  })

  it.each([
    'let a =', 'let a = missing', 'let a = 1 let a = 2', 'let a[0]', 'let a[4097]',
    'let a = 4294967296', 'let a = "incompleta', 'let a = 0 print(a[0])',
    'let a[1] print(a)', 'read(1)', 'print()', 'eof(2)', 'len(1)', 'ltu(1)', 'unknown()', 'main()',
    'continue', 'break', 'print(1' + '+1'.repeat(5000) + ')', 'while true {'.repeat(200),
    'print(' + '('.repeat(5000) + ')', 'print(42)'.repeat(513)
  ])('segnala la riga dell’errore #%#', bad => {
    expect(() => compileRed('fn main() {\n' + bad + '\n}')).toThrow(/^Riga 2 /)
  })

  it.each(['', 'fn main(n) {}', 'fn main() {} fn main() {}', 'fn main() { f() } fn f(a) {}',
    'fn main() {} fn f(a, a) {}', 'fn main() {} fn read() {}', ' '.repeat(65537)])('rifiuta il sorgente #%#', source => {
    expect(() => compileRed(source)).toThrow(CompileError)
  })
})

describe('Programmi Red sulla CPU a NAND', () => {
  let lab: Lab
  beforeAll(() => { lab = cpu(true).lab }, 30_000)

  function run(source: string, input: number[] = [], expected = 'halted') {
    const code = compileRed(source)
    const rt = new Runtime(lab, code.words, input)
    rt.resume()
    rt.advance(2 * CLOCK_PERIOD * 3000)
    const state = rt.state()
    expect(state.status).toBe(expected)
    return state.output
  }

  it('legge fino a EOF, anche con flusso vuoto e zeri', () => {
    expect(run(redExample, [12, 0, -5, 9])).toEqual([16])
    expect(run(redExample)).toEqual([0])
  })

  it('somma un flusso più lungo della RAM sulla CPU completa', () => {
    const input = Array.from({ length: 4097 }, (_, i) => i - 1024)
    const rt = new Runtime(lab, compileRed(redExample).words, input)
    rt.resume()
    rt.advance(2 * CLOCK_PERIOD * 17000)
    expect(rt.state()).toMatchObject({ status: 'halted', consumed: input.length, output: [4195328] })
  }, 30_000)

  it('converte testo decimale e interi con segno con la libreria Red documentata', () => {
    for (const text of ['  -0042\n', '0', '-2147483648', '+2147483647']) {
      const result = run(decimal, Array.from(text, c => c.codePointAt(0)!))
      expect(String.fromCodePoint(...result)).toBe(String(Number(text)))
    }
  }, 30_000)

  it('propaga riporto e prestito fra le due parole del programma a 64 bit', () => {
    expect(run(wide, [1, 0x80000000, 0, 0xffffffff])).toEqual([2, 2147483647, 0, -2147483647])
    expect(run(wide, [-1, -1, 0, 1])).toEqual([0, 0, -1, -2])
    expect(run(wide, [0, 0, 0, 1])).toEqual([0, 1, -1, -1])
  })

  it('preserva le variabili nelle chiamate annidate, ricorsive e con più di tre parametri', () => {
    expect(run(`
      fn fact(n) {
        if n <= 1 { return 1 }
        return n * fact(n - 1)
      }
      fn f(a, b, c, d) { return d - a + b - c }
      fn main() {
        let n = 5
        let a = 4
        let b = 3
        let c = 2
        print(f(a, fact(n), b, c))
        print(a + b + c + n)
      }
    `)).toEqual([115, 14])
  })

  it('inizializza e indicizza gli array, elabora caratteri Unicode e distingue gli ambiti', () => {
    expect(run(`fn main() {
      let x[4]
      let y = [2, 4, 6]
      let s = "A💻"
      let i = 0
      while i < len(y) {
        x[i+1] = y[i] + 1
        i = i + 1
        if i == 2 { continue }
        print(x[i])
      }
      if x[0] { print(99) } else { let z = 'A' print(s[0] == z) }
      let z = len(s)
      print(s[z-1])
    }`)).toEqual([3, 7, 1, 0x1f4bb])
  })

  it('rispetta la precedenza, il cortocircuito e l’ordine degli effetti', () => {
    expect(run(`fn main() {
      print(0 && read())
      print(true || read())
      print(read() - read())
      print(1 + 3 << 2)
      print((2 + 3) + ((read() + 4) << 2))
      print(-4 >> 1)
      print(-2 >>> 1)
      print(0xffffffff + 1)
      print((0x80000000 < 1) && !(2 >= 3))
      print((read() == 0) && eof())
    }`, [5, 9, 3])).toEqual([0, 1, -4, 16, 33, -2, 2147483647, 0, 1, 1])
  })

  it('calcola prodotto, quoziente e resto anche al limite del complemento a due', () => {
    const source = 'fn main() { let x = read() let y = read() print(x*y) print(x/y) print(x%y) }'
    for (const [x, y] of [[45, 7], [45, -7], [-45, 7], [-45, -7], [0, -1], [-2147483648, -1], [1, -2147483648]])
      expect(run(source, [x, y])).toEqual([Math.imul(x, y), (x / y) | 0, (x % y) | 0])
  }, 30_000)

  it.each(['let a[2] print(a[-1])', 'let a[2] a[2] = 9', 'print(5 / 0)', 'print(3 % 0)'])(
    'segnala errore hardware prima di produrre output per %s', operation => {
      expect(run('fn main() { ' + operation + ' print(99) }', [], 'fault')).toEqual([])
    })

  it('blocca una chiamata se la somma dei frame supera la RAM', () => {
    const source = 'fn main() { let n = 2 print(large(n)) } fn large(n) { let a[4095] return n }'
    expect(run(source, [], 'fault')).toEqual([])
  })
})
