import { join } from 'node:path'
import { utilityProcess, type UtilityProcess } from 'electron'
import type { VoiceStatus } from '@shared/api'
import { VOICES, type Settings } from '@shared/settings'
import { installVoiceFiles, voiceFilesReady } from './files'
import type { EarsMode, FromEars, FromMouth, ToEars, ToMouth } from './protocol'

interface Listeners {
  onStatus(): void
  onEars(event: FromEars): void
  onSpeech(event: Extract<FromMouth, { type: 'audio' }>): void
  onFailure(message: string): void
}

/** Keeps the listening and speaking programs running, and fetches the files they need. */
export class VoiceService {
  private ears: UtilityProcess | null = null
  private mouth: UtilityProcess | null = null
  private readyCount = 0
  private restarts: number[] = []
  private mode: EarsMode = 'off'
  private closing = false
  status: VoiceStatus

  constructor(
    private readonly folder: string,
    private readonly fetcher: typeof fetch,
    private readonly listeners: Listeners
  ) {
    const ready = voiceFilesReady(folder)
    this.status = { files: ready ? 'ready' : 'missing', progress: 0, problem: '', engine: 'off' }
  }

  /** Start the voice programs, if their files are here. */
  start(): void {
    if (this.status.files !== 'ready' || this.status.engine !== 'off') return
    this.readyCount = 0
    this.update({ engine: 'starting' })
    this.ears = this.launch<FromEars>('ears', (event) => {
      if (event.type === 'ready') this.oneReady()
      else this.listeners.onEars(event)
    })
    this.mouth = this.launch<FromMouth>('mouth', (event) => {
      if (event.type === 'ready') this.oneReady()
      else this.listeners.onSpeech(event)
    })
  }

  async download(): Promise<void> {
    if (this.status.files !== 'missing') return
    this.update({ files: 'downloading', progress: 0, problem: '' })
    let shown = 0
    try {
      await installVoiceFiles(
        this.folder,
        (progress) => {
          if (progress - shown < 0.005 && progress < 1) return
          shown = progress
          this.update({ progress })
        },
        this.fetcher
      )
      this.update({ files: 'ready' })
      this.start()
    } catch (error) {
      console.error('Voice download failed', error)
      const full = (error as NodeJS.ErrnoException).code === 'ENOSPC'
      this.update({
        files: 'missing',
        problem: full
          ? 'There is not enough free space on this computer.'
          : `The download did not finish. ${error instanceof Error ? error.message : ''}`.trim()
      })
    }
  }

  setMode(mode: EarsMode, keep: boolean): void {
    this.mode = mode
    this.toEars({ type: 'mode', mode, keep })
  }

  hear(samples: Float32Array): void {
    if (this.mode !== 'off') this.toEars({ type: 'audio', samples })
  }

  say(turn: number, index: number, text: string, settings: Settings): void {
    const speaker = VOICES.find((voice) => voice.id === settings.voice)?.speaker ?? VOICES[0].speaker
    this.toMouth({ type: 'say', turn, index, text, speaker, speed: settings.speechRate })
  }

  cancelSpeech(): void {
    this.toMouth({ type: 'cancel' })
  }

  close(): void {
    this.closing = true
    this.ears?.kill()
    this.mouth?.kill()
  }

  private toEars(message: ToEars): void {
    this.ears?.postMessage(message)
  }

  private toMouth(message: ToMouth): void {
    this.mouth?.postMessage(message)
  }

  private launch<Event>(name: 'ears' | 'mouth', onMessage: (event: Event) => void): UtilityProcess {
    const child = utilityProcess.fork(join(import.meta.dirname, `${name}.js`), [], { serviceName: `JARVIS ${name}` })
    child.on('message', onMessage)
    child.on('exit', (code) => {
      if (this.closing || (child !== this.ears && child !== this.mouth)) return
      console.error(`The ${name} program stopped with code ${code}`)
      this.recover()
    })
    child.postMessage({ type: 'start', folder: this.folder })
    return child
  }

  /** Restart after a crash, but give up if it keeps happening. */
  private recover(): void {
    const old = [this.ears, this.mouth]
    this.ears = this.mouth = null
    old.forEach((child) => child?.kill())
    this.mode = 'off'
    this.update({ engine: 'off' })
    const now = Date.now()
    this.restarts = [...this.restarts.filter((time) => now - time < 60_000), now]
    if (this.restarts.length <= 2) this.start()
    else this.listeners.onFailure('The voice engine keeps stopping. Quit JARVIS and open it again.')
  }

  private oneReady(): void {
    if (++this.readyCount === 2) this.update({ engine: 'ready' })
  }

  private update(change: Partial<VoiceStatus>): void {
    this.status = { ...this.status, ...change }
    this.listeners.onStatus()
  }
}
