export const REPEATS = ['never', 'daily', 'weekdays', 'weekly'] as const
export type Repeat = (typeof REPEATS)[number]

export interface Reminder {
  id: number
  /** Empty for a plain timer. */
  text: string
  at: number
  repeat: Repeat
}

export const MOST_REMINDERS = 50
const DAY = 24 * 60 * 60 * 1000

/** The next time a repeating reminder is due after now, at the same time of day. Null when it does not repeat. */
export function nextTime({ at, repeat }: Pick<Reminder, 'at' | 'repeat'>, now: number): number | null {
  if (repeat === 'never') return null
  const next = new Date(at)
  do {
    // Moves the calendar day, so that the hour stays right when the clocks change.
    next.setDate(next.getDate() + (repeat === 'weekly' ? 7 : 1))
  } while (next.getTime() <= now || (repeat === 'weekdays' && [0, 6].includes(next.getDay())))
  return next.getTime()
}

const startOfDay = (time: number): number => new Date(time).setHours(0, 0, 0, 0)

/** The day and time, the way a person would say them. */
export function sayWhen(at: number, now: number): string {
  const date = new Date(at)
  const time = date.toLocaleTimeString('en-US', { hour: 'numeric', ...(date.getMinutes() ? { minute: '2-digit' } : {}) })
  const days = Math.round((startOfDay(at) - startOfDay(now)) / DAY)
  if (days === 0) return `today at ${time}`
  if (days === 1) return `tomorrow at ${time}`
  const day = days > 1 && days < 7 ? { weekday: 'long' as const } : { month: 'long' as const, day: 'numeric' as const }
  return `on ${date.toLocaleDateString('en-US', day)} at ${time}`
}

/** "1 hour and 30 minutes" */
export function sayDuration(seconds: number): string {
  const parts = [
    [Math.floor(seconds / 3600), 'hour'],
    [Math.floor((seconds % 3600) / 60), 'minute'],
    [Math.round(seconds % 60), 'second']
  ] as const
  return parts.filter(([count]) => count > 0).map(([count, unit]) => `${count} ${unit}${count === 1 ? '' : 's'}`).join(' and ')
}
