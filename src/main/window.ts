import { join } from 'node:path'
import { BrowserWindow, session } from 'electron'

export const TITLE_BAR_HEIGHT = 44

export function createWindow(options: { alwaysOnTop: boolean; icon: string }): BrowserWindow {
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 940,
    minHeight: 640,
    show: false,
    title: 'JARVIS',
    icon: options.icon,
    backgroundColor: '#02060d',
    alwaysOnTop: options.alwaysOnTop,
    // Keeps the real Windows buttons, so snapping and the Windows 11 layout menu still work.
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#02060d', symbolColor: '#8fb4cc', height: TITLE_BAR_HEIGHT },
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      // JARVIS has to be able to speak without the window being clicked first.
      autoplayPolicy: 'no-user-gesture-required'
    }
  })

  // The interface is one local page. Nothing may navigate it away or open more windows.
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  const devServer = process.env['ELECTRON_RENDERER_URL']
  if (devServer) void window.loadURL(devServer)
  else void window.loadFile(join(import.meta.dirname, '../renderer/index.html'))

  return window
}

/** JARVIS has nothing to spell-check, and the browser engine would fetch a dictionary from Google for it. */
export function stopDictionaryDownload(): void {
  session.defaultSession.setSpellCheckerEnabled(false)
  session.defaultSession.setSpellCheckerLanguages([])
}

/** Allow the microphone for our own window only, and never while muted. Refuse everything else. */
export function guardPermissions(getWindow: () => BrowserWindow | null, isMuted: () => boolean): void {
  const isOurs = (contents: Electron.WebContents | null): boolean =>
    contents !== null && contents === getWindow()?.webContents

  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    if (!isOurs(contents)) return callback(false)
    if (permission === 'speaker-selection') return callback(true)
    const types = 'mediaTypes' in details ? (details.mediaTypes ?? []) : []
    const audioOnly = types.length > 0 && types.every((type) => type === 'audio')
    callback(permission === 'media' && audioOnly && !isMuted())
  })

  session.defaultSession.setPermissionCheckHandler((contents, permission, _origin, details) => {
    if (!isOurs(contents)) return false
    if (permission === 'speaker-selection') return true
    return permission === 'media' && details.mediaType !== 'video'
  })
}
