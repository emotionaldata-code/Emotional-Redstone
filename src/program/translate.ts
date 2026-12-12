import { assemble } from './assembler'
import { compileRed } from './red'

export type Source = { language: 'red' | 'assembly'; source: string }

export type ProgramFile = Source & { name: string; input: string; text: boolean }

export function translate({ language, source }: Source) {
  return language === 'red' ? compileRed(source) : assemble(source)
}
