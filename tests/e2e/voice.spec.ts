import type { Server } from 'node:http'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { CLAUDE_KEY, GEMINI_KEY, Jarvis, startFakeAi } from './helpers'

let jarvis: Jarvis
let server: Server | null

test.beforeEach(() => {
  jarvis = new Jarvis()
  server = null
})
test.afterEach(async ({}, info) => {
  // Shows up in the build log, which is all there is to go on when only the Windows machine fails.
  if (info.status !== info.expectedStatus) console.log('The window showed:', await jarvis.page?.locator('main').innerText().catch(String))
  await jarvis.finish()
  server?.closeAllConnections()
  server?.close()
})

async function saveKey(key: string, service = 'Gemini'): Promise<void> {
  await jarvis.page.getByLabel(`${service} API key`).fill(key)
  await jarvis.page.getByRole('button', { name: 'Save key' }).click()
}

const services = [
  { name: 'Gemini', model: 'gemini-3.5-flash-lite', key: GEMINI_KEY, wrong: 'AIzaWrong0123456789', start: 'AIza or AQ.', secret: 'AQ.test' },
  { name: 'Claude', model: 'claude-haiku-5-5', key: CLAUDE_KEY, wrong: 'sk-ant-wrong-0123456789', start: 'sk-ant-', secret: 'sk-ant' }
]
for (const { name, model, key, wrong, start, secret } of services) {
  test(`checks the ${name} key, and never stores or shows it in the open`, async () => {
    const ai = await startFakeAi([])
    server = ai.server
    await jarvis.launch({ ai: ai.url })
    await jarvis.page.getByLabel('AI model').selectOption(model)
    await jarvis.shot(`setup-${name.toLowerCase()}`)
    await saveKey('hello', name)
    await expect(jarvis.page.getByRole('alert')).toContainText(`should start with ${start}`)
    await saveKey(wrong, name)
    await expect(jarvis.page.getByRole('alert')).toContainText('was not accepted')
    await saveKey(key, name)
    await expect(jarvis.page.getByText(`Your ${name} API key is saved, and encrypted`)).toBeVisible()
    expect(JSON.stringify(await jarvis.page.evaluate(() => window.jarvis.getSnapshot()))).not.toContain(secret)
    const files = ['jarvis.db', 'jarvis.db-wal'].map((file) => readFileSync(join(jarvis.data, file), 'latin1')).join('')
    expect(files).not.toContain(secret)
    if (process.platform === 'win32') {
      // Real Windows encryption: the key has to be readable again after a restart.
      await jarvis.app.close()
      await jarvis.launch({ ai: ai.url })
      await expect(jarvis.page.getByText('is saved, and encrypted')).toBeVisible()
    }
    await jarvis.page.getByRole('button', { name: 'Settings' }).click()
    await jarvis.page.getByRole('button', { name: 'Remove key' }).click()
    await expect(jarvis.page.getByLabel(`${name} API key`)).toBeVisible()
  })
}

test('keeps a key for each AI, so switching between them is one choice', async () => {
  const ai = await startFakeAi([])
  server = ai.server
  await jarvis.launch({ ai: ai.url })
  const { page } = jarvis
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.getByText('go to Gemini, made by Google')).toBeVisible()
  await saveKey(GEMINI_KEY)
  await expect(page.getByRole('button', { name: 'Remove key' })).toBeVisible()
  await page.getByLabel('AI model').selectOption('claude-opus-5-6')
  await expect(page.getByText('go to Claude, made by Anthropic')).toBeVisible()
  await saveKey(CLAUDE_KEY, 'Claude')
  await page.getByRole('button', { name: 'Remove key' }).click()
  await expect(page.getByLabel('Claude API key')).toBeVisible()
  await page.getByLabel('AI model').selectOption('gemini-4-hydrogen')
  await expect(page.getByRole('button', { name: 'Remove key' })).toBeVisible()
})

test('hears "Hey Jarvis", answers aloud, listens again and saves the conversation', async () => {
  test.setTimeout(90_000)
  const ai = await startFakeAi(['The capital is Canberra. Sydney is larger, which is why people mix them up.'])
  server = ai.server
  await jarvis.launch({ ai: ai.url, voice: true, hear: 'question.wav' })
  const { page } = jarvis
  await saveKey(GEMINI_KEY)
  await expect(page.locator('.mic-status')).toHaveText('Microphone waiting for “Hey Jarvis”', { timeout: 30_000 })
  await expect(jarvis.state()).toHaveText('Listening', { timeout: 15_000 })
  await expect(jarvis.state()).toHaveText('Speaking', { timeout: 30_000 })
  await jarvis.shot('conversation')
  expect(ai.asked).toHaveLength(1)
  expect(ai.asked[0]!.model).toBe('gemini-3.5-flash-lite')
  expect(ai.asked[0]!.messages.at(-1)!.content.toLowerCase()).toContain('what is the capital of australia')
  await expect(page.locator('.messages li')).toHaveCount(2)
  await expect(jarvis.state()).toHaveText('Listening', { timeout: 20_000 })
  await expect(jarvis.state()).toHaveText('Standby', { timeout: 15_000 })
  await page.getByRole('button', { name: 'History' }).click()
  await page.getByRole('button', { name: /capital of Australia.*2 messages/i }).click()
  await expect(page.getByText('Sydney is larger')).toBeVisible()
})

test('stops talking when interrupted, and answers the new question', async () => {
  test.setTimeout(100_000)
  const long = Array.from({ length: 12 }, (_, i) => `Fact number ${i + 1} is that Canberra was planned by an architect.`)
  const ai = await startFakeAi([long.join(' '), 'Winter is cold there.'])
  server = ai.server
  await jarvis.launch({ ai: ai.url, voice: true, hear: 'interruption.wav' })
  await jarvis.page.getByLabel('AI model').selectOption('claude-opus-5-6')
  await saveKey(CLAUDE_KEY, 'Claude')
  await expect(jarvis.state()).toHaveText('Speaking', { timeout: 50_000 })
  await expect.poll(() => ai.asked.length, { timeout: 30_000 }).toBe(2)
  expect(ai.asked[0]!.model).toBe('claude-opus-5-6')
  const [question, partial, next] = ai.asked[1]!.messages
  expect(question!.content.toLowerCase()).toContain('capital of australia')
  // Only what was really said out loud is remembered.
  expect(partial!.content.length).toBeLessThan(long.join(' ').length)
  expect(partial!.content).toContain('Fact number 1')
  expect(next!.content.toLowerCase()).toContain('winter')
  await expect(jarvis.page.getByText('Winter is cold there.')).toBeVisible()
})

test('the voice sample plays, and muting turns the wake word off', async () => {
  test.setTimeout(60_000)
  const ai = await startFakeAi([])
  server = ai.server
  await jarvis.launch({ ai: ai.url, voice: true })
  const { page } = jarvis
  await saveKey(GEMINI_KEY)
  const status = page.locator('.mic-status')
  await expect(status).toHaveText('Microphone waiting for “Hey Jarvis”', { timeout: 30_000 })
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Play a sample' }).click()
  await expect(jarvis.state()).toHaveText('Speaking')
  await expect(jarvis.state()).toHaveText('Standby', { timeout: 20_000 })
  await page.getByRole('button', { name: 'Mute microphone', exact: true }).click()
  await expect(status).toHaveText('Microphone muted')
  await expect(page.getByRole('button', { name: 'Talk' })).toBeHidden()
  await page.getByRole('button', { name: 'Unmute microphone' }).click()
  await page.getByLabel('Listen for “Hey Jarvis”').uncheck()
  await expect(status).toHaveText('Microphone not in use')
  await page.getByRole('button', { name: 'Talk' }).click()
  await expect(jarvis.state()).toHaveText('Listening')
  await expect(status).toHaveText('Microphone on')
  await page.getByRole('button', { name: 'Stop' }).click()
  await expect(status).toHaveText('Microphone not in use')
})

for (const { name, model, key } of services) {
  test(`asks before remembering something ${name} suggests`, async () => {
    test.setTimeout(90_000)
    const ai = await startFakeAi([[{ tool: 'suggest_memory_change', input: { action: 'replace', number: 1, text: 'You are planning a trip to Canberra.' } }]])
    server = ai.server
    await jarvis.launch({ ai: ai.url, voice: true, hear: 'question.wav' })
    const { page } = jarvis
    await page.getByRole('button', { name: 'Memory' }).click()
    await page.getByLabel('New memory').fill('You are planning a trip to Sydney.')
    await page.getByRole('button', { name: 'Add' }).click()
    await page.getByRole('button', { name: 'Live' }).click()
    await page.getByLabel('AI model').selectOption(model)
    await saveKey(key, name)
    const card = page.getByRole('group', { name: 'Update this memory?' })
    await expect(card).toContainText('You are planning a trip to Canberra.', { timeout: 60_000 })
    await jarvis.shot(`memory-card-${name.toLowerCase()}`)
    expect(ai.asked[0]!.system).toContain('1. You are planning a trip to Sydney.')
    const saved = (): Promise<string[]> => page.evaluate(async () => (await window.jarvis.getSnapshot()).memories.map((m) => m.content))
    expect(await saved()).toEqual(['You are planning a trip to Sydney.'])
    await card.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(card).toBeHidden()
    expect(await saved()).toEqual(['You are planning a trip to Canberra.'])
  })
}

for (const { name, model, key } of services) {
  test(`asks before acting on the computer with ${name}, then does it and lists it`, async () => {
    test.setTimeout(90_000)
    const ai = await startFakeAi([[{ tool: 'open_app', input: { name: 'Spotify' } }, { tool: 'type_text', input: { text: 'jazz' } }]])
    server = ai.server
    await jarvis.launch({ ai: ai.url, voice: true, hear: 'question.wav' })
    const { page } = jarvis
    await page.getByLabel('AI model').selectOption(model)
    await saveKey(key, name)
    const card = page.getByRole('group', { name: 'Should I do these?' })
    await expect(card).toContainText('Open Spotify', { timeout: 60_000 })
    await jarvis.shot(`plan-card-${name.toLowerCase()}`)
    expect(ai.asked[0]!.system).toContain('open_app')
    expect(jarvis.handsDid('open')).toEqual([])
    await card.getByRole('button', { name: 'Do them' }).click()
    await expect(card).toBeHidden()
    await expect(page.getByText('All done.')).toBeVisible({ timeout: 20_000 })
    expect(jarvis.handsDid('open')).toMatchObject([{ app: 'Spotify.App' }])
    expect(jarvis.handsDid('type')).toMatchObject([{ window: 11, text: 'jazz' }])
    await page.getByRole('button', { name: 'Control' }).click()
    await expect(page.locator('.actions [data-outcome="done"]')).toHaveCount(2)
    await page.waitForTimeout(500)
    await jarvis.shot(`control-${name.toLowerCase()}`)
  })
}

for (const { name, model, key } of services) {
  test(`looks at the screen with ${name} only after a yes, and leaves itself out of the picture`, async () => {
    test.setTimeout(90_000)
    const ai = await startFakeAi([[{ tool: 'look_at_screen', input: { question: 'What am I looking at?' } }], 'You are looking at a plain green window.'])
    server = ai.server
    await jarvis.launch({ ai: ai.url, voice: true, hear: 'question.wav' })
    const { page } = jarvis
    await page.getByLabel('AI model').selectOption(model)
    await saveKey(key, name)
    const card = page.getByRole('group', { name: 'Look at your screen?' })
    await expect(card).toContainText('goes to', { timeout: 60_000 })
    await jarvis.shot(`screen-card-${name.toLowerCase()}`)
    // Something to look at, behind JARVIS.
    await jarvis.app.evaluate(async ({ BrowserWindow, screen }) => {
      const own = BrowserWindow.getAllWindows()[0]!
      const green = new BrowserWindow({ ...screen.getPrimaryDisplay().bounds, frame: false, show: false, backgroundColor: '#00ff00' })
      await green.loadURL('data:text/html,<body style="background:%2300ff00">')
      green.showInactive()
      own.setAlwaysOnTop(true)
      own.moveTop()
    })
    expect(ai.asked).toHaveLength(1)
    await card.getByRole('button', { name: 'Yes, do it' }).click()
    await expect(page.getByText('You are looking at a plain green window.')).toBeVisible({ timeout: 20_000 })
    const [, look] = ai.asked
    expect(look!.messages).toEqual([{ role: 'user', content: 'What am I looking at?' }])
    expect(look!.tools).toBeUndefined()
    const measure = (picture: string) =>
      jarvis.app.evaluate(({ BrowserWindow, nativeImage, screen }, data) => {
      const image = nativeImage.createFromBuffer(Buffer.from(data, 'base64'))
      const { width, height } = image.getSize()
      const display = screen.getPrimaryDisplay().bounds
      const own = BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().startsWith('file:'))!.getBounds()
      const pixels = image.toBitmap()
      // Counts green dots inside JARVIS's own window, and on the whole screen.
      let inside = 0, insideGreen = 0, green = 0
      for (let y = 0; y < height; y += 4) {
        for (let x = 0; x < width; x += 4) {
          const at = (y * width + x) * 4
          const isGreen = pixels[at + 1]! > 200 && pixels[at]! < 80 && pixels[at + 2]! < 80
          const realX = (x / width) * display.width, realY = (y / height) * display.height
          if (isGreen) green++
          if (realX > own.x + 20 && realX < own.x + own.width - 20 && realY > own.y + 20 && realY < own.y + own.height - 20) {
            inside++
            if (isGreen) insideGreen++
          }
        }
      }
      return { width, height, own, display, green, inside, insideGreen }
    }, picture)
    const seen = await measure(look!.image!)
    console.log('The picture:', JSON.stringify(seen))
    expect(seen.width).toBeGreaterThan(600)
    if (process.platform === 'win32') {
      expect(seen.insideGreen / seen.inside).toBeGreaterThan(0.95)
      // An ordinary picture does show JARVIS there, so leaving it out is what made the difference, and it is back to normal.
      await page.waitForTimeout(500)
      const ordinary = await jarvis.app.evaluate(async ({ desktopCapturer, screen }) => {
        const [source] = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: screen.getPrimaryDisplay().size })
        return source!.thumbnail.toJPEG(85).toString('base64')
      })
      const shown = await measure(ordinary)
      console.log('An ordinary picture:', JSON.stringify(shown))
      expect(shown.insideGreen / shown.inside).toBeLessThan(0.5)
    } else expect(seen.green).toBeGreaterThan(0)
  })
}

test('sets a timer by voice, shows it, and says when time is up', async () => {
  test.setTimeout(90_000)
  const ai = await startFakeAi([[{ tool: 'set_reminder', input: { text: 'Check the oven', in_seconds: 14 } }]])
  server = ai.server
  await jarvis.launch({ ai: ai.url, voice: true, hear: 'question.wav' })
  const { page } = jarvis
  await saveKey(GEMINI_KEY)
  const comingUp = page.getByRole('region', { name: 'Coming up' })
  await expect(comingUp).toContainText('Check the oven', { timeout: 60_000 })
  await expect(page.getByText("Okay, I'll remind you in 14 seconds.")).toBeVisible()
  await jarvis.shot('reminder')
  await expect(page.getByText('Reminder: Check the oven.')).toBeVisible({ timeout: 45_000 })
  await expect(comingUp).toBeHidden()
  await expect(jarvis.state()).toHaveText('Speaking', { timeout: 15_000 })
})
