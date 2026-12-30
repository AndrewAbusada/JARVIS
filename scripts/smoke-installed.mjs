// Starts the installed Windows app and checks the parts that only work there.
// Usage: node scripts/smoke-installed.mjs <path to JARVIS.exe>
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from '@playwright/test'

const exe = process.argv[2]
const env = { ...process.env, JARVIS_USER_DATA: mkdtempSync(join(tmpdir(), 'jarvis-smoke-')) }
const app = spawn(exe, ['--remote-debugging-port=9333'], { env, stdio: 'inherit' })
const startupEntry = () =>
  execFileSync('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'], { encoding: 'utf8' })

try {
  let browser
  for (let attempt = 0; !browser; attempt++) {
    await sleep(1000)
    browser = await chromium.connectOverCDP('http://127.0.0.1:9333').catch((error) => {
      if (attempt >= 30) throw error
    })
  }
  const page = browser.contexts()[0].pages()[0]
  await page.locator('.state-name').waitFor()
  assert.equal(await page.locator('.state-name').textContent(), 'Standby')
  const snapshot = () => page.evaluate(() => window.jarvis.getSnapshot())
  assert.equal((await snapshot()).shortcutActive, true)

  await page.getByRole('button', { name: 'Settings' }).click()
  const startup = page.getByLabel('Start with Windows')
  await startup.check()
  assert.match(startupEntry(), /JARVIS\.exe.*--hidden/i)
  assert.equal((await snapshot()).startup.enabled, true)
  await startup.uncheck()
  assert.doesNotMatch(startupEntry(), /JARVIS\.exe/i)

  // Fetch the real voice files the way a person does, then make the installed app speak.
  await page.getByRole('button', { name: 'Download voice files' }).click()
  for (let second = 0; ; second++) {
    const { voice } = await snapshot()
    if (voice.engine === 'ready') break
    assert.equal(voice.problem, '')
    assert.ok(second < 300, `Voice is not ready after 5 minutes: ${JSON.stringify(voice)}`)
    await sleep(1000)
  }
  await page.getByRole('button', { name: 'Play a sample' }).click()
  await page.locator('.state-name', { hasText: 'Speaking' }).waitFor()
  await page.locator('.state-name', { hasText: 'Standby' }).waitFor({ timeout: 40_000 })

  mkdirSync('test-results/screens', { recursive: true })
  await sleep(2500)
  await page.screenshot({ path: 'test-results/screens/windows-installed.png' })
  console.log('Installed app works: window, shortcut, Start with Windows, voice download and speech.')
} finally {
  app.kill()
}
process.exit(0)
