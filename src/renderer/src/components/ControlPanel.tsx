import { Check, CircleSlash, Trash2, TriangleAlert, Undo2, X } from 'lucide-react'
import { useId, useState } from 'react'
import { levelsFor, POWERS, type LoggedAction, type Plan, type PlanAnswer } from '@shared/actions'
import { levelOf, POWER_SETTINGS } from '@shared/settings'
import { useStore } from '../lib/store'
import { ConfirmButton } from './ConfirmButton'

/** JARVIS asking before it does something on the computer. */
export function PlanCard({ plan }: { plan: Plan }): React.JSX.Element {
  const answer = (value: PlanAnswer): void => void window.jarvis.decidePlan(plan.id, value)
  return (
    <div className="ask-card" role="group" aria-label={plan.title}>
      <h3>{plan.title}</h3>
      {plan.choose ? (
        <ol className="options">
          {plan.steps.map((step, i) => (
            <li key={i}>
              <button onClick={() => answer(i)}>
                <strong>{step.text}</strong>
                <span>{step.detail}</span>
              </button>
            </li>
          ))}
        </ol>
      ) : (
        <ol className="steps" data-single={plan.steps.length === 1 || undefined}>
          {plan.steps.map((step, i) => (
            <li key={i}>
              {plan.steps.length > 1 && <p>{step.text}</p>}
              {step.detail && <p className="detail">{step.detail}</p>}
            </li>
          ))}
        </ol>
      )}
      <div className="choices">
        {!plan.choose && (
          <button className="button solid" onClick={() => answer('yes')}>
            {plan.steps.length > 1 ? 'Do them' : 'Yes, do it'}
          </button>
        )}
        {plan.remember && (
          <button className="button" onClick={() => answer('always')}>
            Always open {plan.remember}
          </button>
        )}
        <button className="button" onClick={() => answer('no')}>
          {plan.choose ? 'None of these' : 'No'}
        </button>
      </div>
      <p className="note">
        {plan.clickOnly
          ? 'This one needs a click, so that a misheard word can never approve it.'
          : plan.choose
            ? 'You can also say first, second, and so on.'
            : 'You can also say yes or no.'}
      </p>
    </div>
  )
}

const OUTCOMES: Record<LoggedAction['outcome'], { name: string; Icon: typeof Check }> = {
  done: { name: 'Done', Icon: Check },
  failed: { name: 'Did not work', Icon: TriangleAlert },
  declined: { name: 'You said no', Icon: CircleSlash },
  undone: { name: 'Put back', Icon: Undo2 }
}

function ActionRow({ action }: { action: LoggedAction }): React.JSX.Element {
  const [result, setResult] = useState('')
  const { name, Icon } = OUTCOMES[action.outcome]
  return (
    <li data-outcome={action.outcome}>
      <Icon size={15} aria-hidden="true" />
      <div>
        <p>{action.text}</p>
        {action.detail && <p className="detail">{action.detail}</p>}
        <p className="note" role={result ? 'status' : undefined}>
          {result || name},{' '}
          {new Date(action.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
        </p>
      </div>
      {action.canUndo && (
        <button className="button" aria-label={`Undo: ${action.text}`} onClick={async () => setResult((await window.jarvis.undoAction(action.id)).replace(/\.$/, ''))}>
          <Undo2 size={14} aria-hidden="true" /> Undo
        </button>
      )}
    </li>
  )
}

function CommandForm(): React.JSX.Element {
  const [name, setName] = useState('')
  const [command, setCommand] = useState('')
  const [problem, setProblem] = useState('')

  async function save(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    const result = await window.jarvis.addCommand(name, command)
    setProblem(result.ok ? '' : result.error)
    if (!result.ok) return
    setName('')
    setCommand('')
  }

  return (
    <form className="text-form" onSubmit={save}>
      <input aria-label="Command name" placeholder="Name you will say, such as “check my internet”" maxLength={60} value={name} onChange={(event) => setName(event.target.value)} />
      <input className="code" aria-label="PowerShell command" placeholder="ping 1.1.1.1" maxLength={1000} spellCheck={false} value={command} onChange={(event) => setCommand(event.target.value)} />
      {problem && (
        <p className="note problem" role="alert">
          {problem}
        </p>
      )}
      <div className="choices">
        <button className="button" disabled={!name.trim() || !command.trim()}>
          Save command
        </button>
      </div>
    </form>
  )
}

/** What JARVIS may do on this computer, and everything it has done. */
export function ControlPanel(): React.JSX.Element | null {
  const snapshot = useStore((s) => s.snapshot)
  const id = useId()
  if (!snapshot) return null
  const { settings, control, possible } = snapshot
  return (
    <section className="sheet-body wide" aria-labelledby="control-title">
      <h2 id="control-title">Control</h2>
      <fieldset>
        <legend>What JARVIS may do</legend>
        {POWERS.map((power) => (
          <div className="row" key={power.id}>
            <div>
              <label htmlFor={`${id}-${power.id}`}>{power.name}</label>
              <p className="note">{possible.includes(power.id) ? power.note : 'Only works on Windows.'}</p>
            </div>
            <select
              id={`${id}-${power.id}`}
              className="short"
              disabled={!possible.includes(power.id)}
              value={levelOf(settings, power.id)}
              onChange={(event) => void window.jarvis.updateSettings({ [POWER_SETTINGS[power.id]]: event.target.value })}
            >
              {levelsFor(power.id).map((level) => (
                <option key={level.id} value={level.id}>
                  {level.name}
                </option>
              ))}
            </select>
          </div>
        ))}
        <p className="note after">
          JARVIS never types or clicks in password boxes, password managers, or programs that control Windows. File names and window names are not
          sent to the AI. What you say is, and a picture of your screen when you say yes to it.
        </p>
      </fieldset>

      {control.approvedApps.length > 0 && (
        <fieldset>
          <legend>Apps that open without asking</legend>
          <ul className="chips">
            {control.approvedApps.map((app) => (
              <li key={app.id}>
                {app.name}
                <button aria-label={`Ask before opening ${app.name}`} title="Ask again" onClick={() => window.jarvis.forgetApp(app.id)}>
                  <X size={14} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </fieldset>
      )}

      <fieldset>
        <legend>Recent actions</legend>
        {control.log.length === 0 ? (
          <p className="empty">Nothing yet. Try “Open Calculator” or “Find my newest download”.</p>
        ) : (
          <>
            <ul className="actions">
              {control.log.map((action) => (
                <ActionRow key={action.id} action={action} />
              ))}
            </ul>
            <ConfirmButton
              label="Clear this list"
              confirm="Clear it for good"
              icon={<Trash2 size={15} aria-hidden="true" />}
              onConfirm={() => window.jarvis.clearActions()}
            />
          </>
        )}
      </fieldset>

      <fieldset>
        <legend>Saved commands</legend>
        <p className="note before">
          For PowerShell commands you already know and trust. JARVIS can only run what you save here, and asks for a click every time.
        </p>
        <ul className="actions">
          {control.commands.map((command) => (
            <li key={command.id}>
              <div>
                <p>{command.name}</p>
                <p className="detail code">{command.command}</p>
              </div>
              <button className="button danger" aria-label={`Delete command: ${command.name}`} onClick={() => window.jarvis.deleteCommand(command.id)}>
                Delete
              </button>
            </li>
          ))}
        </ul>
        <CommandForm />
      </fieldset>
    </section>
  )
}
