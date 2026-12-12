import { PROGRAM_MEMORY } from '../src/program/hardware.ts'
import { commands } from './control.mjs'
import { board, boards } from './circuits.mjs'

board('MUX 16 bit','A:16 B:16 S','R:16', ({ split, join, gate }) => {
  const parts = [4,4,4,4], b = split('B',...parts), inv = gate('NOT','S')
  return [join(split('A',...parts).map((a,i) => gate('MUX 4 linee',a,b[i],'S',inv)),parts)]
})

export function assemble(full) {
  const probes = new Map()
  const name = 'CPU 32 bit'
  const lab = board(name,'Abilita Reset Programma Indirizzo:16 Codice:32 Scrivi In:32 Disponibile FineInput RicevitorePronto',
    'PC:16 Istruzione:32 Out:32 ConfermaIN ConfermaOUT Attesa Fermo Errore', ({at,use,gate,split,join,label}) => {
      const positions = {
        clock:[3,-12], pc:[3,-9], program:[11,-9], ir:[15,-9], dec:[18,-10],
        bank:[18,1], alu:[26,0], ram:[26,5], io:[26,10], result:[38,4],
        branch:[30,-10], cu:[34,-15]
      }
      function unit(id, kind, ...sources) {
        const { chip } = boards.get(kind)
        const pins = use(kind,...sources)
        chip.ports.slice(chip.inputs).forEach(({name},i) => {
          const key = id+'.'+name
          probes.set(key,pins[i])
          label(key,pins[i])
        })
        return at(pins[0],...positions[id])
      }
      unit('clock','CLOCK 2 fasi','Abilita')
      unit('pc','PC 16 bit','target','cu.IncrementaPC','cu.SaltaPC','cu.ResetPC','cu.PreparaPC','cu.AvanzaPC')
      const addr = at(gate('MUX 16 bit','pc.Q','Indirizzo','Programma'),7,-9)
      unit('program',PROGRAM_MEMORY,addr,'Codice','Programma','Scrivi')
      unit('ir','Instruction Register','program.Q','cu.CaricaIR')
      unit('dec','Instruction Decoder 32 bit','ir.Q')
      unit('bank','Banco 8 registri','result.Q','dec.SrcA','dec.SrcB','dec.Dest','cu.CaricaBanco')
      unit('alu','ALU 32 bit','bank.A','bank.B','dec.Op','dec.SAR')
      const flags = join(['alu.Zero','alu.Negativo','alu.Carry','alu.Overflow'])
      at(flags,26,-4)
      const pending = at(gate('Registro 4 bit',flags,'cu.Campiona'),30,-3)
      const active = at(gate('Registro 4 bit',pending,'cu.CaricaFlag'),33,-3)
      const jumps = ['JMP','JZ','JNZ','JLT','JLTU','JR','JEOF']
      const watched = [...jumps,'LOAD','STORE','IN','OUT','SAR']
      const parts = []
      const indices = []
      let skip = 0
      for (const cmd of commands) {
        if (!watched.includes(cmd)) { skip++; continue }
        if (skip) parts.push(skip)
        skip = 0
        indices.push([parts.length,cmd])
        parts.push(1)
      }
      if (skip) parts.push(skip)
      const lines = split('dec.Comandi',...parts)
      at(lines[0],22,-12)
      for (const [i,cmd] of indices) {
        label('dec.'+cmd,lines[i])
        probes.set('dec.'+cmd,lines[i])
      }
      const stored = split(active,1,1,1,1)
      at(stored[0],36,-3)
      unit('branch','Salti condizionali',...jumps.map(j => 'dec.'+j),...stored,'io.EOF')
      const [low] = split('bank.A',16,16)
      at(low,22,-3)
      label('target',at(gate('MUX 16 bit','dec.Imm',low,'branch.DaRegistro'),26,-10))
      unit('io','IO 32 bit','In','bank.A','Disponibile','FineInput','RicevitorePronto','cu.LeggiIN','cu.ScriviOUT','Reset')
      unit('cu','Control Unit','clock.Prepara','clock.Avanza','Reset','program.FuoriProgramma',
        'io.ProntoIN','io.ProntoOUT','branch.Jump','dec.Comandi')
      // Isolate both high-fanout RAM buses during non-memory instructions.
      const access = at(gate('OR','dec.LOAD','dec.STORE'),21,1)
      const location = at(gate('Registro 32 bit','bank.A',access),22,3)
      const data = at(gate('Registro 32 bit','bank.B','dec.STORE'),22,7)
      const [address] = full ? split(location,12,20) : split(location,4,28)
      at(address,24,4)
      unit('ram',full ? 'RAM 4096x32' : 'RAM 16x32',data,address,'cu.ScriviRAM')
      const [sel,io] = split('cu.Fonte',2,1)
      const choice = gate('MUX 4 a 1 32 bit','alu.R','bank.A','dec.Costante','ram.Q',sel)
      at(sel,30,0)
      at(choice,30,4)
      unit('result','Registro 32 bit',at(gate('MUX 32 bit',choice,'io.Dato',io),34,4),'cu.Campiona')
      return ['pc.Q','ir.Q','io.Out','io.ConfermaIN','io.ConfermaOUT','cu.Attesa','cu.Fermo','cu.Errore']
    })
  return { lab, probes }
}
