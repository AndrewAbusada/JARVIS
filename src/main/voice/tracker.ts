const RATE = 16000
/** Kept from before speech is noticed, so first syllables and the wake phrase are not lost. */
const LEAD_IN = 1.5 * RATE
const LONGEST = 30 * RATE
/** Left around the words that are written down. Long silences there make the recognizer return nothing. */
const EDGE = 0.25 * RATE
/** Sound this much quieter than the person talking is the room, not them. */
const ROOM_DB = 17
/** How long a stretch its loudness is averaged over, in frames. */
const SMOOTH = 5

interface Frame {
  samples: Float32Array
  isSpeech: boolean
  /** Loudness in decibels, averaged with the frames just before. */
  level: number
}

const energy = (samples: Float32Array): number => samples.reduce((sum, x) => sum + x * x, 0) / samples.length
const decibels = (value: number): number => 10 * Math.log10(value + 1e-10)
const loudest = (frames: Frame[]): number => frames.reduce((top, f) => (f.isSpeech ? Math.max(top, f.level) : top), -Infinity)

/** Collects one spoken sentence at a time out of a steady stream of sound. */
export class SpeechTracker {
  private recent: Frame[] = []
  private recentLength = 0
  private taken: Frame[] = []
  private length = 0
  private energies: number[] = []
  /** How loud the person in this sentence is. */
  private peak = -Infinity
  /** How loud the person usually is, learned from what they said before. */
  private usual = -Infinity
  active = false
  /** Samples of actual speech in the current sentence. */
  spoken = 0
  /** Samples since the last speech. */
  silence = 0
  /** How much silence ends the sentence. */
  patience = 0.8 * RATE

  push(samples: Float32Array, isSpeech: boolean): 'started' | 'ended' | null {
    this.energies = [...this.energies.slice(1 - SMOOTH), energy(samples)]
    const level = decibels(this.energies.reduce((a, b) => a + b, 0) / this.energies.length)
    const frame = { samples, isSpeech, level }
    if (!this.active) {
      this.recent.push(frame)
      this.recentLength += samples.length
      while (this.recentLength - this.recent[0]!.samples.length >= LEAD_IN) {
        this.recentLength -= this.recent.shift()!.samples.length
      }
      if (!isSpeech || level < this.usual - ROOM_DB) return null
      this.begin()
      this.spoken = samples.length
      return 'started'
    }
    this.taken.push(frame)
    this.length += samples.length
    if (isSpeech) this.peak = Math.max(this.peak, level)
    if (this.isPerson(frame)) {
      this.spoken += samples.length
      this.silence = 0
    } else {
      this.silence += samples.length
    }
    return this.silence >= this.patience || this.length >= LONGEST ? 'ended' : null
  }

  /** Start a sentence now, including what was just heard. */
  begin(): void {
    this.active = true
    this.taken = this.recent
    this.length = this.recentLength
    this.recent = []
    this.recentLength = 0
    this.silence = 0
    this.spoken = 0
    this.peak = loudest(this.taken)
  }

  /** Check the sound before the sentence for speech, when nobody was checking at the time. */
  review(isSpeech: (samples: Float32Array) => boolean): void {
    for (const frame of this.taken) frame.isSpeech = isSpeech(frame.samples)
    this.peak = loudest(this.taken)
  }

  /** The sentence, without the silence or quieter background talk around it. */
  sound(): Float32Array {
    const first = this.taken.findIndex((frame) => this.isPerson(frame))
    const last = this.taken.findLastIndex((frame) => this.isPerson(frame))
    if (first === -1) return new Float32Array(0)
    const all = new Float32Array(this.length)
    let at = 0
    let from = 0
    let to = 0
    this.taken.forEach(({ samples }, i) => {
      if (i === first) from = at
      all.set(samples, at)
      at += samples.length
      if (i === last) to = at
    })
    return all.slice(Math.max(0, from - EDGE), to + EDGE)
  }

  /** Remember how loud this person is, so that quieter voices in the room are left out. */
  learn(): void {
    if (this.peak > -Infinity) this.usual = this.peak
  }

  /** Someone new may be talking. */
  unlearn(): void {
    this.usual = -Infinity
  }

  /** Forget the current sentence. The lead-in goes too, so old speech is never heard twice. */
  reset(): void {
    this.active = false
    this.taken = []
    this.length = 0
    this.silence = 0
    this.spoken = 0
    this.peak = -Infinity
    this.patience = 0.8 * RATE
    this.recent = []
    this.recentLength = 0
    this.energies = []
  }

  private isPerson(frame: Frame): boolean {
    return frame.isSpeech && frame.level >= Math.max(this.peak, this.usual) - ROOM_DB
  }
}
