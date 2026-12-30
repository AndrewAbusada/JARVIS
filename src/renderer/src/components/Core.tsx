import { useEffect, useRef } from 'react'
import type { AssistantState } from '@shared/assistant'
import { CoreEngine } from '../lib/core-engine'

interface Props {
  state: AssistantState
  isPreview: boolean
  calm: boolean
  activations: number
}

export function Core({ state, isPreview, calm, activations }: Props): React.JSX.Element {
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
    return () => {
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

  return <canvas ref={canvas} className="core" aria-hidden="true" />
}
