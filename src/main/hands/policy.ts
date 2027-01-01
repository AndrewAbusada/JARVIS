import type { OpenWindow } from './helper'

/** Programs that can change Windows itself or hold secrets. Opening one always asks, and JARVIS never types or clicks in them. */
const SENSITIVE =
  /\b(?:cmd|command prompt|powershell|pwsh|terminal|windowsterminal|conhost|openconsole|wsl|ubuntu|debian|regedit|registry editor|mmc|taskmgr|task manager|services|gpedit|group policy|local security policy|computer management|disk management|diskpart|windows security|securityhealth\w*|sechealthui|credential\w*|consent|1password|keepass\w*|bitwarden|lastpass|dashlane|nordpass|proton pass|authenticator|windows sandbox|git bash|mintty|putty)\b/i

export const isSensitive = (name: string): boolean => SENSITIVE.test(name)
export const isSensitiveWindow = ({ app, file }: OpenWindow): boolean => isSensitive(app) || isSensitive(file)

/** Programs that show passwords. No picture of the screen is taken while one is open on it. */
const SECRETS = /\b(?:credential\w*|1password|keepass\w*|bitwarden|lastpass|dashlane|nordpass|proton pass|authenticator)\b/i
export const showsSecrets = ({ app, file, title }: OpenWindow): boolean => [app, file, title].some((name) => SECRETS.test(name))

/** Things on a screen that cost money or cannot be taken back. A spoken yes is not enough for these. */
const CONSEQUENTIAL =
  /\b(?:buy|pay|purchase|order|checkout|check out|subscribe|donate|transfer|send money|withdraw|sell|trade|bid|delete|remove|erase|discard|uninstall|format|reset|wipe|empty|deactivate|close account|unsubscribe|sign|agree|accept|confirm|authorize|allow|approve|publish|post|submit)\b/i
export const isConsequential = (name: string): boolean => CONSEQUENTIAL.test(name)

const NAMED = ['enter', 'tab', 'escape', 'space', 'backspace', 'pageup', 'pagedown', 'end', 'home', 'left', 'up', 'right', 'down', 'f5', 'f11']
/** Everyday shortcuts. Anything that closes, deletes or reaches into Windows is left out. */
const COMBINATIONS = new Set([
  ...['a', 'b', 'c', 'd', 'e', 'f', 'i', 'k', 'l', 'n', 'o', 'p', 'r', 's', 't', 'u', 'v', 'x', 'y', 'z'].map((key) => `ctrl+${key}`),
  ...['home', 'end', 'left', 'right', 'tab', 'enter'].map((key) => `ctrl+${key}`),
  ...['tab', 'left', 'right', 'up', 'down', 'home', 'end'].map((key) => `shift+${key}`),
  'ctrl+shift+t', 'ctrl+shift+tab', 'ctrl+shift+s', 'ctrl+shift+n', 'alt+left', 'alt+right'
])
const ALIASES: Record<string, string> = {
  control: 'ctrl', esc: 'escape', return: 'enter', spacebar: 'space', 'page up': 'pageup', 'page down': 'pagedown',
  'left arrow': 'left', 'right arrow': 'right', 'up arrow': 'up', 'down arrow': 'down'
}
const MODIFIERS = ['ctrl', 'alt', 'shift']

/** The keys to press, or null when the combination is not one JARVIS may use. */
export function readKeys(text: string): string[] | null {
  const keys = text.toLowerCase().split('+').map((key) => ALIASES[key.trim()] ?? key.trim())
  const ordered = [...MODIFIERS.filter((key) => keys.includes(key)), ...keys.filter((key) => !MODIFIERS.includes(key))]
  const known = ordered.length === 1 ? NAMED.includes(ordered[0]!) : COMBINATIONS.has(ordered.join('+'))
  return known && ordered.length === keys.length ? ordered : null
}

/** A safe web address, or null. Only ordinary web pages, never files or other programs. */
export function readSite(text: string): string | null {
  const trimmed = text.trim()
  const address = /^[a-z][a-z\d+.-]*:/i.test(trimmed) && !/^[\w.-]+:\d+(?:\/|$)/.test(trimmed) ? trimmed : `https://${trimmed}`
  try {
    const url = new URL(address)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    // "name@site" is a trick for making one site look like another.
    if (url.username || url.password || !url.hostname.includes('.')) return null
    return url.href.length <= 2000 ? url.href : null
  } catch {
    return null
  }
}

const plain = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** Find what the person most likely meant by a program's name. */
export function matchApp<T extends { name: string }>(wanted: string, apps: T[]): T | null {
  const name = plain(wanted)
  if (!name) return null
  const score = (app: string): number => {
    if (app === name) return 4
    // Names often carry their maker: "Word" and "Microsoft Word" are the same program.
    if (app.replace(/^(?:microsoft|google|adobe) /, '') === name.replace(/^(?:microsoft|google|adobe) /, '')) return 3
    if (app.startsWith(`${name} `)) return 2
    return ` ${app} `.includes(` ${name} `) || app.replaceAll(' ', '') === name.replaceAll(' ', '') ? 1 : 0
  }
  const found = apps
    .filter((app) => !/\b(?:uninstall|readme|release notes|help|documentation|website)\b/i.test(app.name))
    .map((app) => ({ app, score: score(plain(app.name)) }))
    .filter((match) => match.score > 0)
    .sort((a, b) => b.score - a.score || a.app.name.length - b.app.name.length)
  return found[0]?.app ?? null
}
