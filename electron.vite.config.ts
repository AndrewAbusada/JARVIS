import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

const alias = { '@shared': resolve('src/shared') }

export default defineConfig({
  main: {
    resolve: { alias },
    // The voice engines run as separate programs, so heavy work never freezes the window.
    build: {
      rollupOptions: {
        input: { index: resolve('src/main/index.ts'), ears: resolve('src/main/voice/ears.ts'), mouth: resolve('src/main/voice/mouth.ts') }
      }
    }
  },
  // A sandboxed preload script has to be a single CommonJS file.
  preload: {
    resolve: { alias },
    build: { rollupOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } } }
  },
  renderer: { resolve: { alias }, plugins: [react()] }
})
