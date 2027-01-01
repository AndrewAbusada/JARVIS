import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { Database } from '../../src/main/database'
import { Jarvis } from './helpers'

let jarvis: Jarvis
let app: ElectronApplication
let page: Page

async function launch(...args: string[]): Promise<void> {
  await jarvis.launch({ args })
  ;({ app, page } = jarvis)
}
const windowState = () => jarvis.windowState()
const stateName = () => jarvis.state()
const shot = (name: string) => jarvis.shot(name)

test.beforeEach(() => {
  jarvis = new Jarvis()
})
test.afterEach(() => jarvis.finish())

test('opens in standby with real readings, no invented content and no page errors', async () => {
  await launch()
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))
  await page.reload()
  await expect(stateName()).toHaveText('Standby')
  await expect(page.getByRole('heading', { name: 'Set up JARVIS' })).toBeVisible()
  await expect(page.locator('.reading-value').first()).toHaveText(/^\d+%$/, { timeout: 10_000 })
  const total = await app.evaluate(() => process.getSystemMemoryInfo().total / 1024 ** 2)
  await expect(page.locator('.reading-detail').nth(1)).toContainText(`of ${total.toFixed(1)} GB`)
  await page.getByRole('button', { name: 'History' }).click()
  await expect(page.getByText('No conversations yet.')).toBeVisible()
  expect(errors).toEqual([])
})

test('the core is really animated', async () => {
  await launch()
  const picture = () => page.locator('canvas').evaluate((c: HTMLCanvasElement) => c.toDataURL())
  // It powers up from nothing.
  await expect.poll(async () => (await picture()).length).toBeGreaterThan(20_000)
  const first = await picture()
  await expect.poll(picture).not.toBe(first)
})

test('the page has no direct access to the computer', async () => {
  await launch()
  const reach = await page.evaluate(() => ({
    require: typeof (globalThis as Record<string, unknown>)['require'],
    process: typeof (globalThis as Record<string, unknown>)['process'],
    popup: window.open('https://example.com')
  }))
  expect(reach).toEqual({ require: 'undefined', process: 'undefined', popup: null })
  const camera = await page.evaluate(() =>
    navigator.mediaDevices.getUserMedia({ video: true }).then(() => 'allowed', (e: Error) => e.name)
  )
  expect(camera).toBe('NotAllowedError')
})

test('mute is saved, and blocks the microphone', async () => {
  await launch()
  await page.getByRole('button', { name: 'Mute microphone', exact: true }).click()
  await expect(stateName()).toHaveText('Muted')
  const attempt = await page.evaluate(() =>
    navigator.mediaDevices.getUserMedia({ audio: true }).then(() => 'allowed', (e: Error) => e.name)
  )
  expect(attempt).toBe('NotAllowedError')
  await app.close()
  await launch()
  await expect(stateName()).toHaveText('Muted')
  await page.getByRole('button', { name: 'Unmute microphone' }).click()
  await expect(stateName()).toHaveText('Standby')
})

test('microphone test listens for real, and muting stops it', async () => {
  await launch()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Test microphone' }).click()
  await expect(stateName()).toHaveText('Listening')
  await expect(page.locator('.mic-status')).toHaveText('Microphone on for a test')
  await shot('mic-test')
  await page.getByRole('button', { name: 'Mute microphone', exact: true }).click()
  await expect(stateName()).toHaveText('Muted')
  await expect(page.getByRole('button', { name: 'Test microphone' })).toBeDisabled()
  await page.getByRole('button', { name: 'Unmute microphone' }).click()
  await expect(stateName()).toHaveText('Standby')
  await page.getByRole('button', { name: 'Test microphone' }).click()
  await expect(stateName()).toHaveText('Listening')
  await page.getByRole('button', { name: 'History' }).click()
  await expect(stateName()).toHaveText('Standby')
})

test('the chime plays and returns to standby', async () => {
  await launch()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Play a chime' }).click()
  await expect(stateName()).toHaveText('Speaking')
  await expect(stateName()).toHaveText('Standby')
})

test('previews all six states without changing the real one', async () => {
  await launch()
  await page.getByRole('button', { name: 'Settings' }).click()
  for (const name of ['Standby', 'Listening', 'Thinking', 'Speaking', 'Muted', 'Error']) {
    await page.getByRole('group', { name: 'Preview the six states' }).getByRole('button', { name }).click()
    await expect(stateName()).toHaveText(name)
    await expect(page.getByText('Preview only')).toBeVisible()
    await page.waitForTimeout(1300) // Let the look finish blending for the picture.
    await shot(`state-${name.toLowerCase()}`)
    const real = await page.evaluate(() => window.jarvis.getSnapshot())
    expect(real.state).toBe('standby')
    await expect(page.locator('.mic-status')).toHaveText('Microphone not in use')
  }
  await page.getByRole('button', { name: 'End preview' }).click()
  await expect(page.getByText('Preview only')).toBeHidden()
})

test('changes the shortcut, and explains one that is unusable', async () => {
  await launch()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.locator('.keys').click()
  await page.keyboard.press('Control+Alt+Shift+K')
  await expect(page.locator('.keys')).toHaveText('CtrlAltShiftK')
  const registered = () =>
    app.evaluate(({ globalShortcut }) => ['Control+Alt+Shift+K', 'Control+Alt+J'].map((s) => globalShortcut.isRegistered(s)))
  expect(await registered()).toEqual([true, false])
  const refused = await page.evaluate(() => window.jarvis.setShortcut('Shift+J'))
  expect(refused.ok).toBe(false)
  expect(await registered()).toEqual([true, false])
})

test('settings survive a restart', async () => {
  await launch()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByLabel('Stay on top of other windows').check()
  await page.getByLabel('JARVIS volume').fill('35')
  await expect(page.locator('output[for=volume]')).toHaveText('35%')
  await expect.poll(async () => (await windowState()).onTop).toBe(true)
  await app.close()
  await launch()
  expect((await windowState()).onTop).toBe(true)
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.locator('output[for=volume]')).toHaveText('35%')
})

test('closing hides to the tray, and a second start brings the window back', async () => {
  await launch()
  await expect.poll(async () => (await windowState()).visible).toBe(true)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close())
  await expect.poll(async () => (await windowState()).visible).toBe(false)
  await app.evaluate(({ app }) => app.emit('second-instance'))
  await expect.poll(async () => (await windowState()).visible).toBe(true)
})

test('starts without a window when Windows launches it at sign-in', async () => {
  await launch('--hidden')
  await page.waitForTimeout(1000)
  expect((await windowState()).visible).toBe(false)
})

test('shows, opens and deletes saved conversations', async () => {
  const seed = new Database(join(jarvis.data, 'jarvis.db'))
  const id = seed.startConversation('Test conversation')
  seed.addMessage(id, 'user', 'Test question')
  seed.addMessage(id, 'assistant', 'Test answer')
  seed.close()
  await launch()
  await page.getByRole('button', { name: 'History' }).click()
  await page.getByRole('button', { name: /Test conversation.*2 messages/ }).click()
  await expect(page.getByText('Test answer')).toBeVisible()
  await page.getByRole('button', { name: 'Delete conversation' }).click()
  await page.getByRole('button', { name: 'Delete for good' }).click()
  await expect(page.getByText('No conversations yet.')).toBeVisible()
})

test('memories can be added, edited, deleted and cleared, and survive a restart', async () => {
  await launch()
  const open = (): Promise<void> => page.getByRole('button', { name: 'Memory' }).click()
  const add = async (text: string): Promise<void> => {
    await page.getByLabel('New memory').fill(text)
    await page.getByRole('button', { name: 'Add' }).click()
  }
  await open()
  await expect(page.getByText('Nothing saved yet.')).toBeVisible()
  await add('Your password is swordfish.')
  await expect(page.getByRole('alert')).toContainText("don't save passwords")
  await add('You like tea.')
  await add('You live in Phoenix.')
  await expect(page.locator('.memories li')).toHaveCount(2)
  await page.getByRole('button', { name: 'Edit: You like tea.' }).click()
  await page.getByLabel('Edit memory').fill('You like coffee.')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('You like coffee.')).toBeVisible()
  await page.waitForTimeout(500)
  await shot('memory')
  await app.close()
  await launch()
  await open()
  const coffee = page.locator('.memories li').filter({ hasText: 'You like coffee.' })
  await coffee.getByRole('button', { name: 'Delete' }).click()
  await coffee.getByRole('button', { name: 'Delete for good' }).click()
  await expect(coffee).toHaveCount(0)
  await expect(page.getByText('You live in Phoenix.')).toBeVisible()
  await page.getByRole('button', { name: 'Clear memory' }).click()
  await page.getByRole('button', { name: 'Forget everything for good' }).click()
  await expect(page.getByText('Nothing saved yet.')).toBeVisible()
})

test('permissions are saved, and commands can be added and deleted', async () => {
  await launch()
  await page.getByRole('button', { name: 'Control' }).click()
  await expect(page.getByText('Nothing yet. Try')).toBeVisible()
  // Typing and clicking can never be set to happen without asking.
  await expect(page.getByLabel('Typing and clicking').locator('option')).toHaveText(['Off', 'Ask first'])
  await page.getByLabel('Websites').selectOption('allow')
  await page.evaluate(() => window.jarvis.updateSettings({ allowInput: 'allow' }))
  await page.getByLabel('Command name').fill('Check my internet')
  await page.getByLabel('PowerShell command').fill('ping 1.1.1.1')
  await page.getByRole('button', { name: 'Save command' }).click()
  await expect(page.getByText('ping 1.1.1.1')).toBeVisible()
  await page.waitForTimeout(500)
  await shot('control')
  await app.close()
  await launch()
  await page.getByRole('button', { name: 'Control' }).click()
  await expect(page.getByLabel('Websites')).toHaveValue('allow')
  await expect(page.getByLabel('Typing and clicking')).toHaveValue('ask')
  await page.getByRole('button', { name: 'Delete command: Check my internet' }).click()
  await expect(page.getByText('ping 1.1.1.1')).toHaveCount(0)
})

test('lets go of the microphone during sleep, and saves battery when asked', async () => {
  await launch()
  const snapshot = (): Promise<{ savingBattery: boolean }> => page.evaluate(() => window.jarvis.getSnapshot())
  const power = (event: string): Promise<unknown> => app.evaluate(({ powerMonitor }, name) => powerMonitor.emit(name), event)
  await power('on-battery')
  expect((await snapshot()).savingBattery).toBe(false)
  await page.evaluate(() => window.jarvis.updateSettings({ saveBattery: true }))
  expect((await snapshot()).savingBattery).toBe(true)
  await power('on-ac')
  expect((await snapshot()).savingBattery).toBe(false)
  await power('suspend')
  await power('resume')
  await expect(page.locator('.state-name')).toHaveText('Standby')
})

test('the planner starts empty, and its items can be added, checked off, edited and removed', async () => {
  await launch()
  const planner = () => page.getByRole('region', { name: 'Today' })
  await expect(planner()).toContainText('Nothing planned.')
  const add = async (text: string, time: string, days: string[] = []): Promise<void> => {
    await page.locator('.planner').getByRole('button', { name: 'Plan something' }).click()
    await page.getByLabel('What to do').fill(text)
    await page.getByLabel('Time').fill(time)
    if (days.length) await page.getByLabel('Notes').fill('Squats, 3 sets of 8\nPlank, 1 minute')
    for (const day of days) await page.getByRole('button', { name: day }).click()
    await page.locator('.plan-form').getByRole('button', { name: 'Save' }).click()
  }
  const everyDay = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
  await add('Dinner', '19:30')
  await add('Gym', '17:00', everyDay)
  await expect(planner().locator('.plan-text span')).toHaveText(['Gym', 'Dinner'])
  await planner().getByRole('checkbox', { name: 'Gym' }).click()
  await expect(planner()).toContainText('1 of 2 done')
  await planner().getByRole('button', { name: 'Details: Gym' }).click()
  await expect(planner()).toContainText('Repeats every day')
  await shot('planner')
  // Saved, and a routine is fresh again the next day.
  await app.close()
  await launch()
  await expect(planner().getByRole('checkbox', { name: 'Gym' })).toBeChecked()
  await page.getByRole('button', { name: 'Next day' }).click()
  const tomorrow = page.getByRole('region', { name: 'Tomorrow' })
  await expect(tomorrow.locator('.plan-text span')).toHaveText(['Gym'])
  await expect(tomorrow.getByRole('checkbox', { name: 'Gym' })).not.toBeChecked()
  await page.getByRole('button', { name: 'Previous day' }).click()
  await planner().getByRole('button', { name: 'Details: Dinner' }).click()
  await planner().getByRole('button', { name: 'Edit' }).click()
  await page.getByLabel('What to do').fill('Dinner with family')
  await page.locator('.plan-form').getByRole('button', { name: 'Save' }).click()
  await expect(planner().locator('.plan-text span')).toHaveText(['Gym', 'Dinner with family'])
  await planner().getByRole('button', { name: 'Details: Gym' }).click()
  await planner().getByRole('button', { name: 'Remove from every week' }).click()
  await expect(planner().locator('.plan-text span')).toHaveText(['Dinner with family'])
})

test('fits the smallest window', async () => {
  await launch()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(940, 640))
  await page.waitForTimeout(700)
  await shot('small-live')
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.waitForTimeout(700)
  await shot('small-settings')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
