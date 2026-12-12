export type Bus = number[]
export type Word = number | string
export type Format = 'DEC' | 'HEX' | 'BIN' | 'LED'

export function widthOf(n = 1) {
  if (!Number.isInteger(n) || n < 1 || n > 64) throw Error('Larghezza da 1 a 64 bit.')
  return n
}

export function parseWord(value: Word, width: number) {
  if (typeof value === 'number' ? !Number.isSafeInteger(value) : !/^(?:-?\d{1,20}|0x[\da-f]{1,16}|0b[01]{1,64})$/i.test(value))
    throw Error('Usa un intero, 0x… o 0b…')
  const n = BigInt(value)
  if (n < -(1n << BigInt(width - 1)) || n >= (1n << BigInt(width))) throw Error('Valore fuori dai ' + width + ' bit.')
  return BigInt.asUintN(width, n)
}

export function readBus(nets: Bus, values: Uint8Array) {
  let n = 0n
  for (let i = nets.length - 1; i >= 0; i--) n = n * 2n + BigInt(values[nets[i]])
  return n
}

export const jsonWord = (n: bigint): Word => n <= Number.MAX_SAFE_INTEGER ? Number(n) : n.toString()

export function display(n: bigint, width: number, format: Format = 'DEC', signed = false) {
  if (format === 'DEC') return String(signed ? BigInt.asIntN(width, n) : n)
  if (format === 'HEX') return '0x' + n.toString(16).toUpperCase().padStart(Math.ceil(width / 4), '0')
  const bits = n.toString(2).padStart(width, '0')
  return format === 'LED' ? bits.replaceAll('1', '●').replaceAll('0', '·') : bits
}
