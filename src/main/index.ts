import { join } from 'node:path'
import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, Notification } from 'electron'
import { CHANNELS, type Result, type Snapshot, type View } from '@shared/api'
import { ACTIVITIES, applyFacts, deriveState, type AssistantError, type AssistantFacts } from '@shared/assistant'
import { cleanSettings, type Settings } from '@shared/settings'
import { isValidAccelerator, shortcutKeys } from '@shared/shortcut'
import { openDatabase, type Database } from './database'
import { TelemetryMonitor } from './telemetry'
import { JarvisTray } from './tray'
import { createWindow, guardPermissions } from './window'

/** Passed by Windows when it starts JARVIS at sign-in, so no window appears. */
const HIDDEN_FLAG = '--hidden'
const ERROR_SOURCES: readonly AssistantError['source'][] = ['shortcut', 'storage', 'microphone', 'audio-output']

// Lets the tests use a throwaway folder instead of real saved data.
if (process.env['JARVIS_USER_DATA']) app.setPath('userData', process.env['JARVIS_USER_DATA'])
app.setAppUserModelId('com.andrewabusada.jarvis')
Menu.setApplicationMenu(null)

const resource = (name: string): string =>
  join(app.getAppPath().replace('app.asar', 'app.asar.unpacked'), 'resources', name)

let database: Database
let settings: Settings
let facts: AssistantFacts
let window: BrowserWindow | null = null
let tray: JarvisTray | null = null
let shortcutActive = false
let quitting = false
let trayNoticeShown = false

const telemetry = new TelemetryMonitor((data) => send(CHANNELS.telemetry, data))

function send(channel: string, ...args: unknown[]): void {
  if (window && !window.isDestroyed()) window.webContents.send(channel, ...args)
}

function startupStatus(): Snapshot['startup'] {
  const supported = process.platform === 'win32' && app.isPackaged
  return { supported, enabled: supported && app.getLoginItemSettings({ args: [HIDDEN_FLAG] }).openAtLogin }
}

function snapshot(): Snapshot {
  return {
    version: app.getVersion(),
    settings,
    facts,
    state: deriveState(facts),
    shortcutActive,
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
  change({ muted })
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
    if (!trayNoticeShown && Notification.isSupported()) {
      trayNoticeShown = true
      new Notification({
        title: 'JARVIS is still running',
        body: 'Find it in the system tray, next to the clock. Right-click there to quit.',
        icon: resource('icon.png')
      }).show()
    }
  })
  created.webContents.on('render-process-gone', () => {
    if (quitting) return
    // Whatever was using the microphone went away with the page.
    change({ activity: 'idle' })
    created.webContents.reload()
  })
}

/** Register a handler that answers our own window only. */
function handle<Args extends unknown[]>(channel: string, handler: (...args: Args) => unknown): void {
  ipcMain.handle(channel, (event, ...args) => {
    if (event.sender !== window?.webContents || event.senderFrame !== event.sender.mainFrame) {
      throw new Error('Refused: unknown sender.')
    }
    return handler(...(args as Args))
  })
}

function registerHandlers(): void {
  handle(CHANNELS.getSnapshot, snapshot)
  handle(CHANNELS.updateSettings, (input: unknown) => {
    const { muted: _muted, shortcut: _shortcut, ...patch } = cleanSettings(input)
    saveSettings(patch)
    if (patch.alwaysOnTop !== undefined) window?.setAlwaysOnTop(patch.alwaysOnTop)
    publish()
  })
  handle(CHANNELS.setShortcut, (accelerator: string) => setShortcut(accelerator))
  handle(CHANNELS.setLaunchAtStartup, (enabled: unknown) => setLaunchAtStartup(enabled === true))
  handle(CHANNELS.setMuted, (muted: unknown) => setMuted(muted === true))
  handle(CHANNELS.setActivity, (activity: AssistantFacts['activity']) => {
    if (ACTIVITIES.includes(activity)) change({ activity })
  })
  handle(CHANNELS.reportError, (error: AssistantError) => {
    if (!ERROR_SOURCES.includes(error?.source)) return
    change({ activity: 'idle', error: { source: error.source, message: String(error.message).slice(0, 300) } })
  })
  handle(CHANNELS.clearError, () => change({ error: null }))
  handle(CHANNELS.listConversations, () => database.listConversations())
  handle(CHANNELS.getMessages, (id: unknown) => (Number.isInteger(id) ? database.getMessages(id as number) : []))
  handle(CHANNELS.deleteConversation, (id: unknown) => {
    if (Number.isInteger(id)) database.deleteConversation(id as number)
  })
  handle(CHANNELS.clearHistory, () => database.clearHistory())
}

function start(): void {
  let damagedCopy: string | null
  try {
    ;({ database, damagedCopy } = openDatabase(join(app.getPath('userData'), 'jarvis.db')))
  } catch (error) {
    dialog.showErrorBox('JARVIS could not open its saved data', error instanceof Error ? error.message : String(error))
    app.exit(1)
    return
  }

  settings = database.loadSettings()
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

  registerHandlers()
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
    database?.close()
  })
  // JARVIS lives in the tray, so having no windows is normal.
  app.on('window-all-closed', () => {})
  void app.whenReady().then(start)
} else {
  app.quit()
}
