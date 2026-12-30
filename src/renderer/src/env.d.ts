import type { JarvisApi } from '@shared/api'

declare global {
  interface Window {
    jarvis: JarvisApi
  }
}
