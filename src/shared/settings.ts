export interface Settings {
  muted: boolean
  shortcut: string
  /** Closing the window keeps JARVIS running in the tray. */
  closeToTray: boolean
  alwaysOnTop: boolean
  /** Empty means the Windows default device. */
  inputDeviceId: string
  outputDeviceId: string
  /** 0 to 1. */
  outputVolume: number
  reducedMotion: boolean
}

export const DEFAULT_SETTINGS: Settings = {
  muted: false,
  shortcut: 'Control+Alt+J',
  closeToTray: true,
  alwaysOnTop: false,
  inputDeviceId: '',
  outputDeviceId: '',
  outputVolume: 0.8,
  reducedMotion: false
}

/** Settings the interface may change directly. Mute and the shortcut have their own calls. */
export type EditableSettings = Omit<Settings, 'muted' | 'shortcut'>

/** Keep only known keys whose values have the right type and range. */
export function cleanSettings(input: unknown): Partial<Settings> {
  if (typeof input !== 'object' || input === null) return {}
  const clean: Record<string, unknown> = {}
  for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS)) {
    if (!Object.hasOwn(input, key)) continue
    const value = (input as Record<string, unknown>)[key]
    if (typeof value !== typeof fallback) continue
    if (typeof value === 'number') {
      if (Number.isFinite(value)) clean[key] = Math.min(1, Math.max(0, value))
    } else if (typeof value !== 'string' || value.length <= 512) {
      clean[key] = value
    }
  }
  return clean as Partial<Settings>
}
