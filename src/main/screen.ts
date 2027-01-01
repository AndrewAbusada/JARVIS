import { setTimeout as pause } from 'node:timers/promises'
import { desktopCapturer, screen, type BrowserWindow } from 'electron'

/** Enough to read small text, without a slow upload. */
const LONGEST_SIDE = 1920
/** Windows needs a moment to draw the screen again without JARVIS on it. */
const HIDE_MS = 250

/** Remember which screen the person is using now, and take one picture of it later. */
export function aimAtScreen(own: () => BrowserWindow | null): () => Promise<string> {
  const { id } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  return async () => {
    const display = screen.getAllDisplays().find((one) => one.id === id) ?? screen.getPrimaryDisplay()
    const window = own()
    // Leaves JARVIS itself out of the picture, so that what is behind it can be seen.
    window?.setContentProtection(true)
    try {
      await pause(HIDE_MS)
      const scale = Math.min(display.scaleFactor, LONGEST_SIDE / Math.max(display.size.width, display.size.height))
      const thumbnailSize = { width: Math.round(display.size.width * scale), height: Math.round(display.size.height * scale) }
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize })
      // Never fall back to another screen: that one may show something the person did not mean to share.
      const source = sources.find((one) => one.display_id === String(display.id)) ?? (sources.length === 1 ? sources[0] : undefined)
      if (!source || source.thumbnail.isEmpty()) throw new Error('Windows gave no picture of the screen.')
      return source.thumbnail.toJPEG(85).toString('base64')
    } finally {
      if (window && !window.isDestroyed()) window.setContentProtection(false)
    }
  }
}
