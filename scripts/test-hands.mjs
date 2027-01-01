// Tries the Windows helper on real windows: finding programs, typing, pressing keys, clicking and closing.
// Usage: node scripts/test-hands.mjs <path to jarvis-hands.exe>   (needs dist/test-window.exe)
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'

const helper = spawn(process.argv[2], [String(process.pid)], { stdio: ['pipe', 'pipe', 'inherit'] })
helper.on('exit', (code) => console.log('The helper ended with code', code))
const waiting = new Map()
createInterface({ input: helper.stdout }).on('line', (line) => {
  const answer = JSON.parse(line)
  waiting.get(answer.id)?.(answer)
})
let count = 0
function send(what, details = {}) {
  const id = String(++count)
  const answer = new Promise((resolve, reject) => {
    waiting.set(id, resolve)
    setTimeout(() => reject(new Error(`No answer to ${what}`)), 25_000).unref()
  })
  helper.stdin.write(`${JSON.stringify({ id, do: what, ...details })}\n`)
  return Object.assign(answer, { id })
}
async function ask(what, details) {
  const began = Date.now()
  const answer = await send(what, details)
  console.log(`${what}: ${Date.now() - began} ms`, JSON.stringify(answer).slice(0, 300))
  return answer
}

const log = join(mkdtempSync(join(tmpdir(), 'jarvis-hands-')), 'log.txt')
const written = () => (existsSync(log) ? readFileSync(log, 'utf8') : '')
async function until(check, what) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return
    await sleep(100)
  }
  throw new Error(`Timed out: ${what}. The window wrote: ${written()}`)
}

const problems = []
async function part(name, run) {
  try {
    await run()
    console.log(`ok   ${name}`)
  } catch (error) {
    problems.push(name)
    console.log(`FAIL ${name}\n${error.stack}`)
  }
}

const test = spawn('dist\\test-window.exe', [log])
await until(() => written().includes('ready'), 'the test window opens')
const windows = async () => (await ask('windows')).result
const ours = async () => (await windows()).find(({ title }) => title === 'JARVIS test window')
const window = (await ours()).handle

await part('lists programs', async () => {
  const { result } = await ask('apps')
  assert.ok(result.length > 5 && result.every(({ name, id }) => name && id))
  console.log(result.map(({ name }) => name).join(', ').slice(0, 1500))
})
await part('types letters, accents, emoji and new lines', async () => {
  const text = 'Hello, Zoë! 😀\nSecond line: {[(50%)]} ~^+'
  assert.equal((await ask('type', { window, text })).result, true)
  await until(() => written().includes(`text:${text.replace('\n', '|')}\n`), 'the text arrives')
})
await part('presses a shortcut and a key', async () => {
  assert.equal((await ask('press', { window, keys: ['ctrl', 'a'] })).result, true)
  assert.equal((await ask('press', { window, keys: ['backspace'] })).result, true)
  await until(() => written().includes('keys:A, Control\n') && written().includes('keys:Back\n'), 'the keys arrive')
})
await part('stops typing when told to', async () => {
  const typing = send('type', { window, text: 'x'.repeat(2000) })
  await sleep(500)
  helper.stdin.write(`${JSON.stringify({ do: 'cancel', target: typing.id })}\n`)
  assert.equal((await typing).problem, 'canceled')
})
await part('clicks a button by its words', async () => {
  const { result } = await ask('find', { window, name: 'say hello' })
  assert.equal(result.name, 'Say hello')
  assert.equal((await ask('click', { window, token: result.token })).result, true)
  await until(() => written().includes('hello\n'), 'the click arrives')
  assert.equal((await ask('click', { window, token: result.token })).problem, 'not-found')
})
await part('does not guess', async () => {
  assert.equal((await ask('find', { window, name: 'Twin' })).problem, 'several')
  assert.equal((await ask('find', { window, name: 'Nothing like this' })).problem, 'not-found')
})
await part('leaves password boxes alone', async () => {
  const { result } = await ask('find', { window, name: 'Secret' })
  assert.equal((await ask('click', { window, token: result.token })).result, true)
  assert.equal((await ask('type', { window, text: 'nope' })).problem, 'password-box')
  assert.ok(!written().includes('secret typed'))
})
await part('is not held up by a message box', async () => {
  const { result } = await ask('find', { window, name: 'Ask me' })
  assert.equal((await ask('click', { window, token: result.token })).result, true)
  const box = (await windows()).find(({ title }) => title === 'Question')
  assert.ok(box)
  await ask('close', { window: box.handle })
  await until(async () => !(await windows()).some(({ title }) => title === 'Question'), 'the message box closes')
})
await part('opens a real program from the Start menu', async () => {
  const { result: apps } = await ask('apps')
  const app = ['Notepad', 'Calculator', 'Paint', 'WordPad', 'Character Map'].map((name) => apps.find((one) => one.name === name)).find(Boolean)
  assert.ok(app, 'No known program is installed here')
  const before = new Set((await windows()).map(({ handle }) => handle))
  assert.equal((await ask('open', { app: app.id })).result, true)
  let opened
  await until(async () => (opened = (await windows()).find(({ handle }) => !before.has(handle))), `${app.name} opens`)
  console.log('Opened', JSON.stringify(opened))
  await ask('close', { window: opened.handle })
})
await part('changes the volume', async () => assert.equal((await ask('media', { key: 'up', times: 1 })).result, true))
await part('closes a window', async () => {
  await ask('close', { window })
  await until(() => written().includes('closed'), 'the window closes')
  // The program writes that down just before its window disappears. JARVIS itself also keeps checking for a moment.
  await until(async () => !(await ask('isOpen', { window })).result, 'the window is gone')
  assert.equal((await ask('type', { window, text: 'x' })).problem, 'window-gone')
})
test.kill()
helper.stdin.end()
await sleep(500)
await part('ends together with JARVIS', async () => assert.notEqual(helper.exitCode, null))
console.log(problems.length ? `${problems.length} failed: ${problems.join('; ')}` : 'The Windows helper works.')
process.exit(problems.length ? 1 : 0)
