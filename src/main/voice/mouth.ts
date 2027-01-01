/** The speaking program: turns text into a voice on this computer. */
import { constants, setPriority } from 'node:os'
import { join } from 'node:path'
import { OfflineTts } from 'sherpa-onnx-node'
import type { FromMouth, ToMouth } from './protocol'

let voice: OfflineTts | null = null
let waiting: Extract<ToMouth, { type: 'say' }>[] = []
let busy = false

// Windows slows down programs it thinks are in the background, which would make JARVIS slow to answer.
try {
  setPriority(constants.priority.PRIORITY_ABOVE_NORMAL)
} catch {
  // Not allowed on this computer, so run at normal speed.
}

const tell = (event: FromMouth): void => process.parentPort.postMessage(event)

function next(): void {
  const job = waiting.shift()
  if (!job || !voice) {
    busy = false
    return
  }
  busy = true
  const { samples, sampleRate } = voice.generate({
    text: job.text,
    sid: job.speaker,
    speed: job.speed,
    // Electron does not allow memory that it did not create itself.
    enableExternalBuffer: false
  })
  tell({ type: 'audio', turn: job.turn, index: job.index, samples, sampleRate })
  // Look at new messages between sentences, so that a cancel takes effect.
  setTimeout(next, 0)
}

process.parentPort.on('message', ({ data }: { data: ToMouth }) => {
  if (data.type === 'start') {
    const folder = join(data.folder, 'kokoro-multi-lang-v1_0')
    voice = new OfflineTts({
      model: {
        kokoro: {
          model: join(folder, 'model.onnx'),
          voices: join(folder, 'voices.bin'),
          tokens: join(folder, 'tokens.txt'),
          dataDir: join(folder, 'espeak-ng-data'),
          lexicon: join(folder, 'lexicon-gb-en.txt')
        },
        numThreads: 4,
        provider: 'cpu'
      },
      maxNumSentences: 1
    })
    tell({ type: 'ready' })
  } else if (data.type === 'say') {
    waiting.push(data)
    if (!busy) next()
  } else {
    waiting = []
  }
})
