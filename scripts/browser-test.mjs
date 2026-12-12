import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'

// Use only the controls of the game. Data attributes expose aim and movement for assertions.
const url = new URL(process.env.LAB_URL ?? 'http://127.0.0.1:5173/')
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL ?? 'chrome',
  args: ['--enable-unsafe-swiftshader']
})
const viewport = { width: 1280, height: 800 }
const external = []
const errors = []

async function newContext() {
  const context = await browser.newContext({ viewport })
  await context.route('**/*', route => {
    const target = new URL(route.request().url())
    if (target.origin === url.origin) return route.continue()
    external.push(target.href)
    return route.abort()
  })
  return context
}

async function game(context) {
  const page = await context.newPage()
  page.setDefaultTimeout(4500)
  page.on('pageerror', err => errors.push(err.message))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  await page.goto(url.href)
  const canvas = page.locator('#scene')
  const root = page.locator('html')
  let mouseX = 0
  let mouseY = 0
  const press = async key => page.keyboard.press(key)
  const pose = async () => (await canvas.getAttribute('data-pose')).split(',').map(Number)
  const wait = (predicate, arg) => page.waitForFunction(predicate, arg, { timeout: 4500 })
  const locked = () => wait(() => !!document.pointerLockElement && document.body.classList.contains('locked'))
  const unlocked = () => wait(() => !document.pointerLockElement && !document.body.classList.contains('locked'))
  const count = async key => Number(await root.getAttribute('data-' + key))
  const tick = () => count('tick')
  const state = (key, value) => wait(([key, value]) => Number(document.documentElement.dataset[key]) === value, [key, value])
  const sceneHas = (key, value) => wait(([key, value]) => document.querySelector('#scene').dataset[key] === value, [key, value])
  const paused = () => page.locator('#paused').waitFor({ state: 'visible' })

  async function doubleJump() {
    await press('Space')
    await press('Space')
  }

  async function button(selector) {
    const el = page.locator(selector)
    await el.waitFor({ state: 'visible' })
    const { x, y, width, height } = await el.boundingBox()
    mouseX = Math.round(x + width / 2)
    mouseY = Math.round(y + height / 2)
    await page.mouse.click(mouseX, mouseY)
  }
  async function aim(point) {
    const [x, y, z, yaw, pitch] = await pose()
    const dx = point[0] - x
    const dy = point[1] - y - 1.62
    const dz = point[2] - z
    const targetYaw = Math.atan2(-dx, -dz)
    const targetPitch = Math.atan2(dy, Math.hypot(dx, dz))
    const turn = targetYaw - yaw - Math.round((targetYaw - yaw) / (Math.PI * 2)) * Math.PI * 2
    mouseX += Math.round(-turn / 0.0025)
    mouseY += Math.round((pitch - targetPitch) / 0.0025)
    await page.mouse.move(mouseX, mouseY)
    await wait(([yaw, pitch]) => {
      const current = document.querySelector('#scene').dataset.pose.split(',').map(Number)
      return Math.abs(Math.sin((current[3] - yaw) / 2)) < 0.002 &&
        Math.abs(current[4] - pitch) < 0.004
    }, [targetYaw, targetPitch])
  }
  async function click(button = 'left') {
    await page.mouse.down({ button })
    await page.mouse.up({ button })
  }
  async function target(key, value, point) {
    await aim(point)
    try { await sceneHas(key, value) } catch {
      throw Error('Mirino su ' + point.join(',') + ', atteso ' + key + '=' + value +
        ', ottenuto ' + JSON.stringify(await canvas.evaluate(el => ({ ...el.dataset }))))
    }
  }
  async function place(slot, [x, y, z]) {
    const total = await count('blocks')
    await press(String(slot))
    await target('target', [x, y, z].join(','), [x, y, z])
    await click()
    await state('blocks', total + 1)
  }
  async function connect(from, to, { difference = 1, bends = [], attachment = 'contact' } = {}) {
    const total = await count('wires')
    await press('1')
    await target(attachment, ...from)
    await click()
    for (const point of bends) {
      await aim(point)
      await click()
    }
    await target('contact', ...to)
    await click()
    await state('wires', total + difference)
  }
  async function toggle(pos) {
    await target('block', pos.join(','), [pos[0], pos[1] + 0.65, pos[2]])
    await press('q')
  }
  async function step(n = 1) {
    for (let i = 0; i < n; i++) {
      const previous = await tick()
      await press('o')
      await state('tick', previous + 1)
      await paused()
    }
  }
  async function verifyBit(end, bit) {
    await press('5')
    await target('contact', ...end)
    await wait(bit => document.querySelector('#probe:not([hidden]) #probe-bit')?.textContent === String(bit), bit)
  }
  async function menu() {
    await press('Escape')
    await unlocked()
    await page.locator('#menu:visible').waitFor()
  }
  async function resume() {
    await button('#resume')
    await locked()
  }
  async function project(id) {
    await menu()
    await button('#project')
    await state('world', id)
    await state('blocks', 0)
    await state('wires', 0)
    await resume()
  }
  async function save(name, total) {
    await menu()
    await button('#create')
    await page.locator('#chip-name').fill(name)
    await button('#chip-form button[type=submit]')
    await state('world', 1)
    await state('library', total)
  }
  async function equip(slot, id) {
    await press('e')
    await unlocked()
    await page.locator('#items:visible').waitFor()
    await button('#inventory-bar button[data-slot="' + slot + '"]')
    await button('#catalogue button[data-item="' + id + '"]')
    await button('#inventory-done')
    await locked()
  }
  const lamp = (id, x, z) => [id + ':A', [x - 0.46, 0.43, z]]
  const lever = (id, x, z) => [id + ':Y', [x + 0.46, 0.43, z]]
  return {
    page, canvas, press, pose, wait, tick, count, state, sceneHas, paused, doubleJump,
    button, aim, target, click, place, connect, toggle, step, verifyBit, menu, resume, project, save, equip, lamp, lever, locked, unlocked
  }
}

async function eightWires(g) {
  const { page, press, pose, wait, count, state, button, aim, target, click, paused, doubleJump,
    place, connect, toggle, step, verifyBit, lamp, lever, locked } = g
  await button('#enter')
  await locked()
  await press('p')
  await paused()
  await doubleJump()
  await page.locator('#flight').waitFor({ state: 'visible' })
  // Stop short of the fourth wire so the tap stays inside the camera's pitch range.
  await page.keyboard.down('w')
  await wait(() => Number(document.querySelector('#scene').dataset.pose.split(',')[2]) < 3.9)
  await page.keyboard.up('w')
  await page.keyboard.down('Space')
  await wait(() => Number(document.querySelector('#scene').dataset.pose.split(',')[1]) > 2.7)
  await page.keyboard.up('Space')
  for (let lane = 0; lane < 8; lane++) {
    await place(2, [-4, 0, lane])
    await place(3, [4, 0, lane])
  }
  for (let lane = 0; lane < 8; lane++) {
    await connect(lever('b' + (1 + 2 * lane), -4, lane), lamp('b' + (2 + 2 * lane), 4, lane))
  }
  await press('3')
  await press('g')
  const altitude = Math.round((await pose())[1])
  for (let i = 1; i < altitude; i++) await press('PageDown')
  await place(3, [1, 1, 3])
  await connect(['w20', [0, 0.43, 3]], ['b25:A', [0.54, 1.43, 3]], { difference: 2, attachment: 'wire' })
  await place(2, [0, 0, 9])
  for (let turn = 0; turn < 3; turn++) await press('r')
  await place(3, [0, 0, -2])
  const overLever = lever('b29', 0, 9)
  const overLamp = ['b30:A', [0, 0.43, -1.54]]
  await press('1')
  await target('contact', ...overLever)
  await click()
  await press('g')
  await press('PageUp')
  const [px, py, pz] = await pose()
  const knots = []
  for (const point of [[0.08, 2.6, pz + 4], [0.08, 2.6, pz - 4]]) {
    await aim(point)
    await click()
    const waypoint = (await g.canvas.getAttribute('data-waypoint')).split(',').map(Number)
    knots.push(waypoint)
    assert.ok(waypoint[1] > 1.5 && Math.abs(waypoint[0] - px) < 0.5 && waypoint[1] < py + 1.62)
  }
  await target('contact', ...overLamp)
  await click()
  await state('wires', 11)

  await press('5')
  const eye = py + 1.62
  const projected = knots.map(([x, y, z]) => {
    const scale = (eye - 0.43) / (eye - y)
    return [px + (x - px) * scale, pz + (z - pz) * scale]
  })
  const weight = (3 - projected[0][1]) / (projected[1][1] - projected[0][1])
  await aim([projected[0][0] + weight * (projected[1][0] - projected[0][0]), 0.43, 3])
  await wait(() => Number(document.querySelector('#scene').dataset.candidates) >= 2)
  const before = await g.canvas.getAttribute('data-wire')
  await press('c')
  await wait(before => document.querySelector('#scene').dataset.wire !== before, before)
  assert.equal(await page.locator('#hotbar .selected').getAttribute('data-item'), 'probe')
  await target('wire', 'w20', [-1, 0.43, 3])
  await click()
  await page.getByText('Leva → 2 ingressi · 3 tratti · Fissata', { exact: false }).waitFor()
  await toggle([-4, 0, 3])
  await step()
  assert.equal(await page.locator('#probe-bit').textContent(), '1')
  await aim([px, eye, pz - 3])
  await page.keyboard.down('d')
  await wait(() => Number(document.querySelector('#scene').dataset.pose.split(',')[0]) > 0.7)
  await page.keyboard.up('d')
  await target('contact', ...lamp('b8', 4, 3))
  assert.equal(await page.locator('#probe-bit').textContent(), '1')
  await target('contact', 'b25:A', [0.54, 1.43, 3])
  assert.equal(await page.locator('#probe-bit').textContent(), '1')
  if (process.env.LAB_SCREENSHOT)
    await page.screenshot({ path: process.env.LAB_SCREENSHOT })
  await press('x')
  await verifyBit(overLamp, 0)
  await toggle([0, 0, 9])
  await step()
  await verifyBit(overLamp, 1)
  await verifyBit(lamp('b8', 4, 3), 1)
  await verifyBit(lamp('b10', 4, 4), 0)

  await press('1')
  await target('contact', ...lever('b7', -4, 3))
  await click()
  await target('contact', ...overLever)
  await click()
  await page.getByText('La rete ha già un’uscita pilota.', { exact: true }).waitFor()
  assert.equal(await count('wires'), 11)
  await press('x')
  console.log('Otto fili paralleli, scavalcamento, giunzione del quarto, sonda fissata e rifiuto di due piloti verificati.')

  const blocks = await count('blocks')
  await place(4, [-2, 0, 3])
  await press('5')
  // Sample the lateral detour away from the rotated NAND output.
  await target('wire', 'w20', [-1.25, 0.43, 2.375])
  await click()
  assert.equal(await page.locator('#probe-bit').textContent(), '1')
  await target('block', '-2,0,3', [-2, 0.53, 3.2])
  await click('right')
  await state('blocks', blocks)
  await target('wire', 'w20', [-2, 0.43, 3])
  console.log('Ricalcolo e puntamento del filo verificati dopo posa e rimozione dell’ostacolo.')
}

try {
  const context = await newContext()
  const g = await game(context)
  const { page, press, pose, wait, tick, count, state, button, target, click, place, paused, doubleJump,
    connect, toggle, step, verifyBit, menu, resume, project, save, equip, lamp, lever, locked, unlocked } = g

  await state('blocks', 0)
  assert.equal(await page.locator('#hud').getByText(/Laboratorio|Tick \d+/).count(), 0)
  await button('#enter')
  await locked()
  await menu()
  const rate = page.getByRole('spinbutton', { name: 'tick/s' })
  await rate.fill('12.5')
  await rate.press('Enter')
  assert.equal(await rate.evaluate(input => input.validity.stepMismatch), true)
  await rate.fill('37')
  const initialTick = await tick()
  await wait(initial => Number(document.documentElement.dataset.tick) >= initial + 2, initialTick)
  assert.equal(await rate.inputValue(), '37')
  await rate.press('Enter')
  await resume()
  await menu()
  assert.equal(await rate.inputValue(), '37')
  await resume()
  await page.keyboard.down('w')
  await wait(() => Number(document.querySelector('#scene').dataset.pose.split(',')[2]) < 5.2)
  await page.keyboard.up('w')
  await page.keyboard.down('s')
  await wait(() => Number(document.querySelector('#scene').dataset.pose.split(',')[2]) > 5.9)
  await page.keyboard.up('s')
  await press('Space')
  await wait(() => Number(document.querySelector('#scene').dataset.pose.split(',')[1]) > 0.25)
  await wait(() => Number(document.querySelector('#scene').dataset.pose.split(',')[1]) < 0.015)
  await doubleJump()
  await page.locator('#flight').waitFor({ state: 'visible' })
  await page.keyboard.down('Space')
  await wait(() => Number(document.querySelector('#scene').dataset.pose.split(',')[1]) > 2)
  await page.keyboard.up('Space')
  const flightHeight = (await pose())[1]
  await page.keyboard.down('ShiftLeft')
  await wait(height => Number(document.querySelector('#scene').dataset.pose.split(',')[1]) < height - 0.6, flightHeight)
  await page.keyboard.up('ShiftLeft')
  await page.locator('#flight').waitFor({ state: 'visible' })
  await doubleJump()
  await page.locator('#flight').waitFor({ state: 'hidden' })
  await wait(() => Number(document.querySelector('#scene').dataset.pose.split(',')[1]) < 0.015)
  await press('e')
  await unlocked()
  await page.locator('#items:visible').waitFor()
  await page.keyboard.press('r')
  await button('#inventory-bar button[data-slot="2"]')
  await button('#catalogue button[data-item="lever"]')
  await state('blocks', 0)
  await button('#inventory-done')
  await locked()
  await press('p')
  await paused()

  await place(2, [-2, 0, 3])
  await place(3, [0, 0, 3])
  await connect(lever('b1', -2, 3), lamp('b2', 0, 3))
  await target('block', '-2,0,3', [-2, 0.65, 3])
  await press('f')
  await step()
  await verifyBit(lamp('b2', 0, 3), 0)
  await toggle([-2, 0, 3])
  await step()
  await verifyBit(lamp('b2', 0, 3), 1)
  await press('3')
  await press('r')
  await press('r')
  await press('r')
  await place(3, [2, 0, 3])
  await target('contact', 'b4:A', [2, 0.43, 3.46])
  await target('block', '2,0,3', [2, 0.55, 3])
  await press('t')
  await target('contact', 'b4:A', [1.54, 0.43, 3])
  await target('block', '2,0,3', [2, 0.6, 3])
  await click('right')
  await state('blocks', 2)
  const [groundX, groundY, groundZ] = await pose()
  await g.aim([groundX, groundY + 1.62, groundZ - 3])
  await page.keyboard.down('w')
  await wait(() => Number(document.querySelector('#scene').dataset.pose.split(',')[2]) < 3.83)
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.ok((await pose())[2] >= 3.77)
  await page.keyboard.up('w')
  await page.keyboard.down('s')
  await wait(() => Number(document.querySelector('#scene').dataset.pose.split(',')[2]) > 5.9)
  await page.keyboard.up('s')
  await press('r')
  const mainTick = await tick()
  const mainPose = await pose()
  console.log('Movimento, salto, doppio salto, discesa in volo, caduta, Q, campo tick/s e inventario verificati.')

  await project(2)
  await place(2, [-2, 0, 2])
  await place(4, [0, 0, 1])
  await place(3, [2, 0, 2])
  await target('block', '-2,0,2', [-2, 0.65, 2])
  await press('e')
  await unlocked()
  const portName = page.getByRole('textbox', { name: 'Nome della porta' })
  assert.equal(await page.locator('#dialog-title').textContent(), 'Nome dell’ingresso')
  await portName.pressSequentially('Segnale')
  await button('#port-form button[type=submit]')
  await locked()
  await target('contact', ...lamp('b3', 2, 2))
  await press('e')
  await unlocked()
  assert.equal(await page.locator('#dialog-title').textContent(), 'Nome dell’uscita')
  await portName.fill('Risultato')
  await button('#port-form button[type=submit]')
  await locked()
  await connect(lever('b1', -2, 2), ['b2:A', [-0.46, 0.43, 1.24]])
  await connect(lever('b1', -2, 2), ['b2:B', [-0.46, 0.43, 0.76]])
  await connect(['b2:Y', [0.46, 0.43, 1]], lamp('b3', 2, 2))
  await step()
  await verifyBit(lamp('b3', 2, 2), 1)
  await toggle([-2, 0, 2])
  await step()
  await verifyBit(lamp('b3', 2, 2), 1)
  await step()
  await verifyBit(lamp('b3', 2, 2), 0)
  await save('Invertitore', 1)
  assert.equal(await tick(), mainTick)
  assert.deepEqual(await pose(), mainPose)
  await state('blocks', 2)
  await resume()
  await verifyBit(lamp('b2', 0, 3), 1)
  await equip(6, 'chip-1')
  await place(2, [-2, 0, -1])
  await place(6, [0, 0, -2])
  await place(3, [2, 0, -1])
  await target('contact', 'b6:I1', [-0.46, 0.43, -2])
  await wait(() => document.querySelector('#context').textContent.includes('Invertitore · Ingresso Segnale'))
  await target('contact', 'b6:O1', [0.46, 0.43, -2])
  await wait(() => document.querySelector('#context').textContent.includes('Invertitore · Uscita Risultato'))
  await connect(lever('b5', -2, -1), ['b6:I1', [-0.46, 0.43, -2]])
  await connect(['b6:O1', [0.46, 0.43, -2]], lamp('b7', 2, -1))
  await step()
  await verifyBit(lamp('b7', 2, -1), 1)
  await toggle([-2, 0, -1])
  await step(2)
  await verifyBit(lamp('b7', 2, -1), 0)
  console.log('Progetto vuoto, NAND cablata, pausa e passo, chip piazzato e ripristino del banco verificati.')

  await project(3)
  await place(2, [-2, 0, 2])
  await place(6, [0, 0, 1])
  await place(3, [2, 0, 2])
  await connect(lever('b1', -2, 2), ['b2:I1', [-0.46, 0.43, 1]])
  await connect(['b2:O1', [0.46, 0.43, 1]], lamp('b3', 2, 2))
  await step()
  await verifyBit(lamp('b3', 2, 2), 1)
  await save('Invertitore annidato', 2)
  await resume()
  await equip(7, 'chip-2')
  const [x, y, z] = await pose()
  await g.aim([x, y + 1.62, z - 3])
  await page.keyboard.down('d')
  await wait(() => Number(document.querySelector('#scene').dataset.pose.split(',')[0]) > 3.9)
  await page.keyboard.up('d')
  await place(2, [2, 0, 3])
  await place(7, [4, 0, 2])
  await place(3, [6, 0, 3])
  await connect(lever('b10', 2, 3), ['b11:I1', [3.54, 0.43, 2]])
  await connect(['b11:O1', [4.46, 0.43, 2]], lamp('b12', 6, 3))
  await step()
  await verifyBit(lamp('b12', 6, 3), 1)
  await toggle([2, 0, 3])
  await step(2)
  await verifyBit(lamp('b12', 6, 3), 0)
  const beforeDiscard = await tick()
  const blocksBeforeDiscard = await count('blocks')
  await project(4)
  await place(3, [0, 0, 2])
  await menu()
  await button('#discard')
  await state('world', 1)
  await state('blocks', blocksBeforeDiscard)
  assert.equal(await tick(), beforeDiscard)
  assert.equal(await count('library'), 2)
  console.log('Chip annidato costruito, salvato e provato. Abbandono del progetto verificato.')

  const other = await newContext()
  const independent = await game(other)
  await independent.state('library', 0)
  await independent.state('blocks', 0)
  assert.equal(await count('library'), 2)
  await eightWires(independent)
  await other.close()
  await page.bringToFront()
  await page.reload()
  await state('library', 0)
  await state('blocks', 0)
  await state('wires', 0)
  assert.deepEqual(external, [])
  assert.deepEqual(errors, [])
  console.log('Sessione indipendente, refresh a banco vuoto e zero richieste esterne verificati.')
} finally {
  await browser.close()
}
