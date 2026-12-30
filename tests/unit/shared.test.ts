import { describe, expect, it } from 'vitest'
import { applyFacts, deriveState, type AssistantFacts } from '@shared/assistant'
import { cleanSettings } from '@shared/settings'
import { isValidAccelerator, shortcutKeys, toAccelerator } from '@shared/shortcut'

const facts: AssistantFacts = { activity: 'idle', muted: false, error: null }
const press = { code: 'KeyJ', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false }

describe('assistant state', () => {
  it('reaches all six states', () => {
    expect(deriveState(facts)).toBe('standby')
    expect(deriveState({ ...facts, activity: 'listening' })).toBe('listening')
    expect(deriveState({ ...facts, activity: 'thinking' })).toBe('thinking')
    expect(deriveState({ ...facts, activity: 'speaking' })).toBe('speaking')
    expect(deriveState({ ...facts, muted: true })).toBe('muted')
    expect(deriveState({ ...facts, error: { source: 'microphone', message: 'x' } })).toBe('error')
  })
  it('stops listening when muted, and cannot start again until unmuted', () => {
    const muted = applyFacts({ ...facts, activity: 'listening' }, { muted: true })
    expect(muted.activity).toBe('idle')
    expect(applyFacts(muted, { activity: 'listening' }).activity).toBe('idle')
  })
  it('keeps speaking while the microphone is muted', () => {
    expect(deriveState(applyFacts({ ...facts, activity: 'speaking' }, { muted: true }))).toBe('speaking')
  })
})

describe('settings', () => {
  it('drops unknown keys and wrong types, and limits numbers', () => {
    expect(cleanSettings({ closeToTray: 'yes', outputVolume: 7, evil: 1, reducedMotion: true })).toEqual({
      outputVolume: 1,
      reducedMotion: true
    })
    expect(cleanSettings({ outputVolume: Number.NaN })).toEqual({})
    expect(cleanSettings(null)).toEqual({})
  })
})

describe('shortcut', () => {
  it('turns key presses into shortcuts', () => {
    expect(toAccelerator({ ...press, ctrlKey: true, altKey: true })).toBe('Control+Alt+J')
    expect(toAccelerator({ ...press, code: 'ArrowUp', metaKey: true })).toBe('Super+Up')
    expect(toAccelerator({ ...press, code: 'ControlLeft', ctrlKey: true })).toBeNull()
  })
  it('refuses keys that would take over normal typing', () => {
    expect(toAccelerator(press)).toBeNull()
    expect(toAccelerator({ ...press, shiftKey: true })).toBeNull()
    for (const bad of ['J', 'Shift+J', 'Control+Control+J', 'Control+', 'Bad+J', 42]) expect(isValidAccelerator(bad)).toBe(false)
  })
  it('shows Windows key names', () => expect(shortcutKeys('Control+Super+Return')).toEqual(['Ctrl', 'Win', 'Enter']))
})
