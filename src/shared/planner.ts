import type { Result } from './api'

/** One thing in the daily planner. It belongs to one date, or comes back on some days of the week. */
export interface PlanItem {
  id: number
  text: string
  /** More detail, such as the exercises of a workout. */
  notes: string
  /** HH:MM, or empty when it can happen any time. */
  time: string
  /** 0 is Sunday. Empty for something that happens once. */
  days: number[]
  /** YYYY-MM-DD. Empty for something that repeats. */
  date: string
  /** The last date it was checked off. */
  doneOn: string
}
export type NewPlanItem = Omit<PlanItem, 'id' | 'doneOn'>

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const
export const MOST_PLAN_ITEMS = 100
export const LONGEST_PLAN_TEXT = 120
export const LONGEST_PLAN_NOTES = 1000

/** The local date as YYYY-MM-DD. */
export function dateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/** What is planned for one day: things with a time first, in order. */
export function planFor(items: PlanItem[], day: Date): PlanItem[] {
  const key = dateKey(day)
  return items
    .filter((item) => (item.date ? item.date === key : item.days.includes(day.getDay())))
    .sort((a, b) => (a.time || '99').localeCompare(b.time || '99') || a.id - b.id)
}

/** "5 PM" or "5:30 PM" */
export function sayTime(time: string): string {
  const [hours = 0, minutes = 0] = time.split(':').map(Number)
  return new Date(2000, 0, 1, hours, minutes).toLocaleTimeString('en-US', { hour: 'numeric', ...(minutes ? { minute: '2-digit' } : {}) })
}

export function sayDays(days: number[]): string {
  const key = [...days].sort().join('')
  if (key === '0123456') return 'every day'
  if (key === '12345') return 'weekdays'
  if (key === '06') return 'weekends'
  // Weeks start on Monday here, so that a weekend stays together.
  return [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((day) => DAY_NAMES[day]!.slice(0, 3)).join(', ')
}

/** Keep only what belongs in a planner, whoever sent it. */
export function readPlanItem(input: unknown): NewPlanItem {
  const { text, notes, time, days, date } = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>
  const clean = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
  const chosen = Array.isArray(days) ? [...new Set(days.filter((day): day is number => Number.isInteger(day) && day >= 0 && day <= 6))].sort() : []
  const isDate = /^\d{4}-\d\d-\d\d$/.test(clean(date)) && !Number.isNaN(Date.parse(clean(date)))
  return {
    text: clean(text).replace(/\s+/g, ' '),
    notes: clean(notes),
    time: /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(clean(time)) ? clean(time) : '',
    days: chosen,
    date: chosen.length ? '' : isDate ? clean(date) : dateKey(new Date())
  }
}

export function checkPlanItem(item: NewPlanItem, others: number): Result {
  if (!item.text) return { ok: false, error: 'Write what you want to do.' }
  if (item.text.length > LONGEST_PLAN_TEXT || item.notes.length > LONGEST_PLAN_NOTES) return { ok: false, error: 'That is too long.' }
  if (others >= MOST_PLAN_ITEMS) return { ok: false, error: 'Your planner is full. Remove something first.' }
  return { ok: true }
}
