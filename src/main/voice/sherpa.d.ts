/** The parts of sherpa-onnx-node that JARVIS uses. The library ships no TypeScript types. */
declare module 'sherpa-onnx-node' {
  interface Audio {
    samples: Float32Array
    sampleRate: number
  }
  interface Stream {
    acceptWaveform(audio: Audio): void
  }
  export class KeywordSpotter {
    constructor(config: object)
    createStream(): Stream
    isReady(stream: Stream): boolean
    decode(stream: Stream): void
    reset(stream: Stream): void
    getResult(stream: Stream): { keyword: string }
  }
  export class Vad {
    constructor(config: object, bufferSeconds: number)
    acceptWaveform(samples: Float32Array): void
    isDetected(): boolean
    isEmpty(): boolean
    pop(): void
    reset(): void
  }
  export class OfflineRecognizer {
    constructor(config: object)
    createStream(): Stream
    decode(stream: Stream): void
    getResult(stream: Stream): { text: string }
  }
  export class OfflineTts {
    constructor(config: object)
    generate(request: { text: string; sid: number; speed: number; enableExternalBuffer: boolean }): Audio
  }
}
