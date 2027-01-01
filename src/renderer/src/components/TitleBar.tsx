import { AudioLines, Brain, History, MousePointerClick, SlidersHorizontal } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { View } from '@shared/api'
import { useStore } from '../lib/store'

const TABS: { view: View; label: string; Icon: typeof History }[] = [
  { view: 'live', label: 'Live', Icon: AudioLines },
  { view: 'history', label: 'History', Icon: History },
  { view: 'memory', label: 'Memory', Icon: Brain },
  { view: 'control', label: 'Control', Icon: MousePointerClick },
  { view: 'settings', label: 'Settings', Icon: SlidersHorizontal }
]

function Clock(): React.JSX.Element {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(timer)
  }, [])
  return (
    <time className="clock" dateTime={now.toISOString()}>
      <span>{now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</span>
      <strong>{now.toLocaleTimeString()}</strong>
    </time>
  )
}

export function TitleBar(): React.JSX.Element {
  const view = useStore((s) => s.view)
  const setView = useStore((s) => s.setView)
  return (
    <header className="titlebar">
      <h1>JARVIS</h1>
      <nav aria-label="Main">
        {TABS.map(({ view: target, label, Icon }) => (
          <button key={target} aria-current={view === target ? 'page' : undefined} onClick={() => setView(target)}>
            <Icon size={15} aria-hidden="true" />
            {label}
          </button>
        ))}
      </nav>
      <Clock />
    </header>
  )
}
