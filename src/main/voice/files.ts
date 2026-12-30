import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createWriteStream, existsSync } from 'node:fs'
import { mkdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export interface VoiceFile {
  /** The file or folder that exists once this is installed. */
  name: string
  url: string
  sha256: string
  bytes: number
}

const RELEASES = 'https://github.com/k2-fsa/sherpa-onnx/releases/download'

export const VOICE_FILES: VoiceFile[] = [
  {
    name: 'silero_vad.onnx',
    url: `${RELEASES}/asr-models/silero_vad.onnx`,
    sha256: '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6',
    bytes: 643854
  },
  {
    name: 'sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01',
    url: `${RELEASES}/kws-models/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01.tar.bz2`,
    sha256: 'f170013b4716e41b62b9bfd809687c207cef798ef9bc6534d524e17af9b6561a',
    bytes: 17626723
  },
  {
    name: 'sherpa-onnx-moonshine-base-en-int8',
    url: `${RELEASES}/asr-models/sherpa-onnx-moonshine-base-en-int8.tar.bz2`,
    sha256: '21870cecaa2e44e4e2bf63e02d1072bed183ccd10284871353bd9d24dad14e5e',
    bytes: 250807309
  },
  {
    name: 'kokoro-multi-lang-v1_0',
    url: `${RELEASES}/tts-models/kokoro-multi-lang-v1_0.tar.bz2`,
    sha256: '554078e536e7f426be00f3bda601307dbc26b3baa3607af962abe61fe167c25c',
    bytes: 349894751
  }
]

export function voiceFilesReady(folder: string, files = VOICE_FILES): boolean {
  return files.every((file) => existsSync(join(folder, file.name)))
}

/** Download what is missing. Each file is checked, then moved into place only when complete. */
export async function installVoiceFiles(
  folder: string,
  onProgress: (fraction: number) => void,
  fetcher: typeof fetch = fetch,
  files = VOICE_FILES
): Promise<void> {
  await mkdir(folder, { recursive: true })
  const total = files.reduce((sum, file) => sum + file.bytes, 0)
  let done = 0
  for (const file of files) {
    const target = join(folder, file.name)
    if (!existsSync(target)) {
      const work = join(folder, 'unfinished')
      await rm(work, { recursive: true, force: true })
      await mkdir(work)
      const isArchive = file.url.endsWith('.tar.bz2')
      const download = join(work, isArchive ? 'download.tar.bz2' : file.name)
      await fetchFile(file, download, fetcher, (received) => onProgress((done + received) / total))
      if (isArchive) await extract(download, work)
      await rename(join(work, file.name), target)
      await rm(work, { recursive: true, force: true })
    }
    done += file.bytes
    onProgress(done / total)
  }
}

async function fetchFile(
  file: VoiceFile,
  path: string,
  fetcher: typeof fetch,
  onBytes: (received: number) => void
): Promise<void> {
  const response = await fetcher(file.url)
  if (!response.ok || !response.body) throw new Error(`The download was refused (${response.status}).`)
  const hash = createHash('sha256')
  let received = 0
  const measure = new Transform({
    transform(chunk: Buffer, _encoding, next) {
      hash.update(chunk)
      received += chunk.length
      onBytes(received)
      next(null, chunk)
    }
  })
  await pipeline(Readable.fromWeb(response.body as never), measure, createWriteStream(path))
  if (hash.digest('hex') !== file.sha256) throw new Error('A downloaded file was damaged. Please try again.')
}

/** Windows 11 includes tar. Use that copy by its full path rather than whatever is on the PATH. */
function extract(archive: string, folder: string): Promise<void> {
  const tar =
    process.platform === 'win32' ? join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar'
  return new Promise((resolve, reject) => {
    const child = spawn(tar, ['-xjf', archive, '-C', folder], { windowsHide: true, stdio: 'ignore' })
    child.on('error', reject)
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error('The voice files could not be unpacked.'))))
  })
}
