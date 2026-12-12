import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'

// Run only against a disposable local seed with REDSTONE_PASSWORD set.
const url = new URL(process.env.LAB_URL ?? 'http://127.0.0.1:2567')
assert(['localhost','127.0.0.1'].includes(url.hostname))
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
const errors = []
try {
  for (const visit of [true, false]) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    page.setDefaultTimeout(15000)
    page.on('pageerror', e => { console.error(e); errors.push(e) })
    const get = selector => page.locator(selector)
    const click = id => get('#' + id).click()
    await page.goto(url.href)
    await get('#auth-user').fill(process.env.REDSTONE_USER ?? 'laboratorio')
    await get('#auth-password').fill(process.env.REDSTONE_PASSWORD)
    await click('auth-submit')
    await page.getByRole('button', { name: (visit ? 'Visita' : 'Apri') + ' CPU 32 bit', exact: true }).click()
    await click('enter')
    await page.waitForFunction(() => !!document.pointerLockElement)
    await page.keyboard.press('l')
    await get('#ide').waitFor()
    await get('#speed').selectOption('50000')
    if (visit) {
      await get('#filename').fill('Somma IDE')
      await click('save')
      await expect(get('#notice')).toContainText('Salvato')
    } else {
      await expect(get('#files')).toContainText('Somma IDE')
      await get('#files').selectOption({ label: 'Somma IDE' })
    }
    await expect(get('#machine')).toContainText('0x0C000000')
    await click('load')
    await expect(get('#status')).toContainText('In pausa')
    await click('tick')
    await click('cycle')
    await expect(get('#status')).toContainText('Esecuzione')
    await click('instruction')
    await expect(get('#status')).toContainText('PC 1')
    await get('#machine .cm-lineNumbers').getByText('003', { exact: true }).click()
    await click('pause')
    await expect(get('#status')).toContainText('Breakpoint')
    await get('#machine .cm-lineNumbers').getByText('003', { exact: true }).click()
    await click('pause')
    await expect(get('#status')).toContainText('Terminato')
    await expect(get('#stdout')).toHaveText('16')
    if (process.env.LAB_SCREENSHOT) await page.screenshot({ path: process.env.LAB_SCREENSHOT })
    await click('world')
    await page.waitForFunction(() => !!document.pointerLockElement)
    await page.keyboard.press('/')
    await get('#chat-input').fill('/program')
    await get('#chat-input').press('Enter')
    await click('stop')
    await expect(get('#status')).toHaveText('Pronto')
    await get('#stdin').fill('')
    await click('run')
    await expect(get('#stdout')).toHaveText('0')
    console.log(visit ? 'Visita OK' : 'Colyseus OK')
    await page.close()
  }
  assert.deepEqual(errors, [])
} finally { await browser.close() }
