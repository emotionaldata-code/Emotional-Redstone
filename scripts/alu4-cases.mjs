const bit = (n, i) => (n >> i) & 1
const signed = n => n < 8 ? n : n - 16
const result = n => ({ R: n & 15 })

function table(fields, evaluate) {
  const widths = fields.map(name => ({ A: 4, B: 4, R: 4, Op: 3 })[name] ?? 1)
  const length = 2 ** widths.reduce((a, b) => a + b)
  return Array.from({ length }, (_, n) => {
    const inputs = {}
    const args = fields.map((name, i) => {
      const width = widths[i]
      const value = n & ((1 << width) - 1)
      n >>= width
      inputs[name] = value
      return value
    })
    return { inputs, expect: evaluate(...args) }
  })
}

function alu(a, b, op, cascade, cin, in0, in3) {
  const carryIn = cascade ? cin : op & 1
  const calculate = (x, y) => op === 0 ? x + y + carryIn : x - y - (1 - carryIn)
  const arithmetic = calculate(a, b)
  const exact = calculate(signed(a), signed(b))
  const values = [arithmetic, arithmetic, a & b, a | b, a ^ b, ~a, (a << 1) | in0, (a >> 1) | (in3 << 3)]
  const r = values[op] & 15
  const carries = [+(arithmetic > 15), +(arithmetic >= 0), 0, 0, 0, 0, bit(a, 3), bit(a, 0)]
  return {
    ...result(r), Zero: +(r === 0), Negativo: bit(r, 3), Carry: carries[op],
    Overflow: +(op < 2 && (exact < -8 || exact > 7))
  }
}

export function casesFor(name) {
  switch (name) {
    case 'ADD SUB 4 bit':
      return table(['A', 'B', 'SUB', 'Cin'], (a, b, sub, cin) => {
        const sum = a + (sub ? 15 - b : b) + cin
        return { ...result(sum), Cout: bit(sum, 4) }
      })
    case 'MUX 4 bit': return table(['A', 'B', 'SelezionaB'], (a, b, select) => result(select ? b : a))
    case 'AND 4 bit': return table(['A', 'B'], (a, b) => result(a & b))
    case 'OR 4 bit': return table(['A', 'B'], (a, b) => result(a | b))
    case 'XOR 4 bit': return table(['A', 'B'], (a, b) => result(a ^ b))
    case 'NOT 4 bit': return table(['A'], a => result(~a))
    case 'SHIFTER 4 bit':
      return table(['A', 'Destra', 'In0', 'In3'], (a, right, in0, in3) => ({
        ...result(right ? (a >> 1) + 8 * in3 : 2 * a + in0),
        Uscente: bit(a, right ? 0 : 3)
      }))
    case 'FLAGS 4 bit':
      return table(['R', 'A3', 'B3', 'SUB', 'Aritmetica', 'Riporto'], (r, a, b, sub, enabled, carry) => ({
        Zero: +(r === 0), Negativo: bit(r, 3), Carry: carry,
        Overflow: +(enabled && a === (b ^ sub) && a !== bit(r, 3))
      }))
    case 'COMPARATORE 4 bit':
      return table(['A', 'B', 'ConSegno'], (a, b, useSign) => {
        const x = useSign ? signed(a) : a
        const y = useSign ? signed(b) : b
        return { Minore: +(x < y), Uguale: +(x === y), Maggiore: +(x > y) }
      })
    case 'ALU 4 bit': return table(['A', 'B', 'Op', 'Cascata', 'Cin', 'In0', 'In3'], alu)
    default: throw Error('Chip sconosciuto ' + name)
  }
}

export const adders = () => table(['A','B','Cin'], (a,b,cin) => ({ S:(a+b+cin)&15, Cout:(a+b+cin)>>4 }))
