# Assembly della CPU a 32 bit

Il programma parte dall'indirizzo 0. Ogni istruzione occupa una delle 512 parole. Scrivi un'istruzione per riga, separa gli operandi con virgole e termina con `HALT`. Il programma seguente legge e somma gli interi in ingresso. Con `12, 0, -5, 9` stampa `16`, con input vuoto stampa `0`.

```asm
  LDI R0, 0
loop:
  IN R1
  JEOF end      ; lo zero è un dato valido
  ADD R0, R0, R1
  JMP loop
end:
  OUT R0
  HALT
```

Le etichette terminano con `:` e valgono l'indirizzo della prossima istruzione. Iniziano con una lettera ASCII o `_` e proseguono con lettere, cifre o `_`. Le etichette distinguono maiuscole e minuscole. I registri e i nomi delle istruzioni le ignorano. I commenti iniziano con `;`, `#` o `//`.

| Forma | Significato |
|---|---|
| `NOP`, `HALT` | Avanza o arresta |
| `LDI R0, 42`, `LUI R1, 0xCAFE` | Carica una costante di 16 bit nella metà bassa o alta e azzera l'altra. Accetta anche `0b101` o un'etichetta |
| `ADD R0, R1, R2` | Scrive in R0 il risultato di R1 + R2. Stessa forma per SUB, AND, OR e XOR |
| `MOV R0, R1` | Copia R1 in R0. Stessa forma per NOT, SHL, SHR e SAR. Gli shift spostano di un bit |
| `LOAD R0, [R1]`, `STORE [R1], R0` | Legge in R0 o scrive R0 alla parola di RAM indicata da R1. Parentesi facoltative |
| `CMP R0, R1` | Imposta i flag di R0 − R1 |
| `JMP loop` | Salta a un'etichetta o un indirizzo da 0 a 511. Stessa forma per JZ, JNZ, JLT, JLTU e JEOF |
| `JR R0` | Salta all'indirizzo in R0 |
| `IN R1`, `OUT R1` | Legge o stampa una parola. JEOF verifica se l'ultimo IN ha raggiunto la fine del flusso |

I registri sono R0…R7. Tutti ammettono scritture. Le operazioni producono risultati a 32 bit, quindi per ottenere −1 puoi scrivere `LDI R0, 0` seguito da `NOT R0, R0`. La [tabella della CPU](isa.md) descrive i bit di ogni campo, i flag e i salti condizionali.

Da TypeScript, `assemble(source)` in `src/program/assembler.ts` restituisce `{ assembly, words, lines, sourceLines }`. Le parole sono interi senza segno. Per un indirizzo `pc`, `lines[pc]` indica la riga dell'assembly e `sourceLines[pc]` la riga del sorgente, contando da 1. In assembly coincidono. Il limite del sorgente è 65.536 unità UTF-16. Un errore di compilazione espone la riga in `CompileError.line`.
