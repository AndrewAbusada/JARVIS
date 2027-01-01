// Stands in for the Windows helper in the tests. It speaks the same language and writes down what it was asked.
import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const apps = [
  { name: 'Spotify', id: 'Spotify.App' },
  { name: 'Calculator', id: 'Calc.App' },
  { name: 'Windows PowerShell', id: 'PowerShell.App' }
]
const windows = [{ handle: 11, app: 'Notepad', file: 'notepad', title: 'Shopping - Notepad', minimized: false }]

createInterface({ input: process.stdin }).on('line', (line) => {
  const request = JSON.parse(line)
  appendFileSync(process.argv[2], `${line}\n`)
  const results = { apps, windows, isOpen: false, find: { token: 1, name: 'Reply' } }
  if (request.do !== 'cancel') console.log(JSON.stringify({ id: request.id, result: results[request.do] ?? true }))
})
