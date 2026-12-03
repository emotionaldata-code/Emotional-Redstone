import { MAX_RATE } from './session'
import { MAX_NAME_LENGTH } from './world'

export const markup = `
<canvas id="scene" aria-label="Mondo 3D del laboratorio"></canvas>
<div id="hud">
  <div id="reticle" aria-hidden="true"></div>
  <div id="feedback" role="status" hidden></div>
  <div class="equipment">
    <div id="context" aria-live="off"></div>
    <div id="probe" hidden><strong id="probe-bit"></strong><span id="probe-detail"></span></div>
    <ol id="hotbar" aria-label="Hotbar"></ol>
    <div class="shortcuts">
      <span><kbd>E</kbd> <span id="e-action">Inventario</span></span><span><kbd>Esc</kbd> Menu</span>
      <span id="paused" hidden>In pausa</span><span id="flight" hidden>Volo creativo</span>
    </div>
  </div>
</div>
<div id="start">
  <button id="enter" type="button" disabled>Entra nel laboratorio</button>
  <p>WASD per muoverti · Mouse per guardare</p>
</div>
<dialog id="dialog" aria-labelledby="dialog-title">
  <header><h2 id="dialog-title"></h2><button id="close" type="button" aria-label="Chiudi">×</button></header>
  <div id="menu" hidden>
    <div class="menu-buttons">
      <button id="resume" class="primary" type="button">Riprendi</button>
      <button id="inventory" type="button">Inventario</button>
      <button id="project" type="button">Nuovo progetto chip</button>
      <button id="create" type="button" hidden>Crea chip</button>
      <button id="discard" type="button" hidden>Abbandona progetto</button>
    </div>
    <section class="simulation-controls" aria-label="Simulazione">
      <button id="run" type="button">Pausa</button>
      <button id="step" type="button">Avanza di un tick</button>
      <label class="rate"><input id="rate" type="number" min="1" max="${MAX_RATE}" step="1" required /> tick/s</label>
    </section>
    <details>
      <summary>Comandi</summary>
      <dl class="controls">
        <dt>WASD · Spazio</dt><dd>Cammina e salta</dd>
        <dt>Doppio Spazio</dt><dd>Attiva o disattiva il volo</dd>
        <dt>Spazio / Maiusc</dt><dd>Sali o scendi in volo</dd>
        <dt>1–8 · Rotella</dt><dd>Seleziona uno slot</dd>
        <dt>Clic sinistro / destro</dt><dd>Posa o cabla / Rimuovi</dd>
        <dt>E</dt><dd>Inventario o nome della porta puntata nel progetto chip</dd>
        <dt>Q</dt><dd>Aziona la leva puntata</dd>
        <dt>R / T</dt><dd>Ruota anteprima / componente puntato</dd>
        <dt>C</dt><dd>Scorri i fili sotto il mirino</dd>
        <dt>X</dt><dd>Annulla cablaggio o libera la sonda</dd>
        <dt>G · PagSu / PagGiù</dt><dd>Posa libera, cambia quota o distanza del nodo</dd>
        <dt>P / O</dt><dd>Pausa o ripresa / Avanza di un tick</dd>
      </dl>
    </details>
    <details id="examples">
      <summary>Esempi per un banco vuoto</summary>
      <div class="example-buttons">
        <button data-example="nand" type="button">NAND</button>
        <button data-example="xor" type="button">XOR</button>
        <button data-example="half" type="button">Mezzo sommatore</button>
        <button data-example="full" type="button">Sommatore completo</button>
        <button data-example="clock" type="button">Clock</button>
        <button data-example="register" type="button">Registro D</button>
        <button data-example="compare" type="button">XOR a confronto</button>
      </div>
    </details>
  </div>
  <div id="items" hidden>
    <p>Scegli uno slot, poi il pezzo da assegnare.</p>
    <ol id="inventory-bar" aria-label="Slot da assegnare"></ol>
    <div id="catalogue"></div>
    <button id="inventory-done" class="primary" type="button">Torna al mondo</button>
  </div>
  <form id="chip-form" hidden>
    <p id="chip-ports"></p>
    <label for="chip-name">Nome del chip</label>
    <input id="chip-name" name="name" autocomplete="off" maxlength="${MAX_NAME_LENGTH}" required />
    <div class="menu-buttons"><button type="submit" class="primary">Salva e torna al laboratorio</button><button id="back" type="button">Indietro</button></div>
  </form>
  <form id="port-form" hidden>
    <label for="port-name">Nome della porta</label>
    <input id="port-name" name="name" autocomplete="off" maxlength="${MAX_NAME_LENGTH}" placeholder="Nome automatico" />
    <div class="menu-buttons"><button type="submit" class="primary">Salva</button><button id="cancel-port" type="button">Annulla</button></div>
  </form>
  <div id="menu-error" role="status" hidden></div>
</dialog>`

export const names = { wire: 'Filo', lever: 'Leva', lamp: 'Lampada', nand: 'NAND', probe: 'Sonda' }
export const probeIcon = `<svg viewBox="0 0 56 56" aria-hidden="true"><path fill="#383f41" d="m8 34 9-9 10 10-9 9z"/><path fill="#619b90" d="M17 25 36 6l12 12-21 17z"/><path fill="#bee1c9" d="m21 25 15-15 4 4-15 15z"/><path fill="#abc2bd" d="m8 34 6 6-7 7-5 1 1-5z"/></svg>`
