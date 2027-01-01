import { constants } from 'node:fs'
import { copyFile, lstat, mkdir, readdir, rename, rmdir, stat, unlink } from 'node:fs/promises'
import { basename, dirname, extname, join, relative } from 'node:path'

export const FOLDERS = ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Music', 'Videos'] as const
export type FolderName = (typeof FOLDERS)[number]
export type Folders = Partial<Record<FolderName, string>>

const KINDS: Record<string, string[]> = {
  pdf: ['pdf'],
  document: ['pdf', 'doc', 'docx', 'txt', 'rtf', 'odt', 'md', 'pages', 'epub'],
  spreadsheet: ['xls', 'xlsx', 'csv', 'ods'],
  presentation: ['ppt', 'pptx', 'odp', 'key'],
  picture: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'bmp', 'tif', 'tiff', 'svg'],
  video: ['mp4', 'mov', 'mkv', 'avi', 'wmv', 'webm', 'm4v'],
  music: ['mp3', 'wav', 'm4a', 'flac', 'ogg', 'aac', 'wma'],
  archive: ['zip', 'rar', '7z', 'tar', 'gz']
}
export const FILE_KINDS = [...Object.keys(KINDS), 'folder', 'any']

/** Opening one of these would run it. JARVIS opens documents, not programs in disguise. */
const RUNS =
  /\.(?:exe|com|scr|pif|cpl|msi|msp|msix|msixbundle|appx|appxbundle|appinstaller|bat|cmd|ps1|psm1|psd1|ps1xml|vbs?|vbe|jse?|wsf?|wsh|wsc|sct|hta|reg|inf|lnk|url|website|jar|gadget|chm|hlp|msc|library-ms|search-ms|settingcontent-ms|application|iso|img|vhdx?|diagcab|xll|rdp|scf|py|pyw|docm|dotm|xlsm|xltm|xlam|pptm|potm|ppam|ppsm|sldm|one|sh)$/i
export const wouldRun = (path: string): boolean => RUNS.test(path.replace(/[. ]+$/, ''))

const MOST_LOOKED_AT = 60_000
const LONGEST_SEARCH_MS = 4000
const DEEPEST = 8
const SKIPPED = /^(?:node_modules|AppData|__pycache__|\$.*|\..*|desktop\.ini|thumbs\.db)$/i

export interface FileQuery {
  words: string
  kind: string
  folder: FolderName | null
}

const plain = (text: string): string => text.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** Look through the person's own folders by name. Names never leave this computer. */
export async function findFiles(folders: Folders, query: FileQuery, signal?: AbortSignal): Promise<string[]> {
  const wanted = plain(query.words).split(' ').filter(Boolean)
  const endings = KINDS[query.kind]
  const starts = (query.folder ? [folders[query.folder]] : Object.values(folders)).filter((path) => path !== undefined)
  const queue = [...new Set(starts)].map((path) => ({ path, depth: 0 }))
  const seen = new Set(queue.map(({ path }) => path))
  const until = Date.now() + LONGEST_SEARCH_MS
  const matches: { path: string; missing: number }[] = []
  let looked = 0
  for (let next = queue.shift(); next && looked < MOST_LOOKED_AT && Date.now() < until && !signal?.aborted; next = queue.shift()) {
    const entries = await readdir(next.path, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      looked++
      // Links could lead out of the person's own folders.
      if (SKIPPED.test(entry.name) || entry.isSymbolicLink()) continue
      const path = join(next.path, entry.name)
      const isFolder = entry.isDirectory()
      if (isFolder && next.depth < DEEPEST && !seen.has(path)) {
        seen.add(path)
        queue.push({ path, depth: next.depth + 1 })
      }
      if (query.kind === 'folder' ? !isFolder : isFolder || !entry.isFile()) continue
      if (!isFolder && wouldRun(path)) continue
      if (endings && !endings.includes(extname(entry.name).slice(1).toLowerCase())) continue
      const name = plain(entry.name)
      const missing = wanted.filter((word) => !name.includes(word)).length
      // One word may have been misheard, but not the only one or two.
      if (missing === 0 || (missing === 1 && wanted.length > 2)) matches.push({ path, missing })
    }
  }
  const fewest = Math.min(...matches.map(({ missing }) => missing))
  const dated = await Promise.all(
    matches
      .filter(({ missing }) => missing === fewest)
      .slice(0, 2000)
      .map(async ({ path }) => ({ path, changed: (await stat(path).catch(() => null))?.mtimeMs ?? 0 }))
  )
  return dated.sort((a, b) => b.changed - a.changed).map(({ path }) => path)
}

/** Where a file is, the way a person would say it. */
export function whereIs(path: string, folders: Folders): string {
  for (const [name, root] of Object.entries(folders)) {
    const rest = relative(root, dirname(path))
    if (rest === '') return name
    if (!rest.startsWith('..') && !/^(?:[a-z]:|[\\/])/i.test(rest)) return [name, ...rest.split(/[\\/]/)].join(' › ')
  }
  return dirname(path)
}

export interface Move {
  from: string
  to: string
}

const exists = (path: string): Promise<boolean> =>
  lstat(path).then(
    () => true,
    () => false
  )

/** A free name next to the wanted one, so that nothing is ever overwritten. */
async function freeName(path: string): Promise<string> {
  const ending = extname(path)
  const stem = path.slice(0, path.length - ending.length)
  let free = path
  for (let i = 2; await exists(free); i++) free = `${stem} (${i})${ending}`
  return free
}

async function moveOne({ from, to }: Move): Promise<Move> {
  await mkdir(dirname(to), { recursive: true })
  const free = await freeName(to)
  try {
    await rename(from, free)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV' || !(await lstat(from)).isFile()) throw error
    // Another drive: copy first, and only then remove the original.
    await copyFile(from, free, constants.COPYFILE_EXCL)
    await unlink(from)
  }
  return { from, to: free }
}

/** Move files one by one. What was moved before a problem is still returned, so that it can be undone. */
export async function moveFiles(moves: Move[], signal?: AbortSignal): Promise<{ moved: Move[]; failed: number }> {
  const moved: Move[] = []
  let failed = 0
  for (const move of moves) {
    if (signal?.aborted) break
    try {
      moved.push(await moveOne(move))
    } catch (error) {
      console.error('A file could not be moved', error)
      failed++
    }
  }
  return { moved, failed }
}

/** Put files back where they were, and remove folders this leaves empty. */
export async function undoMoves(moves: Move[]): Promise<{ failed: number }> {
  const { failed } = await moveFiles(moves.toReversed().map(({ from, to }) => ({ from: to, to: from })))
  // This refuses folders that still have something in them.
  for (const folder of new Set(moves.map(({ to }) => dirname(to)))) {
    if (moves.every(({ from }) => dirname(from) !== folder) && moves.some(({ from }) => dirname(folder) === dirname(from))) await rmdir(folder).catch(() => {})
  }
  return { failed }
}

const TIDY: [folder: string, endings: string[]][] = [
  ['Pictures', KINDS['picture']!],
  ['Videos', KINDS['video']!],
  ['Music', KINDS['music']!],
  ['Documents', [...KINDS['document']!, ...KINDS['spreadsheet']!, ...KINDS['presentation']!]],
  ['Archives', KINDS['archive']!],
  ['Installers', ['exe', 'msi', 'msix', 'appx']]
]

/** Plan to sort the loose files in a folder into folders by type. Folders, shortcuts and unknown types stay put. */
export async function planTidy(folder: string, now = Date.now()): Promise<Move[]> {
  const moves: Move[] = []
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (!entry.isFile() || SKIPPED.test(entry.name)) continue
    const into = TIDY.find(([, endings]) => endings.includes(extname(entry.name).slice(1).toLowerCase()))?.[0]
    if (!into) continue
    const from = join(folder, entry.name)
    const info = await stat(from).catch(() => null)
    // It may still be downloading.
    if (!info || now - info.mtimeMs < 60_000) continue
    moves.push({ from, to: join(folder, into, entry.name) })
  }
  return moves
}

export function describeTidy(moves: Move[]): string {
  const counts = new Map<string, number>()
  for (const { to } of moves) counts.set(basename(dirname(to)), (counts.get(basename(dirname(to))) ?? 0) + 1)
  return [...counts].map(([name, count]) => `${name}: ${count}`).join(', ')
}
