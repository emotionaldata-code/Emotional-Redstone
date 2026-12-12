import { describe, expect, it } from 'vitest'
import { assemble, assemblyExample, CompileError, programSize, sourceLimit } from '../src/program/assembler'

describe('Assembler della CPU', () => {
  it('riproduce il programma di docs/isa e conserva le righe originali', () => {
    const source = `; conto alla rovescia
      ldi r0, 5
      LDI R1, 0b1   // passo
      ciclo: sub r0, r0, r1
      jnz ciclo

      OUT R0 # zero
      HALT`
    const program = assemble(source)
    expect(program.words).toEqual([0x0c000005, 0x0c800001, 0x24020000, 0x68000002, 0x4c000000, 0x04000000])
    expect(program.assembly).toBe(source)
    expect(program.lines).toEqual([2, 3, 4, 5, 7, 8])
    expect(program.sourceLines).toEqual(program.lines)
  })

  it('risolve riferimenti avanti e indietro anche in LDI', () => {
    expect(assemble(assemblyExample).words).toEqual([0x0c000000, 0x48800000, 0x78000005, 0x20020000,
      0x60000001, 0x4c000000, 0x04000000])
    expect(assemble('LDI R7, fine\nfine: JR R7').words).toEqual([0x0f800001, 0x74700000])
  })

  it('codifica i campi delle 26 istruzioni, incluso STORE indirizzo, dato', () => {
    const code = [
      'NOP', 'HALT', 'MOV R1,R2', 'LDI R1,65535', 'LUI R1,0xFFFF', 'CMP R2,R3', 'SAR R1,R2',
      ...['ADD', 'SUB', 'AND', 'OR', 'XOR'].map(op => op + ' R1,R2,R3'),
      'NOT R1,R2', 'SHL R1,R2', 'SHR R1,R2', 'LOAD R1,[R2]', 'STORE [R2],R3', 'IN R1', 'OUT R2',
      'JMP 511', 'JZ 511', 'JNZ 511', 'JLT 511', 'JLTU 511', 'JR R2', 'JEOF 511'
    ]
    const words = assemble(code.join('\n')).words
    expect(words.map(n => n >>> 26)).toEqual([0, 1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17,
      18, 19, 24, 25, 26, 27, 28, 29, 30])
    expect(words.map(n => n & 0x3ffffff)).toEqual([0, 0, 0xa00000, 0x80ffff, 0x80ffff, 0x260000, 0xa00000,
      ...Array(5).fill(0xa60000), ...Array(4).fill(0xa00000), 0x260000, 0x800000, 0x200000,
      ...Array(5).fill(511), 0x200000, 511])
  })

  it.each(['a: HALT', 'NOPE', 'JMP missing', 'JMP 512', 'LDI R8, 1', 'LDI R7, -1', 'LUI R0, 65536',
    'ADD R1 R2 R3', 'STORE R0, [R1]', 'IN R0,', 'LDI R0, 1.5', 'LDI R1,', 'JR [R1]'])('rifiuta %s', invalid => {
    expect(() => assemble('a: NOP\n\n' + invalid)).toThrow(/^Riga 3 /)
  })

  it('rispetta la capacità della memoria e il limite sorgente', () => {
    const source = 'NOP\n'.repeat(programSize)
    expect(assemble(source).words).toHaveLength(programSize)
    for (const bad of [source + 'HALT', ';'.repeat(sourceLimit + 1), '# vuoto'])
      expect(() => assemble(bad)).toThrow(CompileError)
  })
})
