# Emotional Redstone

Laboratorio di logica digitale in prima persona. Collega leve, NAND e lampade, prova il circuito e salvalo come chip. Un chip può contenere altri chip.

![Vista dall’alto della CPU a 32 bit con i collegamenti attivi tra registri, ALU e memoria](docs/cpu-32-bit.png)

*La CPU a 32 bit ha appena calcolato 7 + 5. Per provarla, [accedi al laboratorio](https://redstone.edia-company.com/), cerca **CPU 32 bit** nella libreria pubblica e scegli **Visita**.*

Accedi o registrati con username e password. Dalla home puoi creare, aprire ed eliminare i tuoi mondi. Ogni mondo ha un solo posto in modalità modifica, riservato al proprietario. I circuiti, lo stato della simulazione e i chip sono salvati in SQLite. L’inventario dei chip è condiviso tra i mondi del tuo account. La libreria in home raccoglie i chip pubblicati e permette di aggiungerli al proprio inventario con le dipendenze necessarie. Con **Visita** puoi esplorare in sola lettura l’ultimo salvataggio del mondo dove l’autore ha creato il chip, anche mentre ci sta giocando. Punta una leva e premi **Q** per provare il circuito. La simulazione gira nel tuo browser al tick rate del mondo, anche se l’autore lo ha lasciato in pausa. Ricaricando la pagina o rientrando in visita riparti dal salvataggio dell’autore.

L’autore può ritirare un chip con **Ritira** nella libreria o dalla chat. Il ritiro chiude l’accesso a nuove visite e importazioni tramite quel chip. Le copie già importate restano utilizzabili. Eliminare un mondo conserva i chip e le loro pubblicazioni. In inventario, fai clic destro sul chip o selezionalo con Tab e premi Canc per eliminarlo. La conferma libera gli slot e ritira l’eventuale pubblicazione. Le istanze già posate e i circuiti che lo contengono continuano a funzionare. Puoi importare di nuovo un chip ancora pubblico.

## Avvio

Servono Node.js 22.12 o successivo e un browser desktop con WebGL2.

```sh
npm ci
npm run dev:server
```

In un secondo terminale avvia `npm run dev` e apri [il laboratorio](http://127.0.0.1:5173/). Vite inoltra API, matchmaking e WebSocket al backend locale sulla porta 2567.

## CPU e bus

Il formato dei circuiti usa un database nuovo, `data/redstone-bus.sqlite`, anche in Docker. Il file precedente resta separato, inclusi gli account precedenti. In Docker esegui il comando di popolamento tramite `docker compose exec app node --import tsx scripts/build-cpu.mjs`. Per un percorso personalizzato imposta `DATABASE_PATH` su un nuovo database. Non ci sono conversioni dei mondi precedenti.

Per popolare una nuova installazione, esegui una volta `node --import tsx scripts/build-cpu.mjs` dalla root. Crea un autore locale `laboratorio` con password casuale e 54 mondi pubblici visitabili. Puoi scegliere un altro autore con `REDSTONE_USER` e una password con `REDSTONE_PASSWORD`. Se il nome esiste già, lo script si ferma prima di scrivere. Per usare i circuiti registrati normalmente e scegli **Visita** nella libreria. La demo **CPU 32 bit** contiene già il programma. Premi Invio con `Abilita` selezionato e osserva `Out = 12`, `Fermo = 1`. Il programma risiede nel salvataggio del mondo, le nuove istanze del chip partono vuote.

## API REST

La [guida API](docs/api.md) descrive inventario, blueprint atomici, simulazioni e test. La [skill per agenti](.agents/skills/emotional-redstone-builder/SKILL.md) mostra come costruire e verificare chip privati.

## Comandi

Apri **Comandi** prima di entrare nel mondo oppure premi **Esc** e scegli la scheda **Comandi** durante il gioco. La guida si adatta alla visita e all’ispezione. Sotto il mirino, sopra la barra dei pezzi, trovi le azioni disponibili sul bersaglio.

Punta un chip posato o uno dei suoi pin e premi **I** per osservarlo in sola lettura. Ripeti su un chip interno per scendere di un altro livello. Il percorso appare in alto a destra. Premi **O** per tornare indietro di un livello.

| Azione | Comando |
|---|---|
| Guardare e camminare | Mouse e WASD |
| Saltare | Spazio |
| Attivare o disattivare il volo | Due pressioni rapide di Spazio |
| Salire o scendere in volo | Tieni premuto Spazio o Maiusc |
| Aprire il menu o l’inventario | Esc o E |
| Rinomina la leva o la lampada puntata | E |
| Aprire la chat | T o / |
| Selezionare uno slot | 1–8 o rotella fuori dalla posa libera |
| Posare un pezzo, cablare o fissare la sonda | Clic sinistro |
| Rimuovere il bersaglio o annullare il filo in corso | Clic destro |
| Azionare un ingresso o immettere un valore | Q oppure clic destro sull’ingresso numerico. Maiusc + clic destro lo rimuove |
| Configurare Input, Output o Splitter prima della posa | B |
| Inquadrare il circuito | V |
| Entrare nel chip puntato | I |
| Tornare al livello precedente | O |
| Mostrare o nascondere i pannelli | P |
| Selezionare e modificare un ingresso nei pannelli | ↑ e ↓, poi Invio |
| Ruotare l’anteprima o il pezzo puntato | R o F |
| Scorrere i fili sotto il mirino | C |
| Annullare il filo in corso o liberare la sonda | X |
| Attivare o disattivare la posa libera | G |
| Alzare o abbassare la quota di un blocco | + o − attivano anche la posa libera. In posa libera puoi usare la rotella |

Con **Filo**, fai clic su un pin o su un filo esistente e poi nello spazio per fissare le curve. Le curve e le deviazioni attorno ai componenti restano alla quota di partenza. Il filo cambia altezza solo per raggiungere un contatto o un filo a una quota diversa. Fai clic su un pin o su un filo per concludere il collegamento.

Scrivi il comando in chat e premi **Invio**. Usa **Tab** per completare comandi e nomi dei chip.

| Comando | Azione |
|---|---|
| `/help` | Elenca i comandi |
| `/set-mode normale` | Debug 2.000, Normale 50.000, Veloce 100.000 o Turbo fino a 1.000.000 tick/s. Tab completa il nome. L’HUD misura i tick/s effettivi ogni mezzo secondo. In visita le modifiche restano locali. |
| `/set-tick 20` | Imposta la frequenza obiettivo da 1 a 1.000.000 tick/s. I nuovi mondi partono a 10.000 tick/s. |
| `/pause` | Ferma i tick automatici |
| `/step` | Avanza di un tick e resta in pausa |
| `/continue` | Riprende i tick automatici |
| `/create-chip` | Avvia la selezione del circuito |
| `/publish-chip Nome del chip` | Pubblica un chip del tuo inventario nella libreria |
| `/unpublish-chip Nome del chip` | Ritira un tuo circuito dalla libreria |
| `/home` | Torna alla lista dei mondi |

## Creare un chip

Usa `/create-chip` e fissa il primo angolo con il clic sinistro. Muovi il mirino per estendere il volume. Il clic destro conferma e **Esc** annulla. Premi **G** per selezionare gli angoli a quota libera e regola l’altezza con **+**, **−** o la rotella.

Il chip eredita nomi e larghezze da Input e Output. A 1 bit sono leve e lampade. Fino a 64 bit puoi usare DEC, HEX, BIN o LED. Collega solo pin di pari larghezza. Lo splitter separa o unisce sezioni dal bit meno significativo, per esempio `4+4+8` per un bus a 16 bit. Dai un nome al chip e assegnalo a uno slot dall’inventario. Il circuito sorgente resta sul banco.

## Nucleo e verifica

- Il modello descrive celle, pin, percorsi e definizioni. Un comando di modifica convalida la topologia prima di pubblicarla. [world.ts](src/world.ts) · [lab.ts](src/lab.ts)
- Il compilatore risolve reti e confini dei chip, riusa i loro schemi compilati e prepara le maschere di fan-out per lato della NAND. [compiler.ts](src/compiler.ts)
- Il simulatore applica gli eventi simultanei, valuta le NAND interessate e accoda le uscite cambiate per il tick dopo. A riposo avanza direttamente il contatore. Se il circuito è pesante, rallenta il tempo simulato per mantenere reattivo il server. [simulator.ts](src/simulator.ts)
- Colyseus convalida i comandi e trasmette gli aggiornamenti. Ogni mondo attivo usa un worker dedicato per compilazione, simulazione e salvataggi. Alla chiusura il worker completa i comandi in coda e salva prima di liberare il mondo. Visite e importazioni usano un worker condiviso. [room.ts](server/room.ts) · [world.worker.ts](server/world.worker.ts) · [library.ts](server/library.ts)
- L’editor gestisce input, puntamento e rendering a zone. Un cambio di bit aggiorna i colori delle istanze interessate. [editor.ts](src/editor.ts) · [drawing.ts](src/drawing.ts)
- `npm test` copre le tre XOR tick per tick, un sommatore completo, un clock senza ingressi, registro e memoria, impronte, incroci e diramazioni. Confronta anche i due percorsi con un simulatore scalare indipendente.

Il test browser richiede Chrome e un server già avviato. Avvia il backend con un `DATABASE_PATH` dedicato ai test perché lo script crea account, mondi e chip pubblici.

```sh
LAB_URL=http://127.0.0.1:5173/ npm run test:browser
```

Lo script usa mouse catturato, tastiera, chat e menu reali. Estrae e prova un chip e una sua copia annidata, verifica il circuito sorgente, prova otto fili paralleli con incrocio e diramazione e controlla login, isolamento tra utenti, pubblicazione, importazione e riapertura di un mondo salvato. Blocca le richieste a origini esterne. Con `LAB_SCREENSHOT=/tmp/rete.png` cattura la rete con la sonda fissata.

## Benchmark dei fili

Con `node scripts/benchmark-routing.mjs` misuri il calcolo del percorso tra due pin distanti cinque celle, con quattro NAND in mezzo. La prova aumenta il numero di blocchi circostanti e riporta la mediana di cinque serie da 100 percorsi. Sono esclusi la costruzione dell’indice e il rendering WebGL.

## Benchmark del motore

```sh
npm run bench
BENCH_TICKS=50000 npm run bench
```

Il benchmark usa il motore di produzione in Node, senza WebGL. Stampa la mediana di cinque prove per modalità con tempi, NAND scalari, posizioni valutate nelle parole, parole, reti cambiate e maschere di fan-out per tick. Ogni modalità riceve lo stesso circuito e la stessa sequenza. Un oscillatore NAND resta attivo in tutti i casi, compreso quello sparso. Nel caso denso il clock di prova commuta un ingresso comune mentre 4.000 leve forniscono i dati indipendenti sull’altro.

Misura di riferimento su Intel Core Ultra 7 255H e Node 24.18.0, con 12.000 tick per prova. Il lavoro riportato nelle ultime quattro colonne è quello della modalità automatica.

| Scenario | Scalare µs/tick | Parole µs/tick | Auto µs/tick | NAND scalari | NAND nelle parole | Parole | Reti cambiate |
|---|---:|---:|---:|---:|---:|---:|---:|
| Due NAND attivate localmente | 0,070 | 0,073 | 0,064 | 3 | 0 | 0 | 4 |
| Clock comune, uscite stabili | 16,176 | 2,241 | 2,288 | 1 | 4.000 | 125 | 2 |
| Clock comune, 2.000 uscite cambiano | 22,519 | 13,626 | 11,167 | 1 | 4.000 | 125 | 2.002 |
| 2.000 uscite cambiate alimentano altre 2.000 NAND | 88,217 | 64,632 | 57,863 | 0 | 8.000 | 250 | 4.002 |

Le parole consentono a un fronte comune di aggiornare 125 maschere, una per gruppo di 32 NAND. La selezione automatica passa alla valutazione in parallelo da otto posizioni interessate per parola. Il caso locale resta scalare. Negli scenari misurati il clock comune con uscite stabili è circa sette volte più rapido in automatico. I due scenari con uscite che cambiano mostrano quanto incidono la coda, l’applicazione delle uscite e le maschere dei destinatari.

## Produzione e migrazioni

### Con Docker Compose

```sh
docker compose up -d --build
```

Apri [il laboratorio](http://localhost:8080/). Per cambiare la porta locale puoi usare `APP_PORT=8081 docker compose up -d --build`. L’immagine serve il client compilato, le API e le stanze Colyseus. Il volume `redstone-data` contiene SQLite con account, mondi e chip. Per aggiornare, ripeti il comando di avvio dalla stessa directory. Il nuovo container riutilizza il volume e applica le migrazioni pendenti. Per pubblicarlo, configura il reverse proxy HTTPS dell’host verso `127.0.0.1:8080`, conservando l’header `Host` e inoltrando i WebSocket.

### Con Dokploy

Ogni push su `main` di `emotionaldata-code/Emotional-Redstone` avvia il deploy tramite la GitHub App di Dokploy. Imposta il percorso Compose su `./compose.yaml` e collega il dominio HTTPS al servizio `app` sulla porta interna `2567`. Configura `TRUST_PROXY` nelle variabili di Dokploy con la subnet di Traefik. Mantieni lo stesso progetto Compose per riutilizzare il volume `redstone-data`.

In locale `docker compose up` carica anche `compose.override.yaml`, che pubblica la porta su `127.0.0.1`. Dokploy usa solo il file principale.

### Con Node.js

```sh
npm ci
npm run build
NODE_ENV=production DATABASE_PATH=/var/lib/redstone/redstone-bus.sqlite npm start
```

Il backend serve anche `dist/`. Collega un reverse proxy HTTPS alla porta 2567 con supporto WebSocket e conservazione dell’header `Host`. I cookie in produzione richiedono HTTPS. Configura `TRUST_PROXY` con l’indirizzo o la subnet del reverse proxy se vuoi usare l’IP del client per limitare i tentativi di accesso. `HOST`, `PORT` e `DATABASE_PATH` configurano ascolto e posizione del database. Usa un volume persistente se avvii il backend in un container. Questa configurazione usa una singola istanza del backend.

Drizzle applica le migrazioni pendenti prima che il server inizi ad ascoltare. Per una modifica allo schema, aggiorna [schema.ts](server/schema.ts), esegui `npm run db:generate -- --name nome_modifica` e committa i file generati in `migrations/`. Includi il database nei backup e le migrazioni nel pacchetto di deploy.

Con `node --import tsx scripts/benchmark-cpu.mjs` provi i quattro profili su una CPU completa, in un ciclo di scrittura e lettura della RAM. La misura usa 80 frame da 25 ms senza attese tra i frame. Le istruzioni/s sono stimate dai tick completati. Il clock impiega 262 tick per fase di lettura o esecuzione, quindi 524 per istruzione ordinaria.

## Programmare la CPU

Per provare [Dusty Shed](examples/dusty-shed.red), scegli **AoC 01 · Dusty Shed → Visita → Apri programma → Esegui**. Con `7 3 12 7 5 3 7 12 3 7` il prodotto dei tre ID più frequenti è `252`. Puoi cambiare **Input** con altri ID da 0 a 999 ed eseguire di nuovo. Ogni `read()` consuma un numero. Alla prima lettura oltre la fine restituisce zero e `eof()` diventa vero. Ogni `print(x)` aggiunge una riga in **Output** e aggiorna il display **Out**.

Per pubblicare questa demo su una nuova installazione, dopo `build-cpu.mjs` esegui `node --import tsx scripts/publish-dusty.mjs` con lo stesso `REDSTONE_USER`. Lo script verifica il risultato sulla CPU e crea un mondo separato.

Dalla libreria scegli **Visita CPU 32 bit**, entra e premi **L** oppure invia `/program`. Puoi anche aprire il tuo mondo CPU. Seleziona **Normale** e premi **Esegui** (Ctrl+Invio). L'esempio legge `12 0 -5 9` fino a EOF, stampa `16` e termina. Scrivi in [Red](docs/red.md) e scegli **Affianca** per seguire [assembly](docs/assembly.md) e codice macchina in tempo reale. Un clic su una riga evidenzia le istruzioni corrispondenti. L’assembly generato è in sola lettura. Per scriverlo a mano seleziona **Nuovo · Assembly**. Il menu contiene anche esempi di conversione decimale e aritmetica a 64 bit su due parole.

La console accetta numeri separati da spazi, righe o virgole, oppure testo Unicode, anche da file. Massimo 65.536 parole in ingresso, in uscita vedi le ultime 1.024.

- **Carica** avvia una CPU a freddo in pausa. **Reset** ricarica lo stesso sorgente. **Esegui** riparte dall'inizio. **Continua** riprende dalla pausa. Alla soglia di un milione di istruzioni la CPU attende un altro Continua.
- Clic su un numero di riga per fermarti prima del fetch. Avanza di un tick, di un ciclo di clock o di un'istruzione. Controlla PC, IR, registri e flag. Per la RAM usa la casella dell'indirizzo e le frecce.
- Con **Esc** osserva i segnali nel mondo durante l'esecuzione, poi riapri con **L**. **Termina debug**, la modifica del sorgente o dell'input e l'uscita dal mondo ripristinano il circuito originale. La velocità scelta persiste nei mondi privati.
- **Salva** (Ctrl+S) conserva codice e input sul tuo account, anche in visita. Le modifiche non salvate si perdono uscendo dal mondo. Le [API](docs/api.md#programmi-e-cpu) permettono di compilare ed eseguire prove isolate.

Per provare l'IDE in Chrome, avvia una copia locale usa e getta con la libreria generata, poi esegui `LAB_URL=http://127.0.0.1:2567 node scripts/test-ide.mjs` con le stesse variabili di autenticazione del seed. Il test salva un programma e modifica la velocità del mondo di prova.
