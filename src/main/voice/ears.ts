/** The listening program: wake word, speech detection and speech to text. All of it stays on this computer. */
import { writeFileSync } from 'node:fs'
import { constants, setPriority, tmpdir } from 'node:os'
import { join } from 'node:path'
import { KeywordSpotter, OfflineRecognizer, Vad } from 'sherpa-onnx-node'
import type { EarsMode, FromEars, ToEars } from './protocol'
import { patienceFor } from './text'
import { SpeechTracker } from './tracker'

const RATE = 16000
/** Enough speech over JARVIS to be worth checking for words. */
const INTERRUPTION = 0.7 * RATE
/** A pause long enough to be worth checking whether the sentence is complete. */
const PAUSE = 0.3 * RATE

class Ears {
  private mode: EarsMode = 'off'
  private readonly tracker = new SpeechTracker()
  private readonly spotter: KeywordSpotter
  private stream
  private readonly vad: Vad
  private readonly recognizer: OfflineRecognizer
  private checkedAt = 0
  private overlapped = false
  /** What was written down at the latest pause, and how much had been said by then. */
  private early: { text: string; spoken: number } | null = null
  private slowest = 0

  constructor(
    folder: string,
    private readonly tell: (event: FromEars) => void
  ) {
    const wake = join(folder, 'sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01')
    const part = (name: string): string => join(wake, `${name}-epoch-12-avg-2-chunk-16-left-64.onnx`)
    const keywords = join(tmpdir(), `jarvis-wake-${process.pid}.txt`)
    writeFileSync(keywords, '▁HE Y ▁JA R VI S @hey_jarvis\n')
    this.spotter = new KeywordSpotter({
      featConfig: { sampleRate: RATE, featureDim: 80 },
      modelConfig: {
        transducer: { encoder: part('encoder'), decoder: part('decoder'), joiner: part('joiner') },
        tokens: join(wake, 'tokens.txt'),
        numThreads: 1,
        provider: 'cpu'
      },
      keywordsFile: keywords,
      // Chosen by testing 20 spoken wake phrases against 21 similar-sounding ones.
      keywordsScore: 3,
      keywordsThreshold: 0.1,
      maxActivePaths: 4
    })
    this.stream = this.spotter.createStream()
    this.vad = new Vad(
      {
        sileroVad: {
          model: join(folder, 'silero_vad.onnx'),
          threshold: 0.5,
          minSpeechDuration: 0.1,
          minSilenceDuration: 0.1,
          windowSize: 512
        },
        sampleRate: RATE,
        numThreads: 1,
        provider: 'cpu'
      },
      60
    )
    const speech = join(folder, 'sherpa-onnx-moonshine-base-en-int8')
    this.recognizer = new OfflineRecognizer({
      featConfig: { sampleRate: RATE, featureDim: 80 },
      modelConfig: {
        moonshine: {
          preprocessor: join(speech, 'preprocess.onnx'),
          encoder: join(speech, 'encode.int8.onnx'),
          uncachedDecoder: join(speech, 'uncached_decode.int8.onnx'),
          cachedDecoder: join(speech, 'cached_decode.int8.onnx')
        },
        tokens: join(speech, 'tokens.txt'),
        numThreads: 4,
        provider: 'cpu'
      }
    })
  }

  setMode(mode: EarsMode, keep: boolean): void {
    // A question asked without the wake phrase could come from anyone, at any loudness.
    if (mode === 'listen' && (this.mode === 'wake' || this.mode === 'off')) this.tracker.unlearn()
    const began = this.mode
    this.mode = mode
    if (keep && this.tracker.active) {
      this.overlapped = began === 'guard'
      return
    }
    this.overlapped = false
    this.tracker.reset()
    this.vad.reset()
    this.stream = this.spotter.createStream()
    this.checkedAt = 0
    this.early = null
  }

  hear(samples: Float32Array): void {
    if (this.mode === 'off') return
    if (this.mode !== 'listen' && this.heardWakeWord(samples)) {
      // Keep the wake phrase in the recording: "Hey Jarvis, what time is it" is one sentence.
      if (!this.tracker.active) this.tracker.begin()
      if (this.mode === 'wake') this.tracker.review((frame) => this.isSpeech(frame))
      this.tracker.learn()
      this.mode = 'listen'
      this.overlapped = false
      this.checkedAt = 0
      this.early = null
      this.tell({ type: 'wake' })
      return
    }

    const change = this.tracker.push(samples, this.mode !== 'wake' && this.isSpeech(samples))
    if (this.mode === 'wake') return
    if (change === 'started' && this.mode === 'listen') this.tell({ type: 'speech-started' })
    // Write the sentence down at the first pause, so that the answer does not have to wait for it.
    if (change !== 'ended' && this.tracker.active && this.tracker.silence >= PAUSE && this.early?.spoken !== this.tracker.spoken) {
      this.early = { text: this.transcribe(), spoken: this.tracker.spoken }
      this.tracker.patience = patienceFor(this.early.text) * RATE
      return
    }
    if (change === 'ended') {
      const text = this.early?.spoken === this.tracker.spoken ? this.early.text : this.transcribe()
      const guarding = this.mode === 'guard'
      if (!guarding && text) this.tracker.learn()
      this.tracker.reset()
      this.checkedAt = 0
      this.early = null
      this.tell(guarding ? { type: 'interruption', text, finished: true } : { type: 'utterance', text, overlapped: this.overlapped })
      this.overlapped = false
      return
    }

    // Write down speech as it happens, less often on a slower computer so that it can keep up.
    const wait = Math.max(INTERRUPTION, this.slowest * 3 * (RATE / 1000))
    if (this.tracker.active && this.tracker.spoken - this.checkedAt >= wait) {
      this.checkedAt = this.tracker.spoken
      const text = this.transcribe()
      this.tell(this.mode === 'guard' ? { type: 'interruption', text, finished: false } : { type: 'partial', text })
    }
  }

  private heardWakeWord(samples: Float32Array): boolean {
    this.stream.acceptWaveform({ samples, sampleRate: RATE })
    let heard = false
    while (this.spotter.isReady(this.stream)) {
      this.spotter.decode(this.stream)
      if (this.spotter.getResult(this.stream).keyword) {
        this.spotter.reset(this.stream)
        heard = true
      }
    }
    return heard
  }

  private isSpeech(samples: Float32Array): boolean {
    this.vad.acceptWaveform(samples)
    // The detector also stores finished pieces. They are not needed, so drop them.
    while (!this.vad.isEmpty()) this.vad.pop()
    return this.vad.isDetected()
  }

  private transcribe(): string {
    const samples = this.tracker.sound()
    if (samples.length === 0) return ''
    const began = performance.now()
    const stream = this.recognizer.createStream()
    stream.acceptWaveform({ samples, sampleRate: RATE })
    this.recognizer.decode(stream)
    const text = this.recognizer.getResult(stream).text.trim()
    this.slowest = performance.now() - began
    return text
  }
}

// Windows slows down programs it thinks are in the background, which would make JARVIS slow to answer.
try {
  setPriority(constants.priority.PRIORITY_ABOVE_NORMAL)
} catch {
  // Not allowed on this computer, so run at normal speed.
}

const tell = (event: FromEars): void => process.parentPort.postMessage(event)
let ears: Ears | null = null

process.parentPort.on('message', ({ data }: { data: ToEars }) => {
  if (data.type === 'start') {
    ears = new Ears(data.folder, tell)
    tell({ type: 'ready' })
  } else if (data.type === 'mode') {
    ears?.setMode(data.mode, data.keep)
  } else {
    ears?.hear(data.samples)
  }
})
