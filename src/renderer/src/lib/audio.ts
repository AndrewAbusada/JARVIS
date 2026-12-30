export const BANDS = 48

let context: AudioContext | null = null
let analyser: AnalyserNode | null = null
let bins: Uint8Array<ArrayBuffer> | null = null
let stopCurrent: (() => void) | null = null

/** Loudness by pitch from whatever is playing or being heard, each 0 to 1. Null when silent. */
export function readBands(out: Float32Array): boolean {
  if (!analyser || !bins) return false
  analyser.getByteFrequencyData(bins)
  // Speech sits in the lower part of the range, so ignore the top.
  const usable = Math.floor(bins.length * 0.55)
  for (let i = 0; i < out.length; i++) {
    const from = Math.floor((i / out.length) ** 1.6 * usable)
    const to = Math.max(from + 1, Math.floor(((i + 1) / out.length) ** 1.6 * usable))
    let peak = 0
    for (let j = from; j < to; j++) peak = Math.max(peak, bins[j] ?? 0)
    out[i] = peak / 255
  }
  return true
}

async function begin(deviceId = ''): Promise<{ ctx: AudioContext; node: AnalyserNode }> {
  stopAudio()
  const ctx = new AudioContext()
  context = ctx
  if (deviceId) await (ctx as AudioContext & { setSinkId(id: string): Promise<void> }).setSinkId(deviceId)
  const node = ctx.createAnalyser()
  node.fftSize = 512
  node.smoothingTimeConstant = 0.75
  analyser = node
  bins = new Uint8Array(node.frequencyBinCount)
  return { ctx, node }
}

/** Stop any sound or microphone use at once. */
export function stopAudio(): void {
  stopCurrent?.()
  stopCurrent = null
  void context?.close()
  context = null
  analyser = null
  bins = null
}

/** Listen to the microphone to show its level. Nothing is recorded, saved or sent. */
export async function startMicrophone(deviceId: string): Promise<void> {
  stopAudio()
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
      echoCancellation: true,
      noiseSuppression: true
    }
  })
  const release = (): void => stream.getTracks().forEach((track) => track.stop())
  try {
    const { ctx, node } = await begin()
    stopCurrent = release
    ctx.createMediaStreamSource(stream).connect(node)
  } catch (error) {
    release()
    throw error
  }
}

/** Play a short three-note chime on the chosen speaker. Resolves when it ends. */
export async function playTestSound(deviceId: string, volume: number): Promise<void> {
  const { ctx, node } = await begin(deviceId)
  const master = ctx.createGain()
  master.gain.value = volume
  // Measured before the volume control, so the picture moves even when the sound is quiet.
  node.connect(master).connect(ctx.destination)
  const start = ctx.currentTime + 0.05
  await new Promise<void>((resolve) => {
    stopCurrent = resolve
    ;[392, 523.25, 783.99].forEach((pitch, i) => {
      const at = start + i * 0.22
      const envelope = ctx.createGain()
      envelope.gain.setValueAtTime(0, at)
      envelope.gain.linearRampToValueAtTime(0.35, at + 0.02)
      envelope.gain.exponentialRampToValueAtTime(0.001, at + 0.9)
      envelope.connect(node)
      const tone = ctx.createOscillator()
      tone.type = 'triangle'
      tone.frequency.value = pitch
      tone.connect(envelope)
      tone.start(at)
      tone.stop(at + 0.95)
      if (i === 2) tone.onended = () => resolve()
    })
  })
  if (context === ctx) stopAudio()
}

export function describeAudioError(error: unknown): string {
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
