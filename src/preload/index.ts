import { contextBridge, ipcRenderer } from 'electron'
import { CHANNELS, type JarvisApi } from '@shared/api'

function subscribe<T>(channel: string, listener: (value: T) => void): () => void {
  const wrapped = (_event: unknown, value: T): void => listener(value)
  ipcRenderer.on(channel, wrapped)
  return () => ipcRenderer.removeListener(channel, wrapped)
}

const api: JarvisApi = {
  getSnapshot: () => ipcRenderer.invoke(CHANNELS.getSnapshot),
  updateSettings: (patch) => ipcRenderer.invoke(CHANNELS.updateSettings, patch),
  setShortcut: (accelerator) => ipcRenderer.invoke(CHANNELS.setShortcut, accelerator),
  setLaunchAtStartup: (enabled) => ipcRenderer.invoke(CHANNELS.setLaunchAtStartup, enabled),
  setMuted: (muted) => ipcRenderer.invoke(CHANNELS.setMuted, muted),
  setActivity: (activity) => ipcRenderer.invoke(CHANNELS.setActivity, activity),
  reportError: (error) => ipcRenderer.invoke(CHANNELS.reportError, error),
  clearError: () => ipcRenderer.invoke(CHANNELS.clearError),
  listConversations: () => ipcRenderer.invoke(CHANNELS.listConversations),
  getMessages: (id) => ipcRenderer.invoke(CHANNELS.getMessages, id),
  deleteConversation: (id) => ipcRenderer.invoke(CHANNELS.deleteConversation, id),
  clearHistory: () => ipcRenderer.invoke(CHANNELS.clearHistory),
  onSnapshot: (listener) => subscribe(CHANNELS.snapshotChanged, listener),
  onTelemetry: (listener) => subscribe(CHANNELS.telemetry, listener),
  onActivated: (listener) => subscribe(CHANNELS.activated, listener),
  onNavigate: (listener) => subscribe(CHANNELS.navigate, listener)
}

contextBridge.exposeInMainWorld('jarvis', api)
