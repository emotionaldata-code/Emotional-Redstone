---
name: emotional-redstone-builder
description: Costruisci, modifica, simula e testa circuiti e chip gerarchici di Emotional Redstone con le API REST. Usa questa skill per operazioni programmatiche su mondi e inventario, anche per registri, RAM e PC.
---

# Costruire circuiti tramite REST

Usa la [guida API](../../../docs/api.md) per il client Node `api(path, data?)`, un esempio eseguibile AND e i dettagli di ogni payload. Per gli schemi da mostrare in chat applica anche [emotional-redstone-schemi](../emotional-redstone-schemi/SKILL.md).

## Preparazione

1. Individua il server indicato dall'utente. In sviluppo locale la base è `http://127.0.0.1:2567/api`. Usa una sessione fornita oppure `POST /login` con `username` e `password` dalle variabili d'ambiente. Conserva `redstone_session` in memoria. Tieni credenziali e cookie fuori da log e file di progetto.
2. Leggi `GET /chips` e `GET /worlds`. Per ogni candidato controlla `GET /chips/:id`, specialmente `pins`, `dimensions`, `nands`, `dependencies` e `gates`. Verifica la funzione con `POST /chips/:id/test`. I nomi possono ingannare. Usa gli ID `chip-N`, `I1`, `O1` quando ci sono omonimi.
3. Definisci ingresso, uscita e comportamento sui tick di ogni sottocircuito. Riusa i chip verificati. Per più bit costruisci una cella, testala, salvala e ripetila con un passo costante. Distingui sempre bit 0 e riporto.

## Disposizione e scrittura

Posiziona leve a sinistra, logica al centro e lampade a destra lungo X. Con rotazione 0 riserva le celle indicate da `dimensions` lungo +X e +Z. Un pin da 1 a 64 bit occupa un solo posto. Collega larghezze uguali e usa `splitter` per suddividere e unire i bus. Allinea i bit e le etichette con i pin, lascia corridoi per bus e feedback e spazio per azionare le leve. Raggruppa le destinazioni dello stesso controllo in `to:[...]`. Inizia con il routing automatico. Ispeziona `connections[].path` e usa `bends` a quote distinte per gli incroci difficili.

Esempio per un nuovo banco con una NAND. Esegui i frammenti nello stesso modulo del client autenticato della guida.

```js
const w = '/worlds/' + (await api('/worlds', { name: 'Banco NAND' })).id
const plan = {
  mode: 'append', version: (await api(w)).version,
  components: [
    { id: 'a', kind: 'lever', name: 'A', pos: [0,0,1] },
    { id: 'b', kind: 'lever', name: 'B', pos: [0,0,-1] },
    { id: 'n', kind: 'nand', pos: [3,0,0] },
    { id: 'y', kind: 'lamp', name: 'Y', pos: [6,0,0] }
  ],
  connections: [['a.Y','n.A'], ['b.Y','n.B'], ['n.Y','y.A']]
}
const preview = await api(w + '/validate', plan)
assert.deepEqual(preview.warnings, [])
const { ids, version } = await api(w + '/blueprint', plan)
```

Per modificare un mondo leggi prima `GET /worlds/:id`. Usa `update` e `remove` con ID reali in modalità `append`. Sostituisci i fili nello stesso batch. Riserva `replace` alla ricostruzione integrale richiesta. Verifica il piano prima di scrivere. Su 409 rileggi e riconcilia la versione, senza sovrascrivere il lavoro del giocatore.

## Prove ed estrazione

```js
const trace = await api(w + '/simulate', { version, steps: [
  { set: { A: 1, B: 1 }, settle: true, read: [ids.n + '.Y'], expect: { Y: 0 } }
] })
assert(trace.passed && trace.stable)
const cases = Array.from({ length: 4 }, (_, n) => ({
  inputs: { A: n >> 1, B: n & 1 }, expect: { Y: Number(n !== 3) }
}))
assert.equal((await api(w + '/test', { version, cases })).failed, 0)
const spec = { version, name: 'NAND verificata', inputs: [ids.a, ids.b], outputs: [ids.y] }
const chip = await api(w + '/chips', { ...spec, dryRun: true })
assert.equal(chip.nands, 1)
const saved = await api(w + '/chips', spec)
assert.equal((await api('/chips/' + saved.id + '/test', { cases })).failed, 0)
```

- Genera tutte le combinazioni in `cases` con risultati calcolati indipendentemente dal circuito. Suddividi in gruppi se superi i budget. Per una memoria metti scrittura, cambio indirizzo e rilettura nello stesso caso. Ogni caso riparte dallo stato iniziale.
- Per un PC a due fasi usa `{"set":{"Reset":1},"settle":true}`, poi `{"pulse":"Prepara"}` e `{"pulse":"Avanza","snapshot":true}`. Rilascia il reset e verifica incremento, hold, jump e ritorno a zero dopo il massimo. Ogni impulso attende entrambi i fronti. Mantieni la simulazione isolata salvo richiesta esplicita di salvataggio.
- Leggi `errors[].path`, `refs` e `hint`. Su `drivers` separa i piloti, su `occupied` verifica anche le celle ruotate. Un warning `feedback` è normale nei latch. Per `unstable` o assertion fallite confronta `step,inputs,expected,actual` e ripeti con `ticks:1` e `read` su pin, fili o `net:N` individuati in `gates`.
- Prima di salvare controlla ordine, nomi e regione inclusiva. Includi le giunzioni dei rami interni. Comunica ID del chip privato, versione del mondo e risultati. La pubblicazione è separata.

Per un esempio sequenziale completo consulta [tests/api.test.ts](../../../tests/api.test.ts).

## Programmi sulla CPU

- Usa `GET /home` e cerca la pubblicazione visitabile `CPU 32 bit`. Il percorso di prova è `/chips/<id numerico pubblico>/run`. Per una CPU privata usa `/worlds/<uuid>/run`. Queste prove sono isolate, compreso lo stato iniziale di registri e RAM.
- Passa `{language:'red',source}` o `{language:'assembly',source}` a `POST /compile`. Verifica `words.length <= 512`. Per il debug converti la riga sorgente a indirizzo con `sourceLines.indexOf(riga)`, controllando che il risultato sia ≥ 0. Le righe partono da 1 e gli indirizzi da 0.
- Invia lo stesso oggetto a `POST …/run` con `input:number[]`, `breakpoints`, `ramStart` e `maxTicks` secondo [la guida API](../../../docs/api.md#programmi-e-cpu). Verifica `status`, `output`, `consumed`, registri, flag e RAM. Su `limit` controlla `reason` e per esecuzioni lunghe usa il debugger in gioco o `Runtime` locale. Un risultato parziale non dimostra l’arresto del programma.
- Testa almeno input vuoto, zeri e negativi, poi dati sopra 4.096 elementi se il programma è in streaming. Conserva le bozze richieste in `/programs` con versione e input in formato testo. Per esempi consulta [Red](../../../docs/red.md), [Assembly](../../../docs/assembly.md) e [i test HTTP](../../../tests/api.test.ts).
