# API per circuiti

Avvia il backend con Node 22.12+ e `npm run dev:server`. La base locale è
`http://127.0.0.1:2567/api`. Usa JSON e conserva il cookie di sessione.
`GET /openapi.json` restituisce OpenAPI 3.1 con gli schemi delle richieste
generati da Zod. I formati di risposta sono descritti qui sotto.

## Da NAND a un chip privato

Esempio completo per Node, da eseguire come modulo `.mjs` con un account di prova
già registrato e senza un chip chiamato AND. Passa le credenziali tramite
`REDSTONE_USER` e `REDSTONE_PASSWORD`. Crea un mondo e un chip.

```js
import assert from 'node:assert/strict'
const base = 'http://127.0.0.1:2567/api'
let cookie = ''
async function api(path, data) {
  const res = await fetch(base + path, {
    method: data ? 'POST' : 'GET',
    headers: { cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  })
  if (!res.ok) throw Error(res.status + ' ' + await res.text())
  cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie
  if (res.status !== 204) return res.json()
}
await api('/login', { username: process.env.REDSTONE_USER, password: process.env.REDSTONE_PASSWORD })
const inventory = await api('/chips')
assert(!inventory.some(c => c.name.toLowerCase() === 'and'))
const world = '/worlds/' + (await api('/worlds', { name: 'Banco AND' })).id
const plan = {
  mode: 'append', version: (await api(world)).version,
  components: [
    { id: 'a', kind: 'lever', name: 'A', pos: [0, 0, 1] },
    { id: 'b', kind: 'lever', name: 'B', pos: [0, 0, -1] },
    { id: 'n', kind: 'nand', pos: [3, 0, 0] },
    { id: 'inv', kind: 'nand', pos: [6, 0, 0] },
    { id: 'y', kind: 'lamp', name: 'Y', pos: [9, 0, 0] }
  ],
  connections: [
    ['a.Y', 'n.A'], ['b.Y', 'n.B'],
    { id: 'negata', from: 'n.Y', to: ['inv.A', 'inv.B'] },
    ['inv.Y', 'y.A']
  ]
}
assert.deepEqual((await api(world + '/validate', plan)).warnings, [])
const { version, ids } = await api(world + '/blueprint', plan)
const cases = [0, 1, 2, 3].map(n => ({
  inputs: { A: n >> 1, B: n & 1 }, expect: { Y: +(n === 3) }
}))
assert.equal((await api(world + '/test', { version, cases })).failed, 0)
const chip = await api(world + '/chips', {
  version, name: 'AND', inputs: [ids.a, ids.b], outputs: [ids.y]
})
assert.equal((await api('/chips/' + chip.id + '/test', { cases })).passed, 4)
console.log(chip.id, chip.nands)
```

Il [test di integrazione](../tests/api.test.ts) usa esclusivamente HTTP per creare
anche un latch, XOR, una cella di contatore e un PC a quattro bit. Eseguilo con
`npm test -- tests/api.test.ts`. Il server di prova usa una porta libera e un database temporaneo.

## Sessione e risorse

| Metodo e percorso | Richiesta e risultato |
|---|---|
| POST /register, /login | `{username,password}`, risposta 204 e cookie HttpOnly `redstone_session` valido 7 giorni. Username di 3–24 lettere ASCII, cifre o underscore, password di 8–128 caratteri. |
| POST /logout | Invalida il cookie, 204. |
| POST /worlds | `{"name":"PC4"}`, 201 con `{id,name}`. Versione iniziale 0. |
| GET /worlds | Array di `{id,name,version}` dell'account. |
| GET /worlds/:id | Ultimo checkpoint con `id,name,version,tick,rate,running,stable` e circuito. |
| GET /chips | Array dei chip disponibili nell'inventario privato. |
| GET /chips/:id | Metadati e circuito interno, allo stato iniziale prima del primo tick. |
| POST /worlds/:id/validate | `{}` per il circuito salvato, oppure un blueprint. Restituisce `valid,version,warnings` e le eventuali mappature. Non scrive. |
| POST /worlds/:id/blueprint | Applica un batch atomico o lo verifica con `dryRun:true`. |
| POST /worlds/:id/simulate | Esegue `steps`, restituisce misure e assertion. |
| POST /worlds/:id/test, /chips/:id/test | Esegue `cases` indipendenti, senza salvare. |
| POST /worlds/:id/chips | Crea un chip privato (201) o ne anticipa i metadati (200). |

Le risorse richiedono la sessione, tranne registrazione e login. Se invii `Origin`
deve corrispondere all'host. Il server determina l'utente dal cookie.
I nomi hanno al massimo 48 caratteri. Un ID di inventario come `chip-3` vale
solo nel proprio account ed è diverso dall'ID numerico di una pubblicazione.

**Concorrenza.** Fornisci `version` dal GET per blueprint, creazione di chip e
simulazioni persistenti. È facoltativa nelle prove isolate e viene verificata se
presente per un mondo. Un salvataggio del mondo incrementa la versione, anche nel
gioco. La creazione di un chip lascia la versione del mondo invariata. Le letture
di stanze attive vedono l'ultimo salvataggio, che può precedere i tick in corso.
Un'unica istanza server coordina prenotazioni, worker e scritture REST.
Su 409 attendi la chiusura della stanza o dell'operazione, rileggi il mondo e
riconcilia il piano prima di riprovare.

## Geometria e segnali

- `pos:[x,y,z]` indica una cella intera, con Y verticale e terreno a 0.
  Coordinate tra −100000 e 100000, Y sempre non negativa. `rotation` vale 0, 1, 2 o 3.
  A 0 i segnali vanno da −X a +X. Ogni quarto di giro trasforma `[x,y,z]` in `[-z,y,x]`.
- Il catalogo riporta `id,name,inputs,outputs,dimensions,pins,nands,dependencies`.
  Le dimensioni in celle sono locali, prima della rotazione. Il chip occupa
  `[1,1,1]` fino a due pin per lato, altrimenti `[2,1,ceil(max(inputs,outputs)/2)]`.
  La larghezza in bit non modifica l’impronta. Le dipendenze sono ID diretti.
  Ogni pin ha `id,name,width,output,offset,dir` e il `block` della porta interna.
- Il circuito contiene `components` con `id,kind,pos,rotation,name?`, pin con
  posizione assoluta, `nets,width,value` e, sulle leve, `state` richiesto. `connections`
  ha `id,from,to,bends,path,nets,width,value`. Un estremo è `{type:"pin",block,pin}`
  o `{type:"junction",id}`. `junctions` riporta `id,pos,nets,width,value`.
  `path` è il percorso ortogonale disegnato, estremi inclusi.
- `gates` contiene le NAND espanse con ID gerarchico e indici di rete `a,b,out`.
  `nets.count` include tutte le reti, le prime `nets.visible` sono visibili.
  Gli indici partono da 0 e possono cambiare dopo ogni modifica strutturale.
- Leva `Y`, lampada `A`, NAND `A,B → Y`, chip `I1,I2,… → O1,O2,…`.
  ID e nomi sono sensibili alle maiuscole. Gli ID hanno precedenza. Se un nome
  individua più pin, usa l'ID.

## Bus da 1 a 64 bit

Le porte `lever` e `lamp` accettano `width` (default 1), `format` (DEC, HEX, BIN, LED) e `signed` (visualizzazione decimale). La larghezza viene ereditata dal chip. Ogni pin, filo o giunzione espone in `nets` gli indici di rete dal bit meno significativo. Le connessioni richiedono larghezze uguali anche nelle diramazioni.

Un componente `{"id":"s","kind":"splitter","pos":[4,0,0],"parts":[4,12]}` collega `Bus` da 16 bit a `P0` (bit 0–3) e `P1` (bit 4–15). Con `merge:true` le sezioni sono ingressi e Bus è l’uscita. Servono almeno due sezioni positive con somma massima 64. La connessione è diretta, senza NAND o ritardi.

## Blueprint e correzioni

`mode` è obbligatorio. `append` parte dal circuito esistente, `replace` lo svuota
prima di applicare il piano. I campi a elenco omessi equivalgono a elenchi vuoti.
La sequenza è `remove`, `update`, `components`, `connections`.
Una singola compilazione verifica il batch. Un errore scarta tutto.

- `remove` contiene ID reali di blocchi o fili. Togliendo un blocco si rimuovono
  anche i fili incidenti. `update` cambia `pos`, `rotation` o il `name` di una
  leva o lampada. Per sostituire un filo rimuovilo e aggiungi la nuova connessione nello stesso batch.
- Ogni nuovo componente ha un simbolo locale (lettere ASCII, cifre, `_`, `-`,
  inizia con una lettera o `_`, massimo 48 caratteri) e `kind` oppure `chip`
  per ID o nome. Esempio `{"id":"g","chip":"AND","pos":[3,0,0],"rotation":0}`.
  Nei collegamenti usa `g.I1`, `g.A` oppure l'ID reale di un blocco già presente.
- `["a.Y","g.I1"]` equivale a `{"from":"a.Y","to":"g.I1"}`. `to` accetta anche
  un elenco. Il router raggruppa i rami automatici dalla stessa sorgente,
  aggira i componenti e tenta ponti sopra reti diverse. `bends` richiede punti
  intermedi assoluti, anche frazionari, percorsi nell'ordine indicato. Evita
  punti nel terreno o dentro un componente. Il router è euristico e segue
  l'ordine del batch. Se non trova un passaggio, aumenta la spaziatura o fissa le curve.
- Per diramare un filo usa come `from` l'ID di una giunzione o
  `{"wire":"w7","segment":0,"pos":[2,0.43,0]}`. Il punto viene proiettato sul
  segmento indicizzato da 0 in `path`. Puoi usare il simbolo di un filo precedente
  del batch (prima destinazione). La divisione crea un nuovo tratto.
- La risposta contiene `valid,dryRun,version,ids,wires,warnings`. `ids` mappa i
  simboli ai blocchi reali, `wires` quelli dei collegamenti agli array dei fili
  verso le destinazioni. Rileggi il mondo per tronchi e giunzioni.
  Gli ID restituiti da una prova sono provvisori.

Esempio di modifica per un mondo con gli ID indicati, da provare prima su `/validate`.

```json
{
  "mode": "append", "version": 3,
  "remove": ["w7"],
  "update": [{"id":"b2","name":"Somma","pos":[6,0,2]}],
  "connections": [{"from":"b1.Y","to":"b2.A","bends":[[2,0.43,0],[2,0.43,2]]}]
}
```

## Simulazione e test

Ogni richiesta riparte dal checkpoint, inclusi gli eventi pendenti. Un tick applica
le leve e gli eventi simultanei, poi programma le variazioni delle NAND per il
tick seguente. I fili non aggiungono ritardo. `rate` è la frequenza obiettivo
nel gioco. Nell'API il tempo avanza solo tramite gli step.

```json
{
  "persist": false, "maxTicks": 2000, "settleTicks": 100,
  "steps": [
    {"set":{"Reset":1,"Cin":1},"settle":true},
    {"pulse":"Prepara"},{"pulse":"Avanza","snapshot":true},
    {"set":{"Reset":0},"settle":true},
    {"pulse":"Prepara"},{"pulse":"Avanza"},
    {"read":["Q","net:0"],"expect":{"Q":1}}
  ]
}
```

Ordine nello step, con tutti i campi facoltativi e almeno uno presente.

1. `set` assegna un intero per ID o nome dell’ingresso. Per `set` ed `expect` puoi passare numeri interi sicuri o stringhe decimali, esadecimali (`0xFF`) o binarie (`0b11`). I negativi sono in complemento a due. Le letture sono senza segno e diventano stringhe decimali oltre `Number.MAX_SAFE_INTEGER`. Senza avanzamento il pin conserva il valore precedente.
2. `ticks` avanza di N tick. `settle:true` attende la coda eventi vuota.
3. `pulse` richiede un ingresso da un bit e lo porta a 1 e poi a 0, attendendo entrambe le propagazioni.
   Se era già alta la porta prima a 0 e attende.
4. `read` seleziona lampade, ingressi, pin (`b4.I2`), fili (`w7`), giunzioni
   (`j6`) o reti (`net:12`). `snapshot:true` include tutte le lampade per ID.
5. `expect` verifica i segnali richiesti sullo stato corrente senza avanzare.

Risposta `passed,tick,ticks,stable,outputs,snapshots,persisted,version`, con
`tick` assoluto, `ticks` consumati e snapshot `{step,tick,values}`. Solo
`persist:true` con esito positivo scrive. In caso di fallimento il caso si ferma
e al posto di `outputs` restituisce `step` da 0, `inputs` correnti per ID,
`expected,actual,reason` (`assertion`, `unstable` o `tick_limit`).

`/test` accetta `{"cases":[{"name":"11","inputs":{"A":1,"B":1},"expect":{"Y":1}}]}`.
Ogni caso riparte indipendente. `inputs` imposta e stabilizza prima degli eventuali
`steps`. Senza step il circuito si stabilizza anche se gli ingressi sono omessi.
Occorre almeno una assertion nello step o nel caso. Su chip usa i pin esterni
per nome o ID, senza creare mondi. La risposta contiene `executed,passed,failed,ticks,results`.
Ogni risultato include `index`, eventuale `name` e misure come in simulazione.
Un'assertion falsa restituisce HTTP 200 con risultato negativo.

## Estrazione e limiti

`POST /worlds/:id/chips` accetta ad esempio
`{"name":"AND","version":1,"dryRun":true,"region":[[0,0,-1],[9,0,1]],"inputs":["A","B"],"outputs":[{"id":"Y","name":"Risultato"}]}`.
Senza `region` prende tutto il mondo. I due angoli sono inclusivi. Come in
`/create-chip`, includi le impronte intere e le giunzioni necessarie. Restano
solo i fili con entrambi gli estremi interni. Gli elenchi, se presenti, devono
coprire esattamente ogni porta del tipo. Altrimenti vale l'ordine di posa.
Restituisce metadati del chip, `warnings,dryRun,version`. Il chip resta privato.

- Corpo massimo 1 MiB per i nuovi POST, 4 KiB per login e creazione mondo.
  180 richieste al minuto per IP sui circuiti, 12 tentativi di autenticazione.
- Per batch, 2048 componenti aggiunti, 4096 connessioni espanse, 128 curve per filo.
  Limiti aggiuntivi su dimensione compilata e tempo di routing.
- Fino a 4096 step per sequenza e 4096 casi. `maxTicks` condiviso per richiesta
  (default e massimo 100000), `settleTicks` per stabilizzazione (default 1024).
  Budget aggiuntivi su eventi, copie di stato e 100000 letture.
- Errori di validazione `{valid:false,errors:[{code,message,refs,hint,path?}]}`.
  La verifica si ferma al primo errore bloccante. I warning `floating`, `unused`
  e `feedback` non impediscono di salvare. Il feedback segnala un ciclo possibile,
  anche in una memoria funzionante.
- HTTP 400 formato, 401 sessione, 403 origine, 404 risorsa assente o altrui,
  409 conflitto, 413 limite, 422 circuito o riferimento non valido, 428 versione
  mancante, 429 frequenza o coda. Gli errori HTTP generali includono `message`.

## Prestazioni

`POST /worlds/:id/benchmark` con `{"mode":"veloce","set":{"Abilita":1}}` simula 20 frame da 25 ms sul checkpoint privato senza salvarlo. Sono facoltativi `set` e `version`. Scegli `debug`, `normale`, `veloce` o `turbo`. Restituisce `rate` richiesto, `ticks` completati, `effective` in tick/s stimati su 500 ms di gioco, `elapsedMs` realmente impiegati dal worker, `version`, `mode` e `stable`. Un circuito stabile salta i tick inattivi. Per misurare un carico sostenuto usa un programma in loop. La stima esclude rete, rendering e attese tra frame. L’HUD usa invece il tempo reale fra aggiornamenti.

## Programmi e CPU

Le bozze sono private per account. Puoi salvare anche codice incompleto. La compilazione e l'esecuzione ricevono il sorgente direttamente e lasciano invariati sia il programma salvato sia il mondo.

| Metodo e percorso | Richiesta e risultato |
|---|---|
| GET /programs | Array di `{id,name,language,source,input,text,version}`, ordinato per nome |
| POST /programs | `{name,language,source,input,text}`, 201 con il programma completo a versione 0 |
| POST /programs/:id | Stessi dati più `version`, restituisce il programma aggiornato con versione incrementata |
| POST /programs/:id/delete | `{version}`, restituisce `{deleted:true}` |
| POST /compile | `{language,source}`, restituisce `{assembly,words,lines,sourceLines}` |
| POST /worlds/:id/run | Compila ed esegue sulla CPU del proprio mondo, individuato con `GET /worlds` |
| POST /chips/:id/run | Usa la CPU visitabile della libreria con l’ID numerico pubblico da `GET /home` |

Usa `language:"red"` per [Red](red.md) oppure `language:"assembly"` per le istruzioni native e un `source` fino a 65.536 caratteri. Nelle bozze `input` è il contenuto della console come stringa fino a 524.288 caratteri e `text` è un booleano che seleziona la modalità testo. Su versione obsoleta il server risponde 409. Rileggi la bozza prima di riconciliare le modifiche.

L'[assembler](assembly.md) produce fino a 512 parole senza segno a 32 bit. Per ogni indirizzo `pc`, leggi `words[pc]` per il codice macchina, `lines[pc]` per la riga assembly e `sourceLines[pc]` per la riga sorgente. Gli indirizzi partono da 0 e le righe da 1. In caso di errore di compilazione ricevi HTTP 422 con `errors[0].code === 'compile'`, `line` e `message`.

Esempio sul circuito pubblico con il client Node di questa guida dopo il login.

```js
const cpu = (await api('/home')).chips.find(c => c.name === 'CPU 32 bit' && c.canVisit)
const path = '/chips/' + cpu.id + '/run'
const code = { language: 'assembly', source: 'IN R0\nIN R1\nADD R2,R0,R1\nOUT R2\nHALT' }
const binary = await api('/compile', code)
const result = await api(path, { ...code, input: [7, 5] })
assert.equal(result.status, 'halted')
assert.deepEqual(result.output, [12])
const stopped = await api(path, { ...code, input: [7, 5], breakpoints: [3] })
assert.equal(stopped.status, 'breakpoint')
assert.equal(stopped.registers[2], 12)
assert.equal(binary.sourceLines[stopped.pc], 4)
const red = { language: 'red', source: 'fn main() { print(read() + read()) }' }
const generated = await api('/compile', red)
assert.deepEqual((await api('/compile', { language: 'assembly', source: generated.assembly })).words, generated.words)
assert.deepEqual((await api(path, { ...red, input: [7, 5] })).output, [12])
```

Ogni `/run` inizializza una nuova simulazione a NAND, carica la memoria programma tramite i pin e avvia il clock. Oltre a `language` e `source` accetta questi campi facoltativi.

- `input` è un array di massimo 65.536 interi da −2.147.483.648 a 4.294.967.295. Alla fine del flusso IN segnala EOF. Senza input il flusso è vuoto.
- `breakpoints` contiene gli indirizzi in cui fermarsi prima della lettura, da 0 a 511.
- `ramStart` indica la prima delle 16 parole da leggere, da 0 a 4095. Vicino al limite superiore il blocco viene spostato per rientrare nella RAM.
- `maxTicks` limita l'esecuzione dopo il caricamento, da 1 a 10.000.000, predefinito 1.000.000. Il worker concede fino a circa 2 secondi di simulazione per richiesta.

La risposta contiene `status` (`halted`, `breakpoint`, `fault`, `limit`), `ticks` di esecuzione, `instructions` completate, `phase` (`fetch` o `execute`), `pc`, `ir`, `registers`, `flags` (`zero,negative,carry,overflow,eof`), `ramStart,ram`, numero di parole `consumed` e le ultime 1.024 uscite in `output` con indice iniziale `outputStart`. Registri, RAM e output sono interi con segno. Con `status:"limit"`, `reason` indica `maxTicks` oppure `time`.
