/**
 * How the listening program should treat sound.
 * - wake: only watch for "Hey Jarvis".
 * - listen: write down everything said.
 * - guard: JARVIS is thinking or speaking, so watch for an interruption.
 */
export type EarsMode = 'off' | 'wake' | 'listen' | 'guard'

export type ToEars =
  | { type: 'start'; folder: string }
  /** `keep` holds on to a sentence that is already under way. */
  | { type: 'mode'; mode: EarsMode; keep: boolean }
  | { type: 'audio'; samples: Float32Array }

export type FromEars =
  | { type: 'ready' }
  | { type: 'wake' }
  | { type: 'speech-started' }
  /** What has been said so far. */
  | { type: 'partial'; text: string }
  /** `overlapped` when it began while JARVIS was still talking, so it may be JARVIS's own voice. */
  | { type: 'utterance'; text: string; overlapped: boolean }
  /** Someone may be talking over JARVIS. */
  | { type: 'interruption'; text: string; finished: boolean }

export type ToMouth =
  | { type: 'start'; folder: string }
  | { type: 'say'; turn: number; index: number; text: string; speaker: number; speed: number }
  | { type: 'cancel' }

export type FromMouth =
  | { type: 'ready' }
  | { type: 'audio'; turn: number; index: number; samples: Float32Array; sampleRate: number }
