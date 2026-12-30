const MODIFIERS = new Set(['Control', 'Alt', 'Shift', 'Super'])

const NAMED_KEYS: Record<string, string> = {
  Space: 'Space',
  Enter: 'Return',
  Tab: 'Tab',
  Backspace: 'Backspace',
  Insert: 'Insert',
  Delete: 'Delete',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right'
}

export interface KeyPress {
  code: string
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
  metaKey: boolean
}

/** Turn a key press into Electron's shortcut format, or null if it is not usable yet. */
export function toAccelerator(press: KeyPress): string | null {
  const key =
    /^Key([A-Z])$/.exec(press.code)?.[1] ??
    /^Digit(\d)$/.exec(press.code)?.[1] ??
    /^(F(?:[1-9]|1\d|2[0-4]))$/.exec(press.code)?.[1] ??
    NAMED_KEYS[press.code]
  if (!key) return null
  const parts: string[] = []
  if (press.ctrlKey) parts.push('Control')
  if (press.altKey) parts.push('Alt')
  if (press.shiftKey) parts.push('Shift')
  if (press.metaKey) parts.push('Super')
  const accelerator = [...parts, key].join('+')
  return isValidAccelerator(accelerator) ? accelerator : null
}

/** Shift alone is refused, because it would take over ordinary typing. */
export function isValidAccelerator(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const parts = value.split('+')
  const key = parts.pop()
  if (!key || new Set(parts).size !== parts.length) return false
  if (!parts.every((part) => MODIFIERS.has(part))) return false
  if (!parts.some((part) => part !== 'Shift')) return false
  return /^([A-Z]|\d|F([1-9]|1\d|2[0-4]))$/.test(key) || Object.values(NAMED_KEYS).includes(key)
}

/** The names printed on a Windows keyboard. */
export function shortcutKeys(accelerator: string): string[] {
  const labels: Record<string, string> = { Control: 'Ctrl', Super: 'Win', Return: 'Enter' }
  return accelerator.split('+').map((part) => labels[part] ?? part)
}
