import { resolve } from 'node:path'
import { installVoiceFiles } from '../../src/main/voice/files'

/** Fetch the real voice files once, with the app's own download code. */
export default async function setup(): Promise<void> {
  await installVoiceFiles(resolve('.voice-cache'), () => {})
}
