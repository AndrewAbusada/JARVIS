/** Hands microphone sound over in pieces of 32 milliseconds. */
class MicTap extends AudioWorkletProcessor {
  constructor() {
    super()
    this.piece = new Float32Array(512)
    this.filled = 0
  }

  process([input]) {
    const samples = input[0]
    if (!samples) return true
    let from = 0
    while (from < samples.length) {
      const count = Math.min(samples.length - from, this.piece.length - this.filled)
      this.piece.set(samples.subarray(from, from + count), this.filled)
      this.filled += count
      from += count
      if (this.filled === this.piece.length) {
        this.port.postMessage(this.piece)
        this.filled = 0
      }
    }
    return true
  }
}

registerProcessor('mic-tap', MicTap)
