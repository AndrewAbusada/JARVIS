import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Level, Plan, Power } from '@shared/actions'
import { dateKey } from '@shared/planner'
import { actionInstructions, actionTools } from '../../src/main/ai/actions'
import { Database } from '../../src/main/database'
import { Hands, type Prepared } from '../../src/main/hands'
import { findFiles, planTidy, whereIs, wouldRun } from '../../src/main/hands/files'
import { Reminders } from '../../src/main/reminders'
import { Helper, Problem } from '../../src/main/hands/helper'
import { isConsequential, isSensitive, matchApp, readKeys, readSite } from '../../src/main/hands/policy'
import { pickedFrom } from '../../src/main/voice/text'

describe('safety rules', () => {
  it('opens only ordinary web pages', () => {
    expect(readSite('youtube.com')).toBe('https://youtube.com/')
    expect(readSite('https://www.google.com/search?q=cats and dogs')).toBe('https://www.google.com/search?q=cats%20and%20dogs')
    for (const bad of ['file:///C:/Windows', 'javascript:alert(1)', 'ms-settings:privacy', 'https://google.com@evil.com', 'C:\\Windows', 'localhost', '']) {
      expect(readSite(bad), bad).toBeNull()
    }
  })
  it('presses only everyday keys', () => {
    expect(readKeys('Enter')).toEqual(['enter'])
    expect(readKeys('Shift + Control + T')).toEqual(['ctrl', 'shift', 't'])
    for (const bad of ['alt+f4', 'win+r', 'ctrl+alt+delete', 'delete', 'ctrl+w', 'a', 'ctrl', '', 'ctrl+ctrl+c']) expect(readKeys(bad), bad).toBeNull()
  })
  it('knows programs that deserve extra care', () => {
    for (const name of ['Windows PowerShell', 'Command Prompt', 'cmd', 'WindowsTerminal', 'Registry Editor', 'Task Manager', '1Password', 'KeePassXC']) {
      expect(isSensitive(name), name).toBe(true)
    }
    for (const name of ['Spotify', 'Notepad', 'Google Chrome', 'Word', 'File Explorer']) expect(isSensitive(name), name).toBe(false)
  })
  it('knows clicks that cost money or cannot be undone', () => {
    for (const name of ['Buy now', 'Place order', 'Delete', 'Confirm', 'Empty Recycle Bin']) expect(isConsequential(name), name).toBe(true)
    for (const name of ['Reply', 'Next', 'Search', 'Play']) expect(isConsequential(name), name).toBe(false)
  })
  it('never treats a program as a document', () => {
    for (const name of ['a.exe', 'invoice.pdf.js', 'a.BAT', 'setup.msi', 'x.lnk', 'a.exe.', 'a.ps1 ', 'form.docm']) expect(wouldRun(name), name).toBe(true)
    for (const name of ['a.pdf', 'photo.jpg', 'notes.txt', 'essay.docx', 'exe']) expect(wouldRun(name), name).toBe(false)
  })
  it('finds the app that was meant', () => {
    const apps = ['Word', 'WordPad', 'Microsoft Edge', 'Spotify', 'Uninstall Spotify', 'Visual Studio Code', 'YouTube Music'].map((name) => ({ name }))
    expect(matchApp('Microsoft Word', apps)?.name).toBe('Word')
    expect(matchApp('word', apps)?.name).toBe('Word')
    expect(matchApp('edge', apps)?.name).toBe('Microsoft Edge')
    expect(matchApp('you tube music', apps)?.name).toBe('YouTube Music')
    expect(matchApp('uninstall spotify', apps)).toBeNull()
    expect(matchApp('Photoshop', apps)).toBeNull()
    expect(matchApp('', apps)).toBeNull()
  })
  it('understands which one was picked', () => {
    for (const [said, index] of [['The first one.', 0], ['Second', 1], ['number three', 2], ['the second one please', 1], ['the last one', 2], ['Two.', 1]] as const) {
      expect(pickedFrom(said, 3), said).toBe(index)
    }
    for (const said of ['fourth', 'what was the first moon landing', 'none', 'yes']) expect(pickedFrom(said, 3), said).toBeNull()
  })
})

describe('hands', () => {
  let root: string
  let database: Database
  let levels: Record<Power, Level>
  let asked: { what: string; details: Record<string, unknown> }[]
  let answers: Record<string, unknown>
  let opened: string[]
  let hands: Hands
  const signal = new AbortController().signal
  /** The question is stopped the moment it is answered, and that must not stop the action. */
  const question = (): AbortController => (questions.push(new AbortController()), questions.at(-1)!)
  const questions: AbortController[] = []
  const inside = (...parts: string[]): string => join(root, ...parts)
  const put = (path: string, text = path): void => {
    mkdirSync(join(inside(path), '..'), { recursive: true })
    writeFileSync(inside(path), text)
    const old = Date.now() / 1000 - 3600
    utimesSync(inside(path), old, old)
  }
  const ask = (...requests: [string, Record<string, unknown>][]): Promise<Prepared> =>
    hands.prepare(requests.map(([tool, input]) => ({ tool, input })), question().signal)
  const planFor = async (...requests: [string, Record<string, unknown>][]): Promise<Plan> => {
    const prepared = await ask(...requests)
    if (!('plan' in prepared)) throw new Error(`Expected a question, got ${JSON.stringify(prepared)}`)
    questions.at(-1)!.abort()
    return prepared.plan
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'jarvis-hands-'))
    for (const name of ['Desktop', 'Documents', 'Downloads']) mkdirSync(inside(name))
    database = new Database(inside('jarvis.db'))
    levels = { apps: 'ask', sites: 'ask', files: 'ask', input: 'ask', screen: 'ask', reminders: 'allow', planner: 'allow', live: 'allow', sound: 'allow', commands: 'ask' }
    asked = []
    opened = []
    answers = {
      apps: [{ name: 'Spotify', id: 'sp' }, { name: 'Windows PowerShell', id: 'ps' }],
      windows: [{ handle: 7, app: 'Notepad', file: 'notepad', title: 'Secret plans - Notepad', minimized: false }],
      isOpen: false,
      find: { token: 1, name: 'Reply' }
    }
    hands = new Hands({
      helper: {
        ask: async <T>(what: string, details: object = {}, signal?: AbortSignal) => {
          if (signal?.aborted) throw new Problem('canceled')
          asked.push({ what, details: details as Record<string, unknown> })
          return (answers[what] ?? true) as T
        },
        close: () => {}
      },
      folders: { Desktop: inside('Desktop'), Documents: inside('Documents'), Downloads: inside('Downloads') },
      database,
      level: (power) => levels[power],
      openSite: async (url) => void opened.push(url),
      openPath: async (path) => (opened.push(path), ''),
      reminders: new Reminders(database, { changed: () => {}, due: () => {} }),
      planner: {
        list: () => database.listPlanItems(),
        add: (item) => database.addPlanItem(item),
        remove: (id) => database.deletePlanItem(id),
        check: (id, doneOn) => database.checkPlanItem(id, doneOn)
      },
      lookUp: async (what, { about, league }, question) => {
        if (about === 'Nowhere') throw new Error("I couldn't find a place called Nowhere.")
        return `${what}|${about}|${league}|${question}`
      },
      lookAtScreen: () => ({ company: 'Google', look: async (question) => (opened.push(question), 'It is a recipe for bread.') }),
      changed: () => {}
    })
  })
  afterEach(() => {
    database.close()
    rmSync(root, { recursive: true, force: true })
  })

  it('looks at the screen only after a yes, and never with a password manager open', async () => {
    const question = { question: 'What am I looking at?' }
    levels.screen = 'allow'
    const plan = await planFor(['look_at_screen', question])
    expect(hands.question(plan)).toBe('Should I look at your screen?')
    expect(plan.steps[0]!.detail).toContain('goes to Google')
    expect(opened).toEqual([])
    expect(await hands.carryOut(plan.id, 'yes', signal)).toBe('It is a recipe for bread.')
    expect(opened).toEqual(['What am I looking at?'])

    const late = await planFor(['look_at_screen', question])
    answers['windows'] = [{ handle: 8, app: 'Google Chrome', file: 'chrome', title: 'Bitwarden Web vault', minimized: false }]
    expect(await hands.carryOut(late.id, 'yes', signal)).toContain('password manager')
    expect(await ask(['look_at_screen', question])).toEqual({ say: expect.stringContaining('password manager') })
    levels.screen = 'off'
    expect(await ask(['look_at_screen', question])).toEqual({ say: expect.stringContaining('turned off') })
    expect(opened).toHaveLength(1)
  })
  const runNow = async (...requests: [string, Record<string, unknown>][]): Promise<string> => {
    const prepared = await ask(...requests)
    if (!('run' in prepared)) throw new Error(`Expected to run, got ${JSON.stringify(prepared)}`)
    return hands.carryOut(prepared.run.id, 'yes', signal)
  }
  it('sets, repeats and cancels reminders without asking', async () => {
    expect(await runNow(['set_reminder', { text: '', in_seconds: 600 }])).toBe('Okay, 10 minutes, starting now.')
    expect(await runNow(['set_reminder', { text: 'Call Mom', in_seconds: 5400 }])).toMatch(/^Okay, I'll remind you (today|tomorrow) at /)
    const tomorrow = new Date(Date.now() + 24 * 60 * 60_000)
    const local = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}T08:00`
    expect(await runNow(['set_reminder', { text: 'Stretch', at: local, repeat: 'daily' }])).toBe("Okay, I'll remind you every day, starting tomorrow at 8 AM.")
    const saved = database.listReminders()
    expect(saved.map(({ text, repeat }) => [text, repeat])).toContainEqual(['Stretch', 'daily'])
    expect(saved.find(({ text }) => text === 'Stretch')!.at).toBe(new Date(local).getTime())
    expect(actionInstructions(actionTools(hands.powers, []), saved)).toContain('Call Mom')
    expect(await runNow(['cancel_reminder', { number: saved.find(({ text }) => text === '')!.id }])).toBe('Okay, I canceled the timer.')
    expect(database.listReminders()).toHaveLength(2)
    expect(await ask(['set_reminder', { text: 'x', at: '2020-01-01T08:00' }])).toEqual({ say: expect.stringContaining('already passed') })
    expect(await ask(['set_reminder', { text: 'x' }])).toEqual({ say: 'When should I remind you?' })
    expect(await ask(['cancel_reminder', { number: 99 }])).toEqual({ say: "I couldn't find that reminder." })
  })
  it('fills the planner, checks things off, and asks before removing several', async () => {
    const routine = { text: 'Gym: push day', notes: 'Bench press, 3 sets of 8\nPush-ups, 3 sets of 12', time: '17:00', days: ['Monday', 'Friday'] }
    expect(await runNow(['add_to_planner', { items: [routine, { text: 'Dinner', time: '25:99' }] }])).toBe('Done. I put 2 things in your planner.')
    const [gym, dinner] = database.listPlanItems()
    expect(gym).toMatchObject({ text: 'Gym: push day', time: '17:00', days: [1, 5], date: '' })
    expect(dinner).toMatchObject({ time: '', days: [], date: dateKey(new Date()) })
    expect(await runNow(['check_off_planner', { numbers: [dinner!.id] }])).toBe('Nice. Checked off.')
    const told = actionInstructions(actionTools(hands.powers, []), [], database.listPlanItems())
    expect(told).toContain("on today's plan and done")
    expect(told).toContain('Bench press, 3 sets of 8; Push-ups')
    const plan = await planFor(['remove_from_planner', { numbers: [gym!.id, dinner!.id] }])
    expect(database.listPlanItems()).toHaveLength(2)
    await hands.carryOut(plan.id, 'yes', signal)
    expect(database.listPlanItems()).toEqual([])
    expect(await ask(['add_to_planner', { items: [{ text: 'x', date: '2020-01-01' }] }])).toEqual({ say: 'That day has already passed.' })
    expect(await ask(['check_off_planner', { numbers: [99] }])).toEqual({ say: "I couldn't find that in your planner." })
  })
  it('looks things up, and never loses an answer among several', async () => {
    expect(await runNow(['get_weather', { place: 'Phoenix, Arizona', question: 'Will it rain?' }])).toBe('weather|Phoenix, Arizona||Will it rain?')
    expect(await runNow(['get_scores', { league: 'NBA', team: 'Suns', question: 'Did they win?' }], ['get_news', { topic: '', question: 'What is new?' }])).toBe(
      'scores|Suns|NBA|Did they win? news|||What is new?'
    )
    expect(await runNow(['get_weather', { place: 'Nowhere', question: 'x' }])).toBe("I couldn't find a place called Nowhere.")
    expect(database.listActions()[0]!.outcome).toBe('failed')
  })
  it('asks before opening an app, and remembers "always"', async () => {
    const plan = await planFor(['open_app', { name: 'spotify' }])
    expect(hands.question(plan)).toBe('Should I open spotify?')
    expect(plan.remember).toBe('Spotify')
    expect(asked.some(({ what }) => what === 'open')).toBe(false)
    expect(await hands.carryOut(plan.id, 'always', signal)).toBe('Opening spotify.')
    expect(asked.at(-1)).toEqual({ what: 'open', details: { app: 'sp' } })
    expect(await ask(['open_app', { name: 'spotify' }])).toHaveProperty('run')
    // The same plan never runs twice.
    expect(await hands.carryOut(plan.id, 'yes', signal)).toContain('expired')
  })
  it('asks for risky programs even when apps are allowed', async () => {
    levels.apps = 'allow'
    expect(await ask(['open_app', { name: 'Spotify' }])).toHaveProperty('run')
    expect((await planFor(['open_app', { name: 'Windows PowerShell' }])).remember).toBe('')
    await planFor(['close_app', { name: 'Notepad' }])
  })
  it('does nothing that is turned off, even if the AI asks', async () => {
    levels = { apps: 'off', sites: 'off', files: 'off', input: 'off', screen: 'off', reminders: 'off', planner: 'off', live: 'off', sound: 'off', commands: 'off' }
    for (const request of [['open_app', { name: 'Spotify' }], ['open_website', { url: 'a.com' }], ['tidy_folder', { folder: 'Downloads' }], ['type_text', { text: 'x' }], ['sound_or_lock', { action: 'next' }], ['run_saved_command', { name: 'x' }]] as [string, Record<string, unknown>][]) {
      expect(await ask(request)).toEqual({ say: 'That is turned off. You can change it in the Control tab.' })
    }
    expect(actionTools(hands.powers, [])).toEqual([])
    expect(actionInstructions([])).toContain('turned off')
  })
  it('logs a refusal, and does not act', async () => {
    const plan = await planFor(['open_website', { url: 'example.com' }])
    hands.decline(plan.id, true)
    expect(opened).toEqual([])
    expect(database.listActions()).toMatchObject([{ text: 'Open example.com', outcome: 'declined' }])
  })
  it('types only into the window that was shown, and never into risky ones', async () => {
    const plan = await planFor(['type_text', { text: 'hello\u0007 there' }])
    expect(plan.title).toBe('Type in Notepad?')
    expect(plan.steps[0]!.detail).toBe('hello there')
    await hands.carryOut(plan.id, 'yes', signal)
    expect(asked.at(-1)).toEqual({ what: 'type', details: { window: 7, text: 'hello there' } })
    answers['windows'] = [{ handle: 8, app: 'Windows Terminal', file: 'WindowsTerminal', title: 'x', minimized: false }]
    expect(await ask(['type_text', { text: 'format c:' }])).toEqual({ say: expect.stringContaining("don't type or click") })
  })
  it('does several steps in order, and needs a click for the important ones', async () => {
    const plan = await planFor(['open_app', { name: 'Spotify' }], ['type_text', { text: 'jazz' }], ['press_keys', { keys: 'enter' }])
    expect(hands.question(plan)).toBe('Should I open Spotify, type this and press Enter?')
    expect(await hands.carryOut(plan.id, 'yes', signal)).toBe('All done.')
    expect(asked.filter(({ what }) => ['open', 'type', 'press'].includes(what)).map(({ what }) => what)).toEqual(['open', 'type', 'press'])
    answers['find'] = { token: 2, name: 'Buy now' }
    expect((await planFor(['click', { name: 'buy' }])).clickOnly).toBe(true)
    answers['find'] = { token: 3, name: 'Next' }
    expect((await planFor(['click', { name: 'next' }])).clickOnly).toBe(false)
  }, 20_000)
  it('finds files by name, offers a choice, and keeps their names out of what is said', async () => {
    put('Documents/school/Tax return 2025.pdf')
    put('Downloads/tax_2025_notes.txt')
    put('Downloads/tax 2025.exe')
    put('Documents/node_modules/tax 2025.pdf')
    const plan = await planFor(['open_file', { words: 'tax 2025', kind: 'any', look_in: 'anywhere' }])
    expect(plan.choose).toBe(true)
    expect(plan.steps.map(({ text }) => text).toSorted()).toEqual(['Open Tax return 2025.pdf', 'Open tax_2025_notes.txt'])
    expect(plan.steps.some(({ detail }) => detail === 'Documents › school')).toBe(true)
    expect(hands.question(plan).toLowerCase()).not.toContain('tax')
    const pdf = plan.steps.findIndex(({ text }) => text.endsWith('pdf'))
    expect(await hands.carryOut(plan.id, pdf, signal)).toBe('Opening it.')
    expect(opened).toEqual([inside('Documents/school/Tax return 2025.pdf')])
    expect(await ask(['open_file', { words: 'passport', kind: 'any', look_in: 'anywhere' }])).toEqual({ say: expect.stringContaining("couldn't find") })
  })
  it('moves a file without overwriting, and puts it back', async () => {
    put('Downloads/essay.docx', 'new')
    put('Documents/School/essay.docx', 'old')
    const plan = await planFor(['move_file', { words: 'essay', kind: 'document', look_in: 'Downloads', to: 'Documents', subfolder: '../School' }])
    expect(plan.choose).toBe(false)
    expect(await hands.carryOut(plan.id, 'yes', signal)).toBe('Moved.')
    expect(readFileSync(inside('Documents/School/essay.docx'), 'utf8')).toBe('old')
    expect(readFileSync(inside('Documents/School/essay (2).docx'), 'utf8')).toBe('new')
    const undo = await planFor(['undo_move', {}])
    expect(await hands.carryOut(undo.id, 'yes', signal)).toContain('back where they were')
    expect(readFileSync(inside('Downloads/essay.docx'), 'utf8')).toBe('new')
    expect(await ask(['undo_move', {}])).toEqual({ say: expect.stringContaining("haven't moved") })
  })
  it('tidies a folder and can undo all of it', async () => {
    for (const name of ['a.jpg', 'b.pdf', 'c.zip', 'setup.exe', 'unknown.xyz', 'work.lnk']) put(`Downloads/${name}`)
    writeFileSync(inside('Downloads/still-downloading.mp4'), '')
    mkdirSync(inside('Downloads/My folder'))
    const before = readdirSync(inside('Downloads')).toSorted()
    levels.files = 'allow'
    const plan = await planFor(['tidy_folder', { folder: 'Downloads' }])
    expect(plan.title).toBe('Sort 4 files in Downloads into folders?')
    expect(await hands.carryOut(plan.id, 'yes', signal)).toContain('tidy')
    expect(existsSync(inside('Downloads/Pictures/a.jpg'))).toBe(true)
    expect(readdirSync(inside('Downloads')).toSorted()).toEqual(['Archives', 'Documents', 'Installers', 'My folder', 'Pictures', 'still-downloading.mp4', 'unknown.xyz', 'work.lnk'].toSorted())
    await hands.undo(database.listActions()[0]!.id)
    expect(readdirSync(inside('Downloads')).toSorted()).toEqual(before)
    expect(database.listActions()[0]).toMatchObject({ outcome: 'undone', canUndo: false })
    expect(await planTidy(inside('Documents'))).toEqual([])
  })
  it('runs only saved commands, and reports a failing one', async () => {
    database.addCommand('Say hi', 'echo hi')
    database.addCommand('Break', 'exit 3')
    expect(await ask(['run_saved_command', { name: 'rm -rf /' }])).toEqual({ say: "You haven't saved a command with that name." })
    const plan = await planFor(['run_saved_command', { name: 'say hi' }])
    expect(plan).toMatchObject({ clickOnly: true, steps: [{ detail: 'echo hi' }] })
    expect(await hands.carryOut(plan.id, 'yes', signal)).toBe('Done.')
    expect(database.listActions()[0]!.detail).toBe('hi')
    const broken = await planFor(['run_saved_command', { name: 'Break' }])
    expect(await hands.carryOut(broken.id, 'yes', signal)).toContain('problem')
    expect(database.listActions()[0]!.outcome).toBe('failed')
  }, 20_000)
  it('looks in one folder, newest first, and says where things are', async () => {
    put('Downloads/old.pdf')
    writeFileSync(inside('Downloads/new.pdf'), '')
    put('Documents/other.pdf')
    const folders = { Downloads: inside('Downloads'), Documents: inside('Documents') }
    const found = await findFiles(folders, { words: '', kind: 'pdf', folder: 'Downloads' })
    expect(found).toEqual([inside('Downloads/new.pdf'), inside('Downloads/old.pdf')])
    expect(whereIs(inside('Downloads/a/b.pdf'), folders)).toBe('Downloads › a')
  })
})

describe('the Windows helper link', () => {
  const folder = mkdtempSync(join(tmpdir(), 'jarvis-helper-'))
  afterEach(() => rmSync(folder, { recursive: true, force: true }))
  it('asks and gets answers, and reports a program that cannot start', async () => {
    const helper = new Helper([process.execPath, resolve('tests/fixtures/fake-hands.mjs'), join(folder, 'log')])
    const [apps, windows] = await Promise.all([helper.ask<unknown[]>('apps'), helper.ask<unknown[]>('windows')])
    expect(apps).toHaveLength(3)
    expect(windows).toHaveLength(1)
    helper.close()
    await expect(new Helper([join(folder, 'missing')]).ask('apps')).rejects.toMatchObject({ code: 'failed' })
  })
})
