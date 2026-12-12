# Red

Red compila in [assembly](assembly.md). L’assembler produce le parole a 32 bit da caricare nella memoria programma. La CPU esegue tutto sulle NAND, incluse le funzioni, le operazioni aritmetiche e i controlli sugli array.

## Sommare un flusso

Nell’IDE della CPU scegli Red, inserisci il programma e prova con gli interi `12 0 -5 9`. Il risultato è `16`. Prova anche senza dati. Il risultato è `0`.

```red
fn main() {
  let sum = 0
  while true {
    let n = read()
    if eof() { break }
    sum = sum + n
  }
  print(sum)
}
```

`read()` consuma una parola. Se i dati sono finiti restituisce zero e attiva `eof()`. Verifica sempre `eof()` **dopo** la lettura per distinguere lo zero dai dati esauriti. `print(x)` emette una parola e restituisce lo stesso valore.

Il programma occupa otto parole. Il ciclo ne esegue quattro per dato, con memoria costante. Puoi così sommare anche più di 4.096 numeri.

## Variabili e controllo

- Il programma inizia in `fn main() { … }`. Definisci le variabili con `let x = 1` e modificale con `x = x + 1`. I nomi usano lettere ASCII, cifre e `_`, iniziano con una lettera o `_` e distinguono le maiuscole.
- Una variabile è visibile dalla dichiarazione alla fine del blocco. Due variabili visibili nello stesso punto devono avere nomi diversi.
- Usa `if condizione { … } else { … }` e `while condizione { … }`. `else` è facoltativo. `break` esce dal ciclo più interno, `continue` ripete il controllo della condizione.
- Le istruzioni possono terminare con `;`. Un commento inizia con `//` e termina a fine riga.

## Numeri e operatori

Ogni valore è una parola a 32 bit in complemento a due. Scrivi costanti decimali, esadecimali come `0xFF` o binarie come `0b101`. Le operazioni conservano i 32 bit bassi. `0xffffffff + 1` dà zero. Le condizioni interpretano zero come falso e ogni altro valore come vero. `true` vale 1 e `false` vale 0.

| Precedenza, dalla più alta | Operatori |
|---|---|
| Parentesi, accesso, chiamata | `(x + y)`, `a[i]`, `f(x)` |
| Unari | `!` negazione logica, `~` complemento bit a bit, `+`, `-` |
| Prodotto, divisione, resto | `*`, `/`, `%` |
| Somma, differenza | `+`, `-` |
| Shift | `<<`, `>>` conserva il segno, `>>>` inserisce zeri |
| Confronti con segno | `<`, `<=`, `>`, `>=` |
| Uguaglianza | `==`, `!=` |
| Bit a bit, in ordine di precedenza | `&`, `^`, `\|` |
| Logici, in ordine di precedenza | `&&`, `\|\|` |

Gli operandi si valutano da sinistra a destra. `&&` e `||` saltano la seconda espressione quando la prima determina il risultato. Gli shift usano i cinque bit bassi della distanza. La divisione tronca verso zero e il resto conserva il segno del dividendo. Per esempio `-17 / 5` vale −3 e `-17 % 5` vale −2.

## Funzioni e array

Le funzioni ricevono parole per valore e possono richiamarsi ricorsivamente. `return espressione` restituisce una parola. In assenza di `return` il risultato è zero. La fine di `main` arresta la CPU.

```red
fn square(x) {
  return x * x
}

fn main() {
  let values = [3, 4]
  let squares[2]
  let i = 0
  while i < len(values) {
    squares[i] = square(values[i])
    i = i + 1
  }
  print(squares[0] + squares[1]) // 25
}
```

`let a[16]` riserva e azzera 16 parole. Gli array hanno dimensione costante positiva e appartengono al blocco che li dichiara. Gli indici partono da 0 e arrivano a `len(a) - 1`. Passa alle funzioni i singoli elementi.

## Testo

Una stringa inizializza un array di punti di codice Unicode. Un carattere come `'A'` vale 65. In modalità testo la console legge e scrive un punto di codice per parola. Il programma seguente emette `Ciao` e va a capo.

```red
fn main() {
  let msg = "Ciao"
  let i = 0
  while i < len(msg) {
    print(msg[i])
    i = i + 1
  }
  print('\n')
}
```

## Libreria Red

Le funzioni seguenti sono sorgenti Red riutilizzabili. Scegli **Testo decimale** o **Somma e differenza 64 bit** dal menu dei programmi nell’IDE. La primitiva `ltu(a, b)` confronta le parole **senza segno** e restituisce 1 se a è minore di b. Il compilatore usa `CMP` e `JLTU`.

### Testo decimale e interi a 32 bit con segno

Il programma occupa 189 parole. In modalità testo prova con `-0042`. L’uscita è `-42`. `readInt` assume un intero valido, salta spazi iniziali e consuma il primo separatore successivo. Moltiplica per dieci con due shift e una somma. `printInt` usa il confronto senza segno sul valore assoluto per gestire anche −2.147.483.648.

[Apri il sorgente decimal.red](../examples/decimal.red)

### Somma e sottrazione a 64 bit

Il programma occupa 54 parole. In modalità numerica inserisci quattro parole `aHi aLo bHi bLo`. L’uscita contiene prima la somma, poi la differenza, ciascuna in ordine alto e basso. La somma bassa minore del primo addendo indica un riporto. La sottrazione richiede un prestito quando il minuendo basso è minore del sottraendo basso. I risultati si riducono modulo 2⁶⁴.

[Apri il sorgente wide.red](../examples/wide.red)

Con `1 0x80000000 0 0xffffffff` sono necessari sia il riporto sia il prestito. La console visualizza le quattro parole con segno come `2 2147483647 0 -2147483647`.

## Debug e limiti

Il compilatore accetta fino a 65.536 unità UTF-16 e 64 livelli di annidamento. La memoria programma contiene 512 istruzioni, comprese le funzioni e le routine aritmetiche generate una sola volta all’occorrenza. I 4.096 indirizzi della RAM dati sono condivisi da array, variabili e stack.

| Registro | Convenzione del compilatore |
|---|---|
| R0 | Risultato di espressioni e funzioni |
| R1…R3 | Prime tre variabili scalari o parametri attivi |
| R4, R5 | Calcoli temporanei e indirizzi |
| R6 | Indirizzo di ritorno |
| R7 | Base del blocco di stack della funzione corrente |

Prima di una chiamata il codice salva i registri in uso, deposita gli argomenti in RAM e sposta R7 alla base degli argomenti. Al ritorno ripristina R7 e i registri salvati. Lo stack cresce verso gli indirizzi alti.

Un indice fuori dai limiti, una divisione per zero o l’esaurimento dello stack causano un salto all’indirizzo 512. La CPU segnala `Errore` e si ferma. Nell’assembly cerca l’etichetta `fault`. Le routine aritmetiche condivise sono associate alla prima riga che le richiede.

Da TypeScript, `compileRed(source)` in `src/program/red.ts` restituisce l’assembly, le parole e due mappe per il debugger. Per ogni indirizzo `pc`, `sourceLines[pc]` è la riga Red e `lines[pc]` è la riga assembly, entrambe contate da 1. Le [API](api.md) espongono gli stessi dati.
