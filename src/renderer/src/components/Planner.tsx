import { Check, ChevronDown, ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { dateKey, DAY_NAMES, LONGEST_PLAN_NOTES, LONGEST_PLAN_TEXT, planFor, sayDays, sayTime, type PlanItem } from '@shared/planner'
import { useStore } from '../lib/store'

/** Monday first. */
const WEEK = [1, 2, 3, 4, 5, 6, 0]

function PlanForm({ item, date, onDone }: { item?: PlanItem; date: string; onDone: () => void }): React.JSX.Element {
  const [text, setText] = useState(item?.text ?? '')
  const [time, setTime] = useState(item?.time ?? '')
  const [notes, setNotes] = useState(item?.notes ?? '')
  const [days, setDays] = useState(item?.days ?? [])
  const [problem, setProblem] = useState('')

  async function save(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    const result = await window.jarvis.savePlanItem(item?.id ?? null, { text, notes, time, days, date: days.length ? '' : item?.date || date })
    if (result.ok) onDone()
    else setProblem(result.error)
  }

  return (
    <form className="plan-form" onSubmit={save} onKeyDown={(event) => event.key === 'Escape' && onDone()}>
      <input aria-label="What to do" placeholder="Gym, homework, dinner" maxLength={LONGEST_PLAN_TEXT} autoFocus value={text} onChange={(event) => setText(event.target.value)} />
      <input aria-label="Time" type="time" value={time} onChange={(event) => setTime(event.target.value)} />
      <textarea aria-label="Notes" placeholder="Notes, like your exercises" rows={2} maxLength={LONGEST_PLAN_NOTES} value={notes} onChange={(event) => setNotes(event.target.value)} />
      <fieldset>
        <legend>{days.length ? `Repeats ${sayDays(days)}` : 'Repeat on'}</legend>
        {WEEK.map((day) => (
          <button
            key={day}
            type="button"
            aria-label={DAY_NAMES[day]}
            aria-pressed={days.includes(day)}
            onClick={() => setDays(days.includes(day) ? days.filter((one) => one !== day) : [...days, day])}
          >
            {DAY_NAMES[day]![0]}
          </button>
        ))}
      </fieldset>
      {problem && (
        <p className="note problem" role="alert">
          {problem}
        </p>
      )}
      <div className="choices">
        <button className="button" disabled={!text.trim()}>
          Save
        </button>
        <button type="button" className="button" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  )
}

function PlanRow({ item, date, isToday }: { item: PlanItem; date: string; isToday: boolean }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const done = item.doneOn === date
  if (editing) {
    return (
      <li>
        <PlanForm item={item} date={date} onDone={() => setEditing(false)} />
      </li>
    )
  }
  return (
    <li data-done={done || undefined}>
      <div className="plan-row">
        <button
          className="plan-check"
          role="checkbox"
          aria-checked={done}
          aria-label={item.text}
          disabled={!isToday}
          title={isToday ? undefined : 'You can check this off on its day.'}
          onClick={() => window.jarvis.checkPlanItem(item.id, !done)}
        >
          {done && <Check size={13} strokeWidth={3} aria-hidden="true" />}
        </button>
        <button className="plan-text" aria-expanded={open} aria-label={`Details: ${item.text}`} onClick={() => setOpen(!open)}>
          <span>{item.text}</span>
          {item.time && <time>{sayTime(item.time)}</time>}
          {item.notes && !open && <ChevronDown size={13} aria-hidden="true" />}
        </button>
      </div>
      {open && (
        <div className="plan-details">
          {item.notes && <p>{item.notes}</p>}
          {item.days.length > 0 && <p className="note">Repeats {sayDays(item.days)}</p>}
          <div className="choices">
            <button className="button" onClick={() => setEditing(true)}>
              Edit
            </button>
            <button className="button danger" onClick={() => window.jarvis.removePlanItem(item.id)}>
              {item.days.length > 0 ? 'Remove from every week' : 'Remove'}
            </button>
          </div>
        </div>
      )}
    </li>
  )
}

/** What the person wants to do today, always in view. */
export function Planner(): React.JSX.Element | null {
  const items = useStore((s) => s.snapshot?.planner)
  const [away, setAway] = useState(0)
  const [adding, setAdding] = useState(false)
  const [, tick] = useState(0)
  useEffect(() => {
    // Notices when a new day begins.
    const timer = setInterval(() => tick((count) => count + 1), 30_000)
    return () => clearInterval(timer)
  }, [])
  if (!items) return null
  const day = new Date()
  day.setDate(day.getDate() + away)
  const date = dateKey(day)
  const plan = planFor(items, day)
  const done = plan.filter((item) => item.doneOn === date).length
  const title = away === 0 ? 'Today' : away === 1 ? 'Tomorrow' : day.toLocaleDateString('en-US', { weekday: 'long' })
  return (
    <section className="planner" aria-labelledby="planner-title">
      <div className="plan-heading">
        <h2 id="planner-title">{title}</h2>
        <button aria-label="Previous day" disabled={away === 0} onClick={() => setAway(away - 1)}>
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        <button aria-label="Next day" disabled={away === 6} onClick={() => setAway(away + 1)}>
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      </div>
      {plan.length === 0 && !adding && (
        <p className="note">Nothing planned. Say “Add gym at five to my planner”, or “Make me a simple gym routine”.</p>
      )}
      {plan.length > 0 && away === 0 && (
        <p className="note">
          {done} of {plan.length} done
        </p>
      )}
      <ul key={date}>
        {plan.map((item) => (
          <PlanRow key={item.id} item={item} date={date} isToday={away === 0} />
        ))}
      </ul>
      {adding ? (
        <PlanForm date={date} onDone={() => setAdding(false)} />
      ) : (
        <button className="plan-add" onClick={() => setAdding(true)}>
          <Plus size={15} aria-hidden="true" /> Plan something
        </button>
      )}
    </section>
  )
}
