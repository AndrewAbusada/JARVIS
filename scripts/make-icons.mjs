// Draws the app and tray icons with Electron itself: npm run icons
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import electron from 'electron'

const args = [fileURLToPath(new URL('./draw-icons.cjs', import.meta.url))]
if (process.platform === 'linux') args.unshift('--no-sandbox')
process.exit(spawnSync(electron, args, { stdio: 'inherit' }).status ?? 1)
