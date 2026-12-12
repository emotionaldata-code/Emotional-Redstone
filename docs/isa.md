# Istruzioni della CPU a 32 bit

Il PC conta parole. Un incremento passa all'istruzione successiva di 32 bit. Il bit 0 è il meno significativo. Gli otto registri generali sono tutti scrivibili, incluso R0.

La memoria programma contiene 512 istruzioni da 32 bit. Sono validi gli indirizzi da 0 a 511 inclusi. A partire da 512 la CPU segnala `FuoriProgramma` e impedisce la scrittura. La memoria dati rimane separata.

Per caricare un programma, stabilizza `Reset=1` con `Abilita=0`, abilita il clock per un ciclo e fermalo. Attiva `Programma`. Per ogni istruzione imposta `Indirizzo` e `Codice`, attendi la stabilizzazione e pulsa `Scrivi` da 0 a 1 e poi a 0, attendendo ogni volta la stabilizzazione. Disattiva `Programma` e `Reset`, poi avvia con `Abilita=1`. Termina il codice con HALT per evitare di eseguire parole residue.

## Codifica

| Bit | Campo | Collegamento |
|---|---|---|
| 31…26 | Opcode | Una sola uscita attiva tra i nomi delle istruzioni e `Illegale` |
| 25…23 | Dest | `Dest0…2` del banco |
| 22…20 | SrcA | `LeggiA0…2` del banco |
| 19…17 | SrcB | `LeggiB0…2` del banco |
| 16 | Riservato | Deve valere 0 |
| 15…0 | Imm | Costante senza segno o destinazione assoluta del salto |

Collega i 32 bit del registro istruzione a `D[32]` di `Instruction Decoder 32 bit`. Lascia a zero i campi inutilizzati. Il decoder ignora i campi operando superflui e segnala `Illegale` se il bit 16 è alto o se l'opcode manca dalla tabella.

Nella tabella A e B indicano i valori letti dai registri sorgente. Il risultato aritmetico è sempre ridotto a 32 bit.

| Opcode decimale | Istruzione | Effetto |
|---|---|---|
| 0 | NOP | Avanza senza scrivere dati |
| 1 | HALT | Ferma il PC sull'istruzione corrente |
| 2 | MOV | Dest riceve A |
| 3 | LDI | Dest riceve Imm con i 16 bit superiori a zero |
| 4 | LUI | Dest riceve Imm nei 16 bit superiori, con quelli inferiori a zero |
| 5 | CMP | Aggiorna i flag con A − B, lasciando intatti i registri |
| 6 | SAR | Dest riceve A spostato a destra di un bit, conservando il segno |
| 8…12 | ADD, SUB, AND, OR, XOR | Dest riceve il risultato di A op B |
| 13 | NOT | Dest riceve il complemento bit per bit di A |
| 14, 15 | SHL, SHR | Dest riceve A spostato a sinistra o destra di un bit, inserendo zero |
| 16 | LOAD | Dest riceve RAM[A] |
| 17 | STORE | RAM[A] riceve B |
| 18 | IN | Attende un dato o la fine del flusso, acquisisce la parola in Dest e aggiorna EOF |
| 19 | OUT | Attende il ricevitore e invia A |
| 24 | JMP | Salta a Imm |
| 25, 26 | JZ, JNZ | Salta a Imm se Zero vale rispettivamente 1 o 0 |
| 27 | JLT | Salta a Imm se Negativo è diverso da Overflow |
| 28 | JLTU | Salta a Imm se Carry vale 0 |
| 29 | JR | Salta all'indirizzo nei 16 bit inferiori di A |
| 30 | JEOF | Salta a Imm se l'ultima lettura ha indicato fine del flusso |

La RAM da 4.096 parole usa i 12 bit inferiori di A. Gli indirizzi superiori si ripetono modulo 4.096. Per formare una costante a 32 bit usa LUI e LDI in due registri, poi OR.

## Dal decoder al controllo

- Collega `Comandi[27]` al pin omonimo della Control Unit. Un bit per opcode valido in ordine crescente, seguito da `Illegale`. Collega `Op[3]` all'ALU e `SAR` a `EstendiSegno`. CMP seleziona la sottrazione.
- Collega i sette segnali di salto anche a `Salti condizionali`, insieme ai flag memorizzati e a `EOF`. Il chip produce `Jump` per il controllo e `DaRegistro` per selezionare la destinazione del PC fra `Imm[16]` e `A[15:0]`. Dopo CMP, JLT confronta numeri con segno e JLTU numeri senza segno. In sottrazione, Carry alto significa che non è servito un prestito.
- `Fonte[3]` seleziona il valore da campionare prima di scrivere nel banco. I codici 0, 1, 2, 3 e 4 selezionano rispettivamente ALU, A, `Costante[32]` del decoder, uscita RAM e ingresso esterno. Il decoder posiziona già la costante nella metà corretta per LDI e LUI.
- Collega `IncrementaPC`, `SaltaPC`, `ResetPC`, `PreparaPC` e `AvanzaPC` ai rispettivi ingressi del PC. Collega `FuoriProgramma` al controllo della capacità della memoria istruzioni. Il PC può indirizzare fino a 65.536 parole anche se la memoria installata è più piccola.

## Sequenza di un'istruzione

Il clock impiega 262 tick per ciclo. Un'istruzione ordinaria richiede due cicli, 524 tick in totale. Dal primo tick con `Abilita` a 1, `Prepara` resta alto dai tick 7 a 39 inclusi, `Avanza` da 139 a 169 inclusi. Al tick 262 entrambe le uscite sono basse e puoi campionare il risultato.

Ogni ciclo contiene un impulso di `Prepara`, una pausa, un impulso di `Avanza` e una seconda pausa. Non sovrapporre gli impulsi. Per iniziare porta `Reset` a 1 per un ciclo intero, poi rilascialo con entrambe le fasi basse. Il reset riporta il PC a zero e il controllo in lettura. Non cancella la RAM o il banco.

| Ciclo | Prepara | Avanza |
|---|---|---|
| Lettura | `CaricaIR` acquisisce la parola all'indirizzo del PC | `Esecuzione` passa a 1. Il PC resta fermo |
| Esecuzione | `Campiona` acquisisce risultato e flag in registri temporanei. `PreparaPC` memorizza il prossimo indirizzo | `CaricaBanco`, `CaricaFlag`, `ScriviRAM`, `LeggiIN` e `ScriviOUT` abilitano solo le destinazioni previste. `AvanzaPC` aggiorna il PC ed `Esecuzione` torna a 0 |

Il registro temporaneo del risultato impedisce che una scrittura su una sorgente ricalcoli il valore mentre il banco è aperto. Il registro permanente dei flag riceve quelli temporanei solo con `CaricaFlag`, per CMP, SAR e opcode 8…15.

Per IN e OUT, rendi stabile il dato e il segnale di disponibilità prima di Prepara. Mantienili fino al termine della conferma su Avanza. Se `ProntoIN` o `ProntoOUT` manca, `Attesa` resta alta e si ripete il ciclo di esecuzione senza scritture. La fine del flusso deve rendere pronto anche IN.

`Fermo` segnala HALT o un errore. Solo per istruzione illegale, comando assente o indirizzo fuori programma si accende anche `Errore`. Il PC rimane fermo. Esegui un ciclo di reset per ripartire.

## Esempio di codifica

| Indirizzo | Parola esadecimale | Istruzione |
|---|---|---|
| 0 | 0C000005 | LDI R0, 5 |
| 1 | 0C800001 | LDI R1, 1 |
| 2 | 24020000 | SUB R0, R0, R1 |
| 3 | 68000002 | JNZ 2 |
| 4 | 4C000000 | OUT R0 |
| 5 | 04000000 | HALT |

A CPU assemblata, il comportamento atteso è cinque sottrazioni, una sola uscita di valore zero e arresto con PC uguale a 5.
