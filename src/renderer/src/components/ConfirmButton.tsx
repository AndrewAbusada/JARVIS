import { useState, type ReactNode } from 'react'

interface Props {
  label: string
  confirm: string
  icon?: ReactNode
  onConfirm: () => Promise<void>
}

/** A button for things that can't be undone. The first press only asks. */
export function ConfirmButton({ label, confirm, icon, onConfirm }: Props): React.JSX.Element {
  const [asking, setAsking] = useState(false)
  if (!asking) {
    return (
      <button className="button danger" onClick={() => setAsking(true)}>
        {icon}
        {label}
      </button>
    )
  }
  return (
    <div className="confirm" role="group" aria-label={label}>
      <button
        className="button danger solid"
        onClick={async () => {
          await onConfirm()
          setAsking(false)
        }}
      >
        {confirm}
      </button>
      <button className="button" autoFocus onClick={() => setAsking(false)}>
        Cancel
      </button>
    </div>
  )
}
