# Roadmap della CPU a 32 bit

L'obiettivo è eseguire nel simulatore programmi scritti in un nostro linguaggio e risolvere problemi in stile Advent of Code. Il primo programma completo dovrà **leggere una sequenza di interi, sommarli, stampare il risultato e fermarsi**. Leggendo un numero alla volta potremo elaborare anche input più lunghi della RAM.

**Fasi 4.5–5 completate.** Il mondo pubblico `CPU 32 bit` esegue un programma precaricato che somma 7 e 5.

## Architettura di riferimento

Il processore legge le istruzioni da una memoria separata dai dati. Ogni mondo ha il nome del chip che contiene.

| Blocco | Obiettivo | Significato |
|---|---|---|
| Dati e ALU | 32 bit | Interi senza segno o con segno in complemento a due |
| Registri generali | 8 × 32 bit | Da `R0` a `R7`, selezionati con 3 bit |
| Program Counter (PC) | 16 bit | Fino a 65.536 indirizzi di istruzione |
| Memoria programma | Istruzioni da 32 bit | Un'istruzione per indirizzo, in una memoria separata dai dati. 512 istruzioni disponibili |
| RAM dati | 4.096 × 32 bit | 16 KiB, con 12 bit di indirizzo per parola |
| Controllo | Più fasi per istruzione | Una sola istruzione in esecuzione alla volta |
| Ingresso e uscita | Flussi di parole da 32 bit | Prima numeri, poi anche testo. La GPU resta fuori da questa roadmap |

Il bit 0 è sempre il meno significativo. Per estendere un chip, affiancare copie che lavorano su gruppi di bit distinti. Condividere i segnali di controllo e collegare i riporti dal gruppo meno significativo al più significativo.

## 0–2. Blocchi di base e ALU

- [x] NAND, NOT, AND, OR, XOR, multiplexer, decoder, half adder e full adder.
- [x] Latch D, registro a 4 bit, RAM 2×4 e program counter a due fasi.
- [x] Sommatore, sommatore/sottrattore, comparatore, shifter, quattro funzioni logiche, multiplexer e flag a 4 bit.
- [x] ALU a 4 bit componibile. Il primo blocco ha `Cascata=0`. Gli altri prendono il riporto precedente su `Cin` con `Cascata=1`. Per gli shift si collegano i bit adiacenti di A a `In0` e `In3`.

| Op | Operazione | Carry |
|---|---|---|
| 0 | A + B | Riporto |
| 1 | A − B | 1 se non serve prestito |
| 2, 3, 4, 5 | AND, OR, XOR, NOT di A | 0 |
| 6, 7 | Shift a sinistra o destra | Bit espulso |

## Fase 3 — Espansione

| # | Chip | Come usarlo |
|---|---|---|
| 8 | ALU 32 bit | A e B da 32 bit, Op da 3 bit. Op 7 con EstendiSegno attivo esegue SAR |
| 9 | Registro 32 bit | Imposta D e pulsa Carica per conservare la parola in Q |
| 10 | Banco 8 registri | LeggiA e LeggiB scelgono due registri in parallelo. Imposta D e Dest, poi pulsa Scrivi |
| 11 | PC 16 bit | Reset ha priorità su Jump, che carica D. Altrimenti Incrementa abilita il conteggio. Pulsa prima Prepara e poi Avanza |
| 12 | RAM 4096x32 | Imposta D e A, aspetta la stabilizzazione, pulsa Scrivi e leggi Q |

## Fase 4 — Esecuzione delle istruzioni

La [guida alle istruzioni](docs/isa.md) documenta i 26 opcode supportati e un programma di esempio.

| # | Chip | Funzione |
|---|---|---|
| 13 | CLOCK 2 fasi | Prepara e Avanza alternati, periodo di 262 tick |
| 14 | Memoria programma 512x32 | Contiene 512 parole e segnala FuoriProgramma oltre l’indirizzo 511 |
| 15 | Instruction Register | Acquisisce D con CaricaIR |
| 16 | Instruction Decoder 32 bit | Estrae operandi, costanti, operazione e segnali di comando |
| 17 | Control Unit | Coordina lettura, esecuzione e attese |
| 18 | Salti condizionali | Seleziona il prossimo indirizzo in base ai flag e alla fine dell’input |
| 19 | IO 32 bit | Gestisce dati, disponibilità e conferma di trasferimento |

## Fase 4.5 — Bus

- [x] Pin, ingressi, display e fili da 1 a 64 bit. Lo splitter separa e unisce sezioni senza ritardo. Ogni NAND resta fisica e introduce un tick.
- [x] Geometria compatta con due pin per lato per cella. Con al massimo due pin sul lato più affollato basta un blocco. Altrimenti la larghezza è due celle e la profondità è il numero di pin su quel lato diviso due, arrotondato in eccesso.

## Fase 4.6 — Ottimizzazione circuitale

| Blocco | NAND iniziali | NAND attuali |
|---|---:|---:|
| Latch D | 5 | 4 |
| Full adder | 15 | 9 |
| Adder 4 bit | 60 | 36 |
| MUX 4 bit | 32 | 13 |
| MUX 32 bit | 256 | 97 |
| ALU 32 bit | 2.946 | 1.774 |
| RAM 4096×32 | 1.794.703 | 940.846 |
| CPU con RAM completa | 1.812.881 | 1.064.918 |

Il sommatore riusa i prodotti intermedi delle XOR per il riporto. Il multiplexer condivide l’inversione del selettore fra tutte le linee. La RAM usa un solo selettore di scrittura per gruppo di banchi. I conteggi misurano il grafo compilato, i tempi di propagazione dipendono dall’operazione.

## Fase 4.7 — Architettura visuale

- [x] Il mondo RAM occupa 19×23 celle, inclusa la seconda fila delle impronte, con 37 collegamenti. Tre ingressi D, A, Scrivi e una sola uscita Q.
- [x] Il [mondo CPU](scripts/cpu.mjs) combina i circuiti in un’unica macchina. In visita premi Invio su Abilita. Al termine verifica PC 4, Out 12, Fermo 1 ed Errore 0.
- [x] Usa P per i pannelli, V per la vista d’insieme, I per entrare nel chip puntato e O per risalire. L’ispezione segue l’istanza in esecuzione.

### Riproducibilità

Segui il [README](README.md) per creare la libreria. Le prove lavorano sul grafo reale in memoria, senza modificare il database.

```sh
node --import tsx scripts/test-chips.mjs
node --import tsx scripts/verify-ram.mjs
node --import tsx scripts/test-cpu.mjs
node --import tsx scripts/test-cpu.mjs --full
```

Le prove verificano 38.116 casi sui chip, la scrittura e rilettura di 4.096 parole e tutte le 512 parole di programma, più tredici programmi con RAM piccola. La modalità completa prova dodici programmi con RAM 4096×32, incluso il passaggio fra gli indirizzi 2.047 e 2.048. La prova in streaming con RAM piccola somma 4.097 interi da −1.024 a 3.072, ottenendo 4.195.328.

## Fase 4.8 — Prestazioni

- [x] Frequenza effettiva in gioco, benchmark isolato tramite API e quattro profili di velocità con `/set-mode`. Il simulatore riserva fino a 8 ms per frame, con un controllo del tempo durante l’esecuzione.

## Fase 4.9 — Clock e simulazione

- [x] Clock a 262 tick, 524 per istruzione ordinaria. Il simulatore filtra le NAND con uscita invariata tramite maschere e controlla più spesso il budget sui tick pesanti. Ogni NAND conserva un tick di ritardo.

## Fase 4.10 — Memoria programma

- [x] Capacità portata da 16 a 512 istruzioni con il banco RAM 512x32. Due registri isolano indirizzo e dati della RAM principale durante le istruzioni che non vi accedono.

## 5. Assembler, IDE, debugger e console

- [x] **IDE e debugger.** L o `/program` nel mondo CPU. Esecuzione sulle NAND, righe sincronizzate, breakpoint, registri e RAM, programmi privati e [API](docs/api.md#programmi-e-cpu).

- [x] **Interfaccia di ingresso e uscita.** Esporre dato, disponibilità e conferma di lettura o scrittura. Se il dato tarda, la CPU deve attendere senza consumarlo due volte. Dedicare un flag alla fine dell'input e un salto condizionale (`JEOF`) per distinguerla dalla lettura di uno zero.
- [x] **Collegamento al simulatore.** Fornire le parole di input da un file e raccogliere le uscite in una console. Il simulatore gestisce il trasferimento, la CPU esegue il programma.
- [x] **Assembler e caricatore.** Tradurre istruzioni ed etichette in parole binarie, caricarle nella memoria programma e avviare il PC dall'indirizzo zero.

## 6. Linguaggio Red e compilatore live

- [ ] **Stack e funzioni.** Riservare un registro come puntatore allo stack, definire dove salvare parametri e indirizzo di ritorno e implementare chiamate e ritorni.
- [ ] **Linguaggio e compilatore.** Iniziare con interi, variabili, espressioni, `if`, `while`, `read` e `print`. Aggiungere poi array, funzioni e gestione del testo.
- [ ] **Libreria per i problemi di programmazione.** Implementare conversione decimale, moltiplicazione, divisione, resto e aritmetica su più parole per risultati oltre i 32 bit. Valutare acceleratori hardware dopo aver misurato i programmi reali.

## 7. Advent of Code

**Traguardo finale.** Compilare il programma di somma e farlo girare sulla CPU simulata. Con input `12, 0, -5, 9` deve stampare `16` una sola volta e fermarsi. Ripetere con input vuoto e con più di 4.096 numeri, poi affrontare un problema completo di Advent of Code.

## Come verificare ogni tappa

1. Costruire il blocco minimo con ingressi e uscite nominati. Verificare ordine dei pin, bit meno significativo e segnali di controllo.
2. Usare le [API di simulazione e test](docs/api.md) per provare le combinazioni dei blocchi piccoli e le sequenze di scrittura dei blocchi con memoria. Con il clock libero usare un numero finito di tick.
3. Collegare almeno due copie dei blocchi componibili. Verificare i confini tra gruppi di bit o banchi prima di aumentare la dimensione.
4. Salvare il chip, ripetere i test sul chip estratto e segnare la tappa come completata. Per i programmi confrontare l'output con un'implementazione di riferimento.
