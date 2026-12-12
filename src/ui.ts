import { MAX_NAME_LENGTH } from './world'

export const markup = `
<canvas id="scene" aria-label="Mondo 3D del laboratorio"></canvas>
<div id="hud" data-ui hidden>
  <div id="reticle" aria-hidden="true"></div>
  <div id="feedback" role="status" hidden></div>
  <div id="simulation" hidden><span id="path" hidden></span><span id="visit-label" hidden>Visita · P Pannelli · Q Ingresso · I Ispeziona · V Vista</span><span id="paused" hidden>In pausa</span><span id="tick-rate"></span></div>
  <aside id="inputs" class="signals" hidden></aside>
  <aside id="outputs" class="signals" hidden></aside>
  <div id="chat" hidden>
    <div id="chat-log" role="log" aria-label="Messaggi della chat"></div>
    <form id="chat-form" hidden>
      <label for="chat-input" aria-hidden="true">›</label>
      <input id="chat-input" aria-label="Comando chat" type="text" autocomplete="off" spellcheck="false" placeholder="/help per i comandi" />
      <kbd aria-hidden="true">Tab</kbd>
      <kbd aria-hidden="true">Invio</kbd>
    </form>
  </div>
  <div class="equipment">
    <div id="context" aria-live="off"></div>
    <div id="probe" hidden><strong id="probe-bit"></strong><span id="probe-detail"></span></div>
    <ol id="hotbar" aria-label="Hotbar"></ol>
    <div class="shortcuts">
      <span id="inventory-hint"><kbd>E</kbd> Inventario</span><span><kbd>T</kbd> Chat</span><span><kbd>Esc</kbd> <span id="escape-hint">Menu</span></span>
      <span id="flight" hidden>Volo creativo</span>
    </div>
  </div>
</div>
<main id="lobby">
  <header class="lobby-header">
    <h1>Emotional Redstone</h1>
    <div id="account" hidden><span id="username"></span><button id="logout" type="button">Esci</button></div>
  </header>
  <p id="lobby-status" role="status" hidden></p>
  <section id="auth" hidden>
    <h2 id="auth-title">Accedi al laboratorio</h2>
    <form id="auth-form">
      <label for="auth-user">Username</label>
      <input id="auth-user" name="username" autocomplete="username" minlength="3" maxlength="24" pattern="[a-zA-Z0-9_]+" required />
      <label for="auth-password">Password</label>
      <input id="auth-password" name="password" type="password" autocomplete="current-password" minlength="8" maxlength="128" required />
      <button id="auth-submit" class="primary" type="submit">Accedi</button>
    </form>
    <button id="auth-toggle" class="text-button" type="button">Crea un account</button>
  </section>
  <div id="home" hidden>
    <details open>
      <summary>I tuoi mondi <span id="world-count"></span></summary>
      <form id="world-form">
        <label for="world-name">Nome del mondo</label>
        <div><input id="world-name" name="name" maxlength="${MAX_NAME_LENGTH}" required />
        <button class="primary" type="submit">Crea mondo</button></div>
      </form>
      <ul id="world-list"></ul>
    </details>
    <details open>
      <summary>Libreria pubblica <span id="public-count"></span></summary>
      <input id="chip-filter" type="search" placeholder="Cerca un chip o un autore" aria-label="Cerca nella libreria" />
      <ul id="public-list"></ul>
    </details>
  </div>
</main>
<div id="start" hidden>
  <h2 id="world-title"></h2>
  <button id="enter" type="button" disabled>Entra nel mondo</button>
  <button id="start-back" class="text-button" type="button">Torna alla home</button>
  <p>WASD per muoverti · Mouse per guardare</p>
</div>
<dialog id="dialog" aria-labelledby="dialog-title">
  <header><h2 id="dialog-title"></h2><button id="close" type="button" aria-label="Chiudi">×</button></header>
  <div id="menu" hidden>
    <div class="menu-buttons">
      <button id="resume" class="primary" type="button">Riprendi</button>
      <button id="inventory" type="button">Inventario</button>
      <button id="menu-home" type="button">Torna alla home</button>
    </div>
    <details id="edit-controls">
      <summary>Comandi</summary>
      <dl class="controls">
        <dt>WASD · Spazio</dt><dd>Cammina e salta</dd>
        <dt>Doppio Spazio</dt><dd>Attiva o disattiva il volo</dd>
        <dt>Spazio / Maiusc</dt><dd>Sali o scendi in volo</dd>
        <dt>1–8 · Rotella</dt><dd>Seleziona uno slot</dd>
        <dt>Clic sinistro / destro</dt><dd>Posa o cabla / Rimuovi</dd>
        <dt>E</dt><dd>Apri l’inventario o rinomina la leva o la lampada puntata</dd>
        <dt>T o /</dt><dd>Apri la chat. Scrivi /help per i comandi.</dd>
        <dt>Q</dt><dd>Aziona la leva o modifica il numero</dd>
        <dt>B</dt><dd>Configura il bus prima della posa</dd>
        <dt>P</dt><dd>Mostra o nascondi ingressi e uscite. ↑ ↓ per selezionare, Invio per modificare</dd>
        <dt>I / Backspace</dt><dd>Entra nel chip / Torna al livello precedente</dd>
        <dt>V</dt><dd>Inquadra tutto il circuito</dd>
        <dt>R / F</dt><dd>Ruota anteprima / componente puntato</dd>
        <dt>C</dt><dd>Scorri i fili sotto il mirino</dd>
        <dt>X</dt><dd>Annulla selezione o cablaggio, oppure libera la sonda</dd>
        <dt>G · PagSu / PagGiù</dt><dd>Posa libera e quota dei componenti</dd>
      </dl>
    </details>
  </div>
  <div id="items" hidden>
    <p>Scegli uno slot, poi il pezzo da assegnare. Clic destro su un chip per eliminarlo.</p>
    <ol id="inventory-bar" aria-label="Slot da assegnare"></ol>
    <div id="catalogue"></div>
    <button id="inventory-done" class="primary" type="button">Torna al mondo</button>
  </div>
  <form id="chip-form" hidden>
    <p id="chip-ports"></p>
    <label for="chip-name">Nome</label>
    <input id="chip-name" name="name" autocomplete="off" maxlength="${MAX_NAME_LENGTH}" required />
    <div class="menu-buttons"><button type="submit" class="primary">Salva chip</button><button id="back" type="button">Torna alla selezione</button></div>
  </form>
  <form id="port-form" hidden>
    <label for="port-name">Nome</label>
    <input id="port-name" name="name" autocomplete="off" maxlength="${MAX_NAME_LENGTH}" />
    <button type="submit" class="primary">Salva nome</button>
  </form>
  <form id="bus-form" hidden>
    <p id="bus-hint"></p>
    <input id="bus-value" aria-label="Valore" spellcheck="false" autocomplete="off" required />
    <div id="bus-tools">
      <button type="button" data-step="-1">−1</button><button type="button" data-step="1">+1</button>
      <button type="button" data-step="0">Azzera</button>
    </div>
    <div id="bus-bits"></div>
    <label id="bus-direction"><input id="merge" type="checkbox" /> Unisci le sezioni in un bus</label>
    <div id="bus-options">
      <label>Formato <select id="format"><option>DEC</option><option>HEX</option><option>BIN</option><option>LED</option></select></label>
      <label><input id="signed" type="checkbox" /> Decimale con segno</label>
    </div>
    <button class="primary" type="submit">Conferma</button>
  </form>
  <div id="menu-error"  role="status" hidden></div>
</dialog>`

export const names = { wire: 'Filo', lever: 'Input', lamp: 'Output', splitter: 'Splitter', nand: 'NAND', probe: 'Sonda' }
export const probeIcon = `<svg viewBox="0 0 56 56" aria-hidden="true"><path fill="#383f41" d="m8 34 9-9 10 10-9 9z"/><path fill="#619b90" d="M17 25 36 6l12 12-21 17z"/><path fill="#bee1c9" d="m21 25 15-15 4 4-15 15z"/><path fill="#abc2bd" d="m8 34 6 6-7 7-5 1 1-5z"/></svg>`
