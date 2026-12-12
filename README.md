# Emotional Redstone

Laboratorio di logica digitale in prima persona. Collega leve, NAND e lampade, prova il circuito e salvalo come chip. Un chip può contenere altri chip. Il banco iniziale è vuoto e il menu offre anche esempi cablati, dalla NAND al registro D e al sommatore completo.

Mondo, progetti e libreria vivono nella scheda del browser. Un aggiornamento della pagina ricomincia con un banco vuoto. Motore, texture, icone e font funzionano in locale.

## Avvio

Per avviare il gioco servono Node.js 22.12 o successivo e un browser desktop con WebGL2.

```sh
npm ci
npm run dev
npm test
npm run build
```

Apri l’indirizzo stampato da Vite. Clicca sul mondo o su **Entra nel laboratorio** per catturare il mouse.

## Comandi

| Azione | Comando |
|---|---|
| Guardare e camminare | Mouse e WASD |
| Saltare | Spazio |
| Attivare o disattivare il volo | Due pressioni rapide di Spazio |
| Salire o scendere in volo | Tieni premuto Spazio o Maiusc |
| Aprire il menu o l’inventario | Esc o E |
| Nominare un ingresso o un’uscita del progetto chip | Punta una leva o una lampada e premi E |
| Selezionare uno slot | 1–8 o rotella |
| Posare un pezzo, cablare o fissare la sonda | Clic sinistro |
| Rimuovere il bersaglio o annullare il filo in corso | Clic destro |
| Azionare la leva puntata | Q |
| Ruotare l’anteprima o il pezzo puntato | R o T |
| Scorrere i fili sotto il mirino | C |
| Annullare il filo in corso o liberare la sonda | X |
| Attivare la posa libera dei componenti e regolarne la quota | G, PagSu e PagGiù |
| Mettere in pausa o riprendere | P |
| Mettere in pausa e avanzare di esattamente un tick | O |
| Impostare la velocità della simulazione | Campo tick/s nel menu, da 1 a 1000 |

Nell’inventario scegli uno slot e poi il pezzo da assegnare. Per cablare, seleziona il filo e clicca i due contatti. Tra i due clic puoi fissare punti di passaggio. Le curve e le deviazioni attorno ai componenti restano alla quota di partenza. Il filo cambia altezza solo per raggiungere un contatto o un filo a una quota diversa. Agganciati a un tratto per creare una giunzione. Il nodo a rombo distingue la giunzione da un incrocio. Le prese piatte sono ingressi, i contatti a rombo sui componenti sono uscite.

Con la sonda evidenzia un’intera rete e leggi valore, pilota, numero di ingressi e tick. Un clic fissa la rete mentre ti muovi o fai avanzare la simulazione. La posa libera di un solido usa un piano orizzontale alla quota indicata, regolabile anche mentre voli.

Per il primo chip, apri **Nuovo progetto chip** dal menu. Collega una leva a entrambi gli ingressi della NAND e l’uscita della NAND a una lampada. In pausa, aziona la leva e avanza di due tick per vedere la lampada commutare. Punta la leva o la lampada e premi **E** per dare un nome alla porta corrispondente. Il progetto usa le leve come ingressi e le lampade come uscite, in ordine di posa. Scegli **Crea chip**, dai un nome e assegna il chip a uno slot dall’inventario. Il nome appare sopra ogni chip piazzato e il mirino mostra i nomi delle porte quando le punti. Al ritorno, il banco principale riprende dalla posizione, dalla visuale e dallo stato in cui l’hai lasciato.

## Nucleo e verifica

- Il modello descrive celle, pin, percorsi e definizioni. Un comando di modifica convalida la topologia prima di pubblicarla. [world.ts](src/world.ts) · [lab.ts](src/lab.ts)
- Il compilatore risolve reti e confini dei chip, riusa i loro schemi compilati e prepara le maschere di fan-out per lato della NAND. [compiler.ts](src/compiler.ts)
- Il simulatore applica gli eventi simultanei, poi valuta le NAND interessate e accoda le uscite cambiate per il tick dopo. Una modifica strutturale migra uscite ed eventi pendenti per identità stabile. [simulator.ts](src/simulator.ts)
- Il motore gira in un solo worker. Il banco principale resta sospeso durante il progetto. Ogni aggiornamento porta l’identità del mondo e il tick. [session.worker.ts](src/session.worker.ts)
- L’editor gestisce input, puntamento e rendering a zone. Un cambio di bit aggiorna i colori delle istanze interessate. [editor.ts](src/editor.ts) · [drawing.ts](src/drawing.ts)
- `npm test` copre le tre XOR tick per tick, un sommatore completo, un clock senza ingressi, registro e memoria, impronte, incroci e diramazioni. Confronta anche i due percorsi con un simulatore scalare indipendente.

Il test browser richiede Chrome installato e un server del laboratorio già avviato.

```sh
LAB_URL=http://127.0.0.1:5173/ npm run test:browser
```

Lo script usa mouse catturato, tastiera e menu reali. Costruisce e prova il primo chip e una sua copia annidata, verifica il ripristino del banco, prova otto fili paralleli con incrocio e diramazione e controlla l’isolamento tra contesti e il reset della pagina. Blocca le richieste a origini esterne. Con `LAB_SCREENSHOT=/tmp/rete.png` cattura la rete con la sonda fissata.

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

## Servire dist/

Dopo `npm run build`, copia il contenuto di `dist/` in `/srv/redstone`. Asset e worker usano percorsi relativi. Le configurazioni seguenti pubblicano il gioco sotto `/redstone/`.

### Nginx

Inserisci le due direttive in un blocco `server` con i tipi MIME standard caricati.

```nginx
location = /redstone {
    return 301 /redstone/;
}

location /redstone/ {
    alias /srv/redstone/;
    index index.html;
}
```

### Caddy

Inserisci le direttive nel blocco del sito.

```caddyfile
redir /redstone /redstone/ permanent

handle_path /redstone/* {
    root * /srv/redstone
    file_server
}
```

Per servire alla radice, usa `root /srv/redstone;` e `index index.html;` con Nginx, oppure `root * /srv/redstone` e `file_server` con Caddy. Puoi verificare la build localmente con il server statico di Python.

```sh
python3 -m http.server 4180 --bind 127.0.0.1 --directory dist
LAB_URL=http://127.0.0.1:4180/ npm run test:browser
```
