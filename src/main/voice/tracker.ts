const RATE = 16000
/** Kept from before speech is noticed, so first syllables and the wake phrase are not lost. */
const LEAD_IN = 1.5 * RATE
const END_SILENCE = 0.8 * RATE
const LONGEST = 40 * RATE

/** Collects one spoken sentence at a time out of a steady stream of sound. */
export class SpeechTracker {
  private recent: Float32Array[] = []
  private recentLength = 0
  private taken: Float32Array[] = []
  private length = 0
  private silence = 0
  active = false
  /** Samples of actual speech in the current sentence. */
  spoken = 0

  push(frame: Float32Array, isSpeech: boolean): 'started' | 'ended' | null {
    if (!this.active) {
      this.recent.push(frame)
      this.recentLength += frame.length
      while (this.recentLength - this.recent[0]!.length >= LEAD_IN) this.recentLength -= this.recent.shift()!.length
      if (!isSpeech) return null
      this.begin()
      this.spoken = frame.length
      return 'started'
    }
    this.taken.push(frame)
    this.length += frame.length
    if (isSpeech) {
      this.spoken += frame.length
      this.silence = 0
    } else {
      this.silence += frame.length
    }
    return this.silence >= END_SILENCE || this.length >= LONGEST ? 'ended' : null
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
  }

  sound(): Float32Array {
    const all = new Float32Array(this.length)
    let at = 0
    for (const frame of this.taken) {
      all.set(frame, at)
      at += frame.length
    }
    return all
  }

  /** Forget the current sentence. The lead-in goes too, so old speech is never heard twice. */
  reset(): void {
    this.active = false
    this.taken = []
    this.length = 0
    this.silence = 0
    this.spoken = 0
    this.recent = []
    this.recentLength = 0
  }
}
