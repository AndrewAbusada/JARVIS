import { nextTime, type Reminder } from '@shared/reminders'
import type { Database } from './database'

/** Never wait longer than this at once, because the clock can change and the computer can sleep. */
const LONGEST_WAIT = 5 * 60_000

/** Keeps the saved reminders, and says when they are due. */
export class Reminders {
  private timer: NodeJS.Timeout | undefined

  constructor(
    private readonly database: Pick<Database, 'listReminders' | 'addReminder' | 'moveReminder' | 'deleteReminder'>,
    private readonly parts: { due(reminders: Reminder[]): void; changed(): void }
  ) {}

  /** Soonest first. */
  list(): Reminder[] {
    return this.database.listReminders()
  }

  add(reminder: Omit<Reminder, 'id'>): void {
    this.database.addReminder(reminder)
    this.parts.changed()
    this.check()
  }

  remove(id: number): void {
    this.database.deleteReminder(id)
    this.parts.changed()
    this.check()
  }

  /** Announce what is due, including anything missed while JARVIS was closed, and wait for the next one. */
  check(): void {
    clearTimeout(this.timer)
    const now = Date.now()
    const due = this.list().filter(({ at }) => at <= now)
    for (const reminder of due) {
      const next = nextTime(reminder, now)
      if (next === null) this.database.deleteReminder(reminder.id)
      else this.database.moveReminder(reminder.id, next)
    }
    const upcoming = this.list()[0]
    if (upcoming) this.timer = setTimeout(() => this.check(), Math.min(LONGEST_WAIT, upcoming.at - now))
    if (due.length === 0) return
    this.parts.due(due)
    this.parts.changed()
  }

  close(): void {
    clearTimeout(this.timer)
  }
}
