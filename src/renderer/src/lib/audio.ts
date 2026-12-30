import type { SpokenChunk } from '@shared/api'

export const BANDS = 48

/** Something whose loudness can be drawn. */
class Meter {
  readonly node: AnalyserNode
  private readonly bins: Uint8Array<ArrayBuffer>

  constructor(context: AudioContext) {
    this.node = context.createAnalyser()
    this.node.fftSize = 512
    this.node.smoothingTimeConstant = 0.75
    this.bins = new Uint8Array(this.node.frequencyBinCount)
  }

  read(out: Float32Array): void {
    this.node.getByteFrequencyData(this.bins)
    // Both paths are drawn up to about 4.4 kHz, which is where speech sits.
    const usable = Math.min(this.bins.length, Math.floor((4400 / (this.node.context.sampleRate / 2)) * this.bins.length))
    for (let i = 0; i < out.length; i++) {
      const from = Math.floor((i / out.length) ** 1.6 * usable)
      const to = Math.max(from + 1, Math.floor(((i + 1) / out.length) ** 1.6 * usable))
      let peak = 0
      for (let j = from; j < to; j++) peak = Math.max(peak, this.bins[j] ?? 0)
      out[i] = peak / 255
    }
  }
}

/** The microphone. Sound goes only to the listening program on this computer. */
class Microphone {
  private open: { context: AudioContext; stream: MediaStream; meter: Meter; device: string } | null = null
  private wanted: string | null = null
  private work: Promise<void> = Promise.resolve()
  onFailure: (error: unknown) => void = () => {}

  /** Ask for a microphone by id, '' for the Windows default, or null to let go of it. */
  use(device: string | null): void {
    this.wanted = device
    // Let go at once; opening waits its turn so that two requests never overlap.
    if (device === null) this.close()
    this.work = this.work.then(() => this.settle()).catch((error: unknown) => this.onFailure(error))
  }

  read(out: Float32Array): boolean {
    this.open?.meter.read(out)
    return this.open !== null
  }

  private close(): void {
    this.open?.stream.getTracks().forEach((track) => track.stop())
    void this.open?.context.close()
    this.open = null
  }

  private async settle(): Promise<void> {
    const device = this.wanted
    if (device === null || this.open?.device === device) return
    this.close()
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        ...(device ? { deviceId: { exact: device } } : {}),
        // Removes JARVIS's own voice, so that you can talk over it.
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      }
    })
    const context = new AudioContext({ sampleRate: 16000 })
    try {
      await context.audioWorklet.addModule(new URL('mic-worklet.js', document.baseURI).href)
      if (this.wanted !== device) throw new Superseded()
      const meter = new Meter(context)
      const tap = new AudioWorkletNode(context, 'mic-tap', { numberOfOutputs: 0 })
      tap.port.onmessage = ({ data }: MessageEvent<Float32Array>) => window.jarvis.sendMicrophoneAudio(data)
      const source = context.createMediaStreamSource(stream)
      source.connect(meter.node)
      source.connect(tap)
      // Unplugging the microphone ends its track.
      stream.getAudioTracks()[0]!.onended = () => {
        this.close()
        this.onFailure(new DOMException('', 'NotFoundError'))
      }
      this.open = { context, stream, meter, device }
    } catch (error) {
      stream.getTracks().forEach((track) => track.stop())
      void context.close()
      if (!(error instanceof Superseded)) throw error
    }
  }
}

class Superseded extends Error {}

/** The speaker: JARVIS's voice, and small sounds. */
class Speaker {
  private context: AudioContext | null = null
  private volumeNode!: GainNode
  private duckNode!: GainNode
  private meter!: Meter
  private device = ''
  private volume = 1
  private playing = new Set<AudioScheduledSourceNode>()
  private queueEnd = 0
  onFailure: (error: unknown) => void = () => {}

  configure(device: string, volume: number): void {
    this.volume = volume
    if (this.context) this.volumeNode.gain.setTargetAtTime(volume, this.context.currentTime, 0.02)
    if (device !== this.device) {
      this.device = device
      this.silence()
      void this.context?.close()
      this.context = null
    }
  }

  read(out: Float32Array): boolean {
    if (this.playing.size === 0) return false
    this.meter.read(out)
    return true
  }

  /** Play a piece of speech straight after the one before it. */
  async speak({ turn, index, samples, sampleRate }: SpokenChunk): Promise<void> {
    const context = await this.ready()
    const buffer = context.createBuffer(1, samples.length, sampleRate)
    buffer.copyToChannel(samples, 0)
    const source = context.createBufferSource()
    source.buffer = buffer
    source.connect(this.meter.node)
    const at = Math.max(context.currentTime + 0.03, this.queueEnd)
    this.queueEnd = at + buffer.duration
    const startTimer = setTimeout(() => window.jarvis.chunkStarted(turn, index), (at - context.currentTime) * 1000)
    this.playing.add(source)
    source.onended = () => {
      clearTimeout(startTimer)
      // Anything stopped early was already removed, and must not count as spoken.
      if (this.playing.delete(source)) window.jarvis.chunkEnded(turn, index)
    }
    source.start(at)
  }

  silence(): void {
    const sources = [...this.playing]
    this.playing.clear()
    this.queueEnd = 0
    sources.forEach((source) => source.stop())
  }

  duck(quiet: boolean): void {
    if (this.context) this.duckNode.gain.setTargetAtTime(quiet ? 0.25 : 1, this.context.currentTime, 0.05)
  }

  /** Two quick rising notes: "I'm listening". */
  async cue(): Promise<void> {
    await this.notes([659.25, 987.77], 0.07, 0.16, 0.16)
  }

  /** A longer chime for testing the speaker. Resolves when it ends. */
  async chime(): Promise<void> {
    await this.notes([392, 523.25, 783.99], 0.22, 0.9, 0.35)
  }

  private async notes(pitches: number[], gap: number, length: number, loudness: number): Promise<void> {
    const context = await this.ready()
    const start = context.currentTime + 0.03
    await Promise.all(
      pitches.map((pitch, i) => {
        const at = start + i * gap
        const envelope = context.createGain()
        envelope.gain.setValueAtTime(0, at)
        envelope.gain.linearRampToValueAtTime(loudness, at + 0.015)
        envelope.gain.exponentialRampToValueAtTime(0.001, at + length)
        envelope.connect(this.meter.node)
        const tone = context.createOscillator()
        tone.type = 'triangle'
        tone.frequency.value = pitch
        tone.connect(envelope)
        this.playing.add(tone)
        tone.start(at)
        tone.stop(at + length)
        return new Promise<void>((resolve) => {
          tone.onended = () => {
            this.playing.delete(tone)
            resolve()
          }
        })
      })
    )
  }

  private async ready(): Promise<AudioContext> {
    if (!this.context) {
      const context = new AudioContext()
      this.context = context
      this.meter = new Meter(context)
      this.duckNode = context.createGain()
      this.volumeNode = context.createGain()
      this.volumeNode.gain.value = this.volume
      this.meter.node.connect(this.duckNode).connect(this.volumeNode).connect(context.destination)
      if (this.device) {
        await (context as AudioContext & { setSinkId(id: string): Promise<void> }).setSinkId(this.device)
      }
    }
    return this.context
  }
}

export const microphone = new Microphone()
export const speaker = new Speaker()

/** Loudness by pitch, each 0 to 1, from what is being said or heard. False when there is nothing. */
export function readBands(out: Float32Array, state: string): boolean {
  if (state === 'speaking') return speaker.read(out)
  if (state === 'listening') return microphone.read(out)
  return false
}

export function describeMicrophoneError(error: unknown): string {
  const name = error instanceof DOMException ? error.name : ''
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'No microphone found. Plug one in or choose another in Settings.'
  }
  if (name === 'NotAllowedError') {
    return 'Windows is blocking the microphone. Allow it in Windows Settings, under Privacy & security, Microphone.'
  }
  if (name === 'NotReadableError') return 'The microphone is being used by another program.'
  return `The microphone could not start. ${error instanceof Error ? error.message : ''}`.trim()
}
