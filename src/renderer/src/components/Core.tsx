import { useEffect, useRef } from 'react'
import type { AssistantState } from '@shared/assistant'
import { CoreEngine } from '../lib/core-engine'

interface Props {
  state: AssistantState
  isPreview: boolean
  calm: boolean
  activations: number
  /** Goes up when JARVIS has done something, which gets a pulse too. */
  lastDone: number
}

export function Core({ state, isPreview, calm, activations, lastDone }: Props): React.JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null)
  const engine = useRef<CoreEngine | null>(null)

  useEffect(() => {
    const element = canvas.current!
    const created = new CoreEngine(element)
    engine.current = created
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry!.contentRect
      created.resize(width, height, window.devicePixelRatio)
    })
    observer.observe(element)
    created.start()
    const focus = (): void => created.setThrifty(!document.hasFocus())
    focus()
    window.addEventListener('focus', focus)
    window.addEventListener('blur', focus)
    return () => {
      window.removeEventListener('focus', focus)
      window.removeEventListener('blur', focus)
      observer.disconnect()
      created.stop()
    }
  }, [])

  useEffect(() => {
    engine.current?.setState(state, isPreview && (state === 'listening' || state === 'speaking'))
  }, [state, isPreview])
  useEffect(() => engine.current?.setCalm(calm), [calm])
  useEffect(() => {
    if (activations > 0) engine.current?.activate()
  }, [activations])

  const before = useRef(lastDone)
  useEffect(() => {
    if (lastDone > before.current) engine.current?.activate()
    before.current = lastDone
  }, [lastDone])

  return <canvas ref={canvas} className="core" aria-hidden="true" />
}
