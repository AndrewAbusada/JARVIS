import { join } from 'node:path'
import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, net, Notification, powerMonitor, safeStorage, shell } from 'electron'
import { CHANNELS, type MicUse, type Result, type Snapshot, type View } from '@shared/api'
import { checkCommand, type PlanAnswer, type Power } from '@shared/actions'
import { applyFacts, deriveState, type AssistantError, type AssistantFacts } from '@shared/assistant'
import { checkMemory, MOST_MEMORIES, tidy, type Memory, type MemoryChange } from '@shared/memory'
import { AI_SERVICES, cleanSettings, levelOf, serviceFor, type AiService, type Settings } from '@shared/settings'
import { checkPlanItem, dateKey, readPlanItem } from '@shared/planner'
import { sayWhen } from '@shared/reminders'
import { isValidAccelerator, shortcutKeys } from '@shared/shortcut'
import { answerAbout, checkKey, describeAiError, looksLikeKey, streamReply, warmUp } from './ai'
import { actionTools } from './ai/actions'
import { Hands, controlData, realFolders } from './hands'
import { Helper } from './hands/helper'
import { openDatabase, type Database } from './database'
import { TelemetryMonitor } from './telemetry'
import { news, NoInfo, scores, weather } from './live-info'
import { Reminders } from './reminders'
import { aimAtScreen } from './screen'
import { JarvisTray } from './tray'
import { VoiceService } from './voice/service'
import { VoiceSession } from './voice/session'
import { createWindow, guardPermissions, stopDictionaryDownload } from './window'

/** Passed by Windows when it starts JARVIS at sign-in, so no window appears. */
const HIDDEN_FLAG = '--hidden'
const ERROR_SOURCES: readonly AssistantError['source'][] = ['microphone', 'audio-output']
/** Each secret's name in saved data. */
const KEY_NAMES: Record<AiService, string> = { claude: 'anthropic-api-key', gemini: 'gemini-api-key' }
/** Marks speech from the voice preview in Settings, which is not part of a conversation. */
const TRY_VOICE = -1
/** Lets the tests stand in for Windows. Ignored in the installed app. */
const TEST_HANDS = app.isPackaged ? undefined : process.env['JARVIS_HANDS']
/** Lets the tests stand in for the AI service. Ignored in the installed app, so a key can't be sent elsewhere. */
const AI_ADDRESS = app.isPackaged ? undefined : process.env['JARVIS_AI_URL']

// Lets the tests use a throwaway folder instead of real saved data.
if (process.env['JARVIS_USER_DATA']) app.setPath('userData', process.env['JARVIS_USER_DATA'])
app.setAppUserModelId('com.andrewabusada.jarvis')
Menu.setApplicationMenu(null)

const resource = (name: string): string =>
  join(app.getAppPath().replace('app.asar', 'app.asar.unpacked'), 'resources', name)

let database: Database
let settings: Settings
let memories: Memory[] = []
let facts: AssistantFacts
let window: BrowserWindow | null = null
let tray: JarvisTray | null = null
let shortcutActive = false
let quitting = false
let voice: VoiceService
let session: VoiceSession
const apiKeys: Partial<Record<AiService, string>> = {}
/** A microphone or speaker test in Settings, which pauses the conversation. */
let testing: 'listening' | 'speaking' | null = null
let microphoneFailed = false
let hands: Hands
let reminders: Reminders
/** Reminders that are due and not said aloud yet. */
let unsaid: string[] = []
let possible: Power[] = []
let onBattery = false
/** The computer is asleep or just waking up. Sound devices are not ready yet. */
let asleep = false

const telemetry = new TelemetryMonitor((data) => send(CHANNELS.telemetry, data))

function send(channel: string, ...args: unknown[]): void {
  if (window && !window.isDestroyed()) window.webContents.send(channel, ...args)
}

function startupStatus(): Snapshot['startup'] {
  const supported = process.platform === 'win32' && app.isPackaged
  return { supported, enabled: supported && app.getLoginItemSettings({ args: [HIDDEN_FLAG] }).openAtLogin }
}

/** The key for whichever service the chosen model belongs to. */
const currentKey = (): string | undefined => apiKeys[serviceFor(settings.model)]

const savingBattery = (): boolean => onBattery && settings.saveBattery

const canConverse = (): boolean => voice.status.engine === 'ready' && currentKey() !== undefined

function micUse(): MicUse {
  if (facts.muted || microphoneFailed || asleep) return 'off'
  if (testing) return testing === 'listening' ? 'test' : 'off'
  if (!canConverse()) return 'off'
  if (facts.activity !== 'idle') return 'conversation'
  return settings.wakeWord && !savingBattery() ? 'wake-word' : 'off'
}

/** Tell the conversation whether it may use the microphone. */
function syncSession(): void {
  session.configure(canConverse() && !facts.muted && !testing && !microphoneFailed && !asleep, settings.wakeWord && !savingBattery())
}

function snapshot(): Snapshot {
  return {
    version: app.getVersion(),
    settings,
    facts,
    state: deriveState(facts),
    shortcutActive,
    voice: voice.status,
    hasApiKey: currentKey() !== undefined,
    micUse: micUse(),
    memories,
    control: controlData(database),
    possible,
    reminders: reminders.list(),
    planner: database.listPlanItems(),
    savingBattery: savingBattery(),
    startup: startupStatus()
  }
}

function publish(): void {
  tray?.update(deriveState(facts), facts.muted)
  send(CHANNELS.snapshotChanged, snapshot())
}

function change(update: Partial<AssistantFacts>): void {
  facts = applyFacts(facts, update)
  publish()
}

function saveSettings(patch: Partial<Settings>): void {
  database.saveSettings(patch)
  settings = { ...settings, ...patch }
}

function setMuted(muted: boolean): void {
  saveSettings({ muted })
  if (muted) testing = testing === 'listening' ? null : testing
  else microphoneFailed = false
  change({ muted })
  syncSession()
}

function showWindow(): void {
  if (!window || window.isDestroyed()) openWindow()
  if (!window) return
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
}

function activate(): void {
  showWindow()
  send(CHANNELS.activated)
  talk()
}

function talk(): void {
  if (testing) return
  microphoneFailed = false
  syncSession()
  warmUp(settings.model, AI_ADDRESS)
  hands.warmUp()
  session.talk()
}

/** Bring the window into view without taking the keyboard away from what the person is doing. */
function revealWindow(): void {
  if (!settings.showOnWake || !window || window.isDestroyed()) return
  if (window.isMinimized()) window.restore()
  if (!window.isVisible()) window.showInactive()
}

async function setApiKey(input: unknown): Promise<Result> {
  const key = typeof input === 'string' ? input.trim() : ''
  // Held on to, because the choice of model could change while the key is being checked.
  const { model } = settings
  const service = serviceFor(model)
  const { name, keyStart } = AI_SERVICES[service]
  if (!looksLikeKey(service, key)) return { ok: false, error: `That is not a ${name} API key. It should start with ${keyStart}` }
  try {
    await checkKey(key, model, AI_ADDRESS)
  } catch (error) {
    return { ok: false, error: describeAiError(error).message }
  }
  if (!(await safeStorage.isAsyncEncryptionAvailable())) {
    return { ok: false, error: 'This computer cannot store the key securely, so it was not saved.' }
  }
  database.saveSecret(KEY_NAMES[service], await safeStorage.encryptStringAsync(key))
  apiKeys[service] = key
  if (facts.error?.source === 'ai') change({ error: null })
  syncSession()
  publish()
  return { ok: true }
}

async function loadApiKey(service: AiService): Promise<void> {
  const encrypted = database.loadSecret(KEY_NAMES[service])
  if (!encrypted) return
  try {
    apiKeys[service] = (await safeStorage.decryptStringAsync(Buffer.from(encrypted))).result
  } catch (error) {
    console.error('The saved key could not be read', error)
    if (service === serviceFor(settings.model)) {
      change({ error: { source: 'ai', message: 'Windows could not unlock the saved AI key. Add it again in Settings.' } })
    }
  }
  syncSession()
  publish()
}

function createVoice(): void {
  const folder = process.env['JARVIS_VOICE_DIR'] ?? join(app.getPath('userData'), 'voice')
  // Electron's own fetch follows the Windows proxy settings.
  const fetcher = ((url: string) => net.fetch(url)) as typeof fetch
  voice = new VoiceService(folder, fetcher, {
    onStatus: () => {
      syncSession()
      publish()
      speakUp()
    },
    onEars: (event) => {
      if (event.type === 'wake') {
        revealWindow()
        hands.warmUp()
      }
      if (event.type === 'wake' || event.type === 'speech-started') warmUp(settings.model, AI_ADDRESS)
      session.hear(event)
    },
    onSpeech: ({ turn, index, samples, sampleRate }) => send(CHANNELS.play, { turn, index, samples, sampleRate }),
    onFailure: (message) => change({ activity: 'idle', error: { source: 'voice', message } })
  })
  session = new VoiceSession({
    setEars: (mode, keep) => voice.setMode(mode, keep),
    say: (turn, index, text) => voice.say(turn, index, text, settings),
    silence: () => {
      voice.cancelSpeech()
      send(CHANNELS.silence)
    },
    duck: (quiet) => send(CHANNELS.duck, quiet),
    cue: () => send(CHANNELS.cue),
    reply: (history, signal) =>
      streamReply({
        apiKey: currentKey() ?? '',
        model: settings.model,
        baseURL: AI_ADDRESS,
        history,
        signal,
        memories: settings.useMemory ? memories : null,
        actions: actionTools(hands.powers, database.listCommands()),
        reminders: reminders.list(),
        planner: database.listPlanItems()
      }),
    changeMemory,
    prepare: (requests, signal) => hands.prepare(requests, signal),
    question: (plan) => hands.question(plan),
    decline: (id, said) => hands.decline(id, said),
    carryOut: (id, answer, signal) => hands.carryOut(id, answer, signal),
    describeError: (error) => {
      console.error('The AI request failed', error)
      return describeAiError(error)
    },
    startConversation: (title) => database.startConversation(title),
    saveMessage: (id, role, content) => database.addMessage(id, role, content),
    onActivity: (activity) => {
      // After this turn has fully ended.
      if (activity === 'idle') setTimeout(speakUp, 300)
      if (testing) return
      // Trying again is how a person answers an error, so it goes away by itself.
      const stale = activity === 'listening' && ['ai', 'voice', 'microphone'].includes(facts.error?.source ?? '')
      if (activity !== facts.activity || stale) change({ activity, ...(stale ? { error: null } : {}) })
    },
    onError: (error) => change({ error }),
    onLive: (live) => send(CHANNELS.live, live)
  })
}

async function createHands(): Promise<void> {
  const command = TEST_HANDS
    ? (JSON.parse(TEST_HANDS) as string[])
    : process.platform === 'win32'
      ? [resource('jarvis-hands.exe')]
      : null
  possible = command ? ['apps', 'sites', 'files', 'input', 'screen', 'reminders', 'planner', 'live', 'sound', 'commands'] : ['sites', 'files', 'screen', 'reminders', 'planner', 'live']
  const names = { Desktop: 'desktop', Documents: 'documents', Downloads: 'downloads', Pictures: 'pictures', Music: 'music', Videos: 'videos' } as const
  const testFolders = app.isPackaged ? undefined : process.env['JARVIS_FOLDERS']
  hands = new Hands({
    helper: command && new Helper(command),
    folders: await realFolders((name) => (testFolders ? join(testFolders, name) : app.getPath(names[name]))),
    database,
    level: (power) => levelOf(settings, power),
    openSite: (url) => shell.openExternal(url),
    openPath: (path) => shell.openPath(path),
    lookAtScreen: () => {
      const picture = aimAtScreen(() => window)
      // Settled when the person is asked, so that the picture goes where the question said.
      const { model } = settings
      return {
        company: AI_SERVICES[serviceFor(model)].company,
        look: (question, signal) => answerWith(model, question, signal, async () => ({ image: await picture() }))
      }
    },
    reminders,
    planner: {
      list: () => database.listPlanItems(),
      add: (item) => database.addPlanItem(item),
      remove: (id) => database.deletePlanItem(id),
      check: (id, doneOn) => database.checkPlanItem(id, doneOn)
    },
    lookUp: (what, { about, league }, question, signal) =>
      answerWith(settings.model, question, signal, async () => {
        // Electron's own fetch follows the Windows proxy settings.
        const fetcher = (url: string, init: { signal: AbortSignal }): Promise<Response> => net.fetch(url, init)
        if (what === 'weather') return { facts: await weather(fetcher, about, signal) }
        return { facts: await (what === 'news' ? news(fetcher, about, signal) : scores(fetcher, league, about, signal)) }
      }),
    changed: publish
  })
}

/** Get a picture or facts, and have the AI answer one question from them. Problems come back in words for the person. */
async function answerWith(
  model: string,
  question: string,
  signal: AbortSignal,
  get: () => Promise<{ image: string } | { facts: string }>
): Promise<string> {
  try {
    const source = await get()
    signal.throwIfAborted()
    return await answerAbout({ apiKey: apiKeys[serviceFor(model)] ?? '', model, baseURL: AI_ADDRESS, question, signal, ...source })
  } catch (error) {
    if (!signal.aborted) console.error('A question could not be answered', error)
    throw error instanceof NoInfo ? error : new Error(describeAiError(error).message)
  }
}

function createReminders(): void {
  reminders = new Reminders(database, {
    changed: publish,
    due: (due) => {
      for (const { text, at } of due) {
        const late = Date.now() - at > 90_000
        const words = text || 'Your timer is done'
        unsaid.push(`${text ? 'Reminder' : 'Time is up'}${late ? `, from ${sayWhen(at, Date.now()).replace(/^on /, '')}` : ''}: ${words}.`)
        if (!Notification.isSupported()) continue
        const notification = new Notification({
          title: text || 'Timer',
          body: late ? `This was due ${sayWhen(at, Date.now())}.` : text ? 'Reminder from JARVIS' : 'Time is up.',
          icon: resource('icon.png')
        })
        notification.on('click', showWindow)
        notification.show()
      }
      speakUp()
    }
  })
}

/** Say reminders that are due, once JARVIS is free to talk. The notification has already appeared either way. */
function speakUp(): void {
  if (unsaid.length === 0 || testing || asleep || quitting || voice.status.engine !== 'ready') return
  if (session.announce(unsaid.join(' '))) unsaid = []
}

/** Sound devices drop out when a laptop sleeps, so let go of the microphone and open it again afterwards. */
function watchPower(): void {
  onBattery = powerMonitor.isOnBatteryPower()
  const battery = (now: boolean) => (): void => {
    onBattery = now
    syncSession()
    publish()
  }
  powerMonitor.on('on-battery', battery(true))
  powerMonitor.on('on-ac', battery(false))
  powerMonitor.on('suspend', () => {
    asleep = true
    session.stop()
    syncSession()
    publish()
  })
  powerMonitor.on('resume', () =>
    setTimeout(() => {
      asleep = false
      microphoneFailed = false
      if (facts.error?.source === 'microphone') change({ error: null })
      syncSession()
      publish()
      reminders.check()
      speakUp()
    }, 2000)
  )
}

function memoriesChanged(): void {
  memories = database.listMemories()
  publish()
}

/** Carry out a change the person approved. */
function changeMemory(change: MemoryChange): void {
  if (change.kind === 'forget') database.deleteMemory(change.id)
  // The old one may have been deleted while JARVIS was asking.
  else if (change.kind === 'add' || !database.updateMemory(change.id, change.content)) database.addMemory(change.content)
  memoriesChanged()
}

/** Save what the person typed in the Memory tab, as a new memory or over an old one. */
function writeMemory(input: unknown, id?: unknown): Result {
  const content = typeof input === 'string' ? tidy(input) : ''
  const check = checkMemory(content, memories.filter((memory) => memory.id !== id))
  if (!check.ok) return check
  if (id === undefined) {
    if (memories.length >= MOST_MEMORIES) return { ok: false, error: 'Memory is full. Delete some first.' }
    database.addMemory(content)
  } else if (!Number.isInteger(id) || !database.updateMemory(id as number, content)) {
    return { ok: false, error: 'That memory no longer exists.' }
  }
  memoriesChanged()
  return { ok: true }
}

function setTest(activity: unknown): void {
  if (activity !== 'idle' && activity !== 'listening' && activity !== 'speaking') return
  if (activity === 'listening') microphoneFailed = false
  if (activity !== 'idle') session.stop()
  const wasTesting = testing !== null
  testing = activity === 'idle' ? null : activity
  // Ending a test that is not running must not cut a real conversation short.
  if (testing || wasTesting) change({ activity })
  syncSession()
}

function navigate(view: View): void {
  showWindow()
  send(CHANNELS.navigate, view)
}

function setShortcut(accelerator: string): Result {
  if (!isValidAccelerator(accelerator)) return { ok: false, error: 'Use Ctrl, Alt or Win together with another key.' }
  if (accelerator === settings.shortcut && shortcutActive) return { ok: true }
  if (!globalShortcut.register(accelerator, activate)) {
    return { ok: false, error: `${shortcutKeys(accelerator).join(' + ')} is already used by another program.` }
  }
  if (shortcutActive) globalShortcut.unregister(settings.shortcut)
  shortcutActive = true
  saveSettings({ shortcut: accelerator })
  if (facts.error?.source === 'shortcut') change({ error: null })
  else publish()
  return { ok: true }
}

function setLaunchAtStartup(enabled: boolean): Result {
  if (!startupStatus().supported) return { ok: false, error: 'This only works in the installed Windows app.' }
  app.setLoginItemSettings({ openAtLogin: enabled, args: [HIDDEN_FLAG] })
  publish()
  return startupStatus().enabled === enabled ? { ok: true } : { ok: false, error: 'Windows did not accept the change.' }
}

function openWindow(): void {
  const created = createWindow({ alwaysOnTop: settings.alwaysOnTop, icon: resource('icon.png') })
  window = created
  created.on('show', () => telemetry.start())
  created.on('restore', () => telemetry.start())
  created.on('hide', () => telemetry.stop())
  created.on('minimize', () => telemetry.stop())
  created.on('close', (event) => {
    if (quitting) return
    if (!settings.closeToTray) return app.quit()
    event.preventDefault()
    created.hide()
    if (!settings.trayTipShown && Notification.isSupported()) {
      saveSettings({ trayTipShown: true })
      new Notification({
        title: 'JARVIS is still running',
        body: 'Find it in the system tray, next to the clock. Right-click there to quit.',
        icon: resource('icon.png')
      }).show()
    }
  })
  created.webContents.on('render-process-gone', () => {
    if (quitting) return
    // Whatever was using the microphone or speaker went away with the page.
    testing = null
    session.stop()
    created.webContents.reload()
  })
}

const isOurPage = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean =>
  event.sender === window?.webContents && event.senderFrame === event.sender.mainFrame

/** Receive one-way messages from our own window only. */
function listen<Args extends unknown[]>(channel: string, listener: (...args: Args) => void): void {
  ipcMain.on(channel, (event, ...args) => {
    if (isOurPage(event)) listener(...(args as Args))
  })
}

/** Register a handler that answers our own window only. */
function handle<Args extends unknown[]>(channel: string, handler: (...args: Args) => unknown): void {
  ipcMain.handle(channel, (event, ...args) => {
    if (!isOurPage(event)) throw new Error('Refused: unknown sender.')
    return handler(...(args as Args))
  })
}

function registerHandlers(): void {
  handle(CHANNELS.getSnapshot, snapshot)
  handle(CHANNELS.updateSettings, (input: unknown) => {
    const { muted: _muted, shortcut: _shortcut, ...patch } = cleanSettings(input)
    saveSettings(patch)
    if (patch.alwaysOnTop !== undefined) window?.setAlwaysOnTop(patch.alwaysOnTop)
    if (patch.inputDeviceId !== undefined) microphoneFailed = false
    if (patch.useMemory === false) session.drop()
    // A problem with one AI says nothing about another.
    if (patch.model !== undefined && facts.error?.source === 'ai') change({ error: null })
    syncSession()
    publish()
  })
  handle(CHANNELS.setShortcut, (accelerator: string) => setShortcut(accelerator))
  handle(CHANNELS.setLaunchAtStartup, (enabled: unknown) => setLaunchAtStartup(enabled === true))
  handle(CHANNELS.setMuted, (muted: unknown) => setMuted(muted === true))
  handle(CHANNELS.setActivity, setTest)
  handle(CHANNELS.reportError, (error: AssistantError) => {
    if (!ERROR_SOURCES.includes(error?.source)) return
    testing = null
    if (error.source === 'microphone') microphoneFailed = true
    session.stop()
    syncSession()
    change({ activity: 'idle', error: { source: error.source, message: String(error.message).slice(0, 300) } })
  })
  handle(CHANNELS.clearError, () => {
    microphoneFailed = false
    change({ error: null })
    syncSession()
  })
  handle(CHANNELS.addMemory, (content: unknown) => writeMemory(content))
  handle(CHANNELS.updateMemory, (id: unknown, content: unknown) => writeMemory(content, id ?? null))
  handle(CHANNELS.deleteMemory, (id: unknown) => {
    if (!Number.isInteger(id)) return
    database.deleteMemory(id as number)
    memoriesChanged()
  })
  handle(CHANNELS.clearMemories, () => {
    session.drop()
    database.clearMemories()
    memoriesChanged()
  })
  handle(CHANNELS.decideMemory, (suggestion: MemoryChange, accepted: unknown) => session.decide(suggestion, accepted === true))
  handle(CHANNELS.decidePlan, (id: unknown, answer: unknown) => {
    if (answer === 'yes' || answer === 'no' || answer === 'always' || Number.isInteger(answer)) session.decidePlan(Number(id), answer as PlanAnswer)
  })
  handle(CHANNELS.undoAction, (id: unknown) => (Number.isInteger(id) ? hands.undo(id as number) : ''))
  handle(CHANNELS.clearActions, () => {
    database.clearActions()
    publish()
  })
  handle(CHANNELS.addCommand, (nameInput: unknown, commandInput: unknown): Result => {
    const name = typeof nameInput === 'string' ? tidy(nameInput) : ''
    const command = typeof commandInput === 'string' ? commandInput.trim() : ''
    const check = checkCommand(name, command, database.listCommands())
    if (check.ok) database.addCommand(name, command)
    publish()
    return check
  })
  handle(CHANNELS.deleteCommand, (id: unknown) => {
    if (Number.isInteger(id)) database.deleteCommand(id as number)
    publish()
  })
  handle(CHANNELS.forgetApp, (id: unknown) => {
    database.forgetApp(String(id))
    publish()
  })
  handle(CHANNELS.removeReminder, (id: unknown) => {
    if (Number.isInteger(id)) reminders.remove(id as number)
  })
  handle(CHANNELS.savePlanItem, (id: unknown, input: unknown): Result => {
    const item = readPlanItem(input)
    const check = checkPlanItem(item, id === null ? database.listPlanItems().length : 0)
    if (!check.ok) return check
    if (Number.isInteger(id)) database.updatePlanItem(id as number, item)
    else database.addPlanItem(item)
    publish()
    return check
  })
  handle(CHANNELS.removePlanItem, (id: unknown) => {
    if (Number.isInteger(id)) database.deletePlanItem(id as number)
    publish()
  })
  handle(CHANNELS.checkPlanItem, (id: unknown, done: unknown) => {
    if (Number.isInteger(id)) database.checkPlanItem(id as number, done === true ? dateKey(new Date()) : '')
    publish()
  })
  handle(CHANNELS.setApiKey, setApiKey)
  handle(CHANNELS.removeApiKey, () => {
    session.stop()
    const service = serviceFor(settings.model)
    database.deleteSecret(KEY_NAMES[service])
    delete apiKeys[service]
    syncSession()
    publish()
  })
  handle(CHANNELS.openKeyPage, () => shell.openExternal(AI_SERVICES[serviceFor(settings.model)].keyPage))
  handle(CHANNELS.downloadVoice, () => voice.download())
  handle(CHANNELS.talk, talk)
  handle(CHANNELS.stopTalking, () => session.stop())
  handle(CHANNELS.newConversation, () => session.newConversation())
  handle(CHANNELS.getLive, () => session.live)
  handle(CHANNELS.tryVoice, () => {
    if (testing || voice.status.engine !== 'ready') return
    setTest('speaking')
    voice.say(TRY_VOICE, 0, 'Good to see you. This is how I will sound.', settings)
  })
  listen(CHANNELS.microphoneAudio, (samples: unknown) => {
    if (samples instanceof Float32Array && samples.length <= 4096 && !testing) voice.hear(samples)
  })
  listen(CHANNELS.chunkStarted, (turn: number, index: number) => session.chunkStarted(turn, index))
  listen(CHANNELS.chunkEnded, (turn: number, index: number) => {
    if (turn === TRY_VOICE) setTest('idle')
    else session.chunkEnded(turn, index)
  })
  handle(CHANNELS.listConversations, () => database.listConversations())
  handle(CHANNELS.getMessages, (id: unknown) => (Number.isInteger(id) ? database.getMessages(id as number) : []))
  handle(CHANNELS.deleteConversation, (id: unknown) => {
    if (!Number.isInteger(id)) return
    session.forget(id as number)
    database.deleteConversation(id as number)
  })
  handle(CHANNELS.clearHistory, () => {
    session.forget('all')
    database.clearHistory()
  })
}

async function start(): Promise<void> {
  let damagedCopy: string | null
  try {
    ;({ database, damagedCopy } = openDatabase(join(app.getPath('userData'), 'jarvis.db')))
  } catch (error) {
    dialog.showErrorBox('JARVIS could not open its saved data', error instanceof Error ? error.message : String(error))
    app.exit(1)
    return
  }

  settings = database.loadSettings()
  memories = database.listMemories()
  database.dropOldPlans(dateKey(new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)))
  facts = { activity: 'idle', muted: settings.muted, error: null }
  if (damagedCopy) {
    facts.error = {
      source: 'storage',
      message: `Saved data was damaged, so JARVIS started fresh. The old file was kept at ${damagedCopy}`
    }
  }

  shortcutActive = isValidAccelerator(settings.shortcut) && globalShortcut.register(settings.shortcut, activate)
  if (!shortcutActive && !facts.error) {
    facts.error = {
      source: 'shortcut',
      message: `Another program is using ${shortcutKeys(settings.shortcut).join(' + ')}. Choose a different shortcut in Settings.`
    }
  }

  stopDictionaryDownload()
  createReminders()
  await createHands()
  createVoice()
  registerHandlers()
  watchPower()
  guardPermissions(() => window, () => facts.muted)
  openWindow()
  tray = new JarvisTray(
    { normal: resource('tray.png'), muted: resource('tray-muted.png') },
    {
      open: showWindow,
      openSettings: () => navigate('settings'),
      toggleMute: () => setMuted(!facts.muted),
      quit: () => app.quit()
    }
  )
  publish()
  voice.start()
  reminders.check()
  for (const service of Object.keys(KEY_NAMES) as AiService[]) void loadApiKey(service)
  if (!process.argv.includes(HIDDEN_FLAG)) window?.once('ready-to-show', showWindow)
}

if (app.requestSingleInstanceLock()) {
  app.on('second-instance', () => app.whenReady().then(showWindow))
  app.on('before-quit', () => {
    quitting = true
  })
  app.on('will-quit', () => {
    globalShortcut.unregisterAll()
    telemetry.stop()
    tray?.destroy()
    voice?.close()
    hands?.close()
    database?.close()
  })
  // JARVIS lives in the tray, so having no windows is normal.
  app.on('window-all-closed', () => {})
  void app.whenReady().then(start)
} else {
  app.quit()
}
