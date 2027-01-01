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
  addMemory: (content) => ipcRenderer.invoke(CHANNELS.addMemory, content),
  updateMemory: (id, content) => ipcRenderer.invoke(CHANNELS.updateMemory, id, content),
  deleteMemory: (id) => ipcRenderer.invoke(CHANNELS.deleteMemory, id),
  clearMemories: () => ipcRenderer.invoke(CHANNELS.clearMemories),
  decideMemory: (suggestion, accepted) => ipcRenderer.invoke(CHANNELS.decideMemory, suggestion, accepted),
  decidePlan: (id, answer) => ipcRenderer.invoke(CHANNELS.decidePlan, id, answer),
  undoAction: (id) => ipcRenderer.invoke(CHANNELS.undoAction, id),
  clearActions: () => ipcRenderer.invoke(CHANNELS.clearActions),
  addCommand: (name, command) => ipcRenderer.invoke(CHANNELS.addCommand, name, command),
  deleteCommand: (id) => ipcRenderer.invoke(CHANNELS.deleteCommand, id),
  removeReminder: (id) => ipcRenderer.invoke(CHANNELS.removeReminder, id),
  savePlanItem: (id, item) => ipcRenderer.invoke(CHANNELS.savePlanItem, id, item),
  removePlanItem: (id) => ipcRenderer.invoke(CHANNELS.removePlanItem, id),
  checkPlanItem: (id, done) => ipcRenderer.invoke(CHANNELS.checkPlanItem, id, done),
  forgetApp: (id) => ipcRenderer.invoke(CHANNELS.forgetApp, id),
  setApiKey: (key) => ipcRenderer.invoke(CHANNELS.setApiKey, key),
  removeApiKey: () => ipcRenderer.invoke(CHANNELS.removeApiKey),
  openKeyPage: () => ipcRenderer.invoke(CHANNELS.openKeyPage),
  downloadVoice: () => ipcRenderer.invoke(CHANNELS.downloadVoice),
  talk: () => ipcRenderer.invoke(CHANNELS.talk),
  stopTalking: () => ipcRenderer.invoke(CHANNELS.stopTalking),
  tryVoice: () => ipcRenderer.invoke(CHANNELS.tryVoice),
  newConversation: () => ipcRenderer.invoke(CHANNELS.newConversation),
  getLive: () => ipcRenderer.invoke(CHANNELS.getLive),
  sendMicrophoneAudio: (samples) => ipcRenderer.send(CHANNELS.microphoneAudio, samples),
  chunkStarted: (turn, index) => ipcRenderer.send(CHANNELS.chunkStarted, turn, index),
  chunkEnded: (turn, index) => ipcRenderer.send(CHANNELS.chunkEnded, turn, index),
  onLive: (listener) => subscribe(CHANNELS.live, listener),
  onPlay: (listener) => subscribe(CHANNELS.play, listener),
  onSilence: (listener) => subscribe(CHANNELS.silence, listener),
  onDuck: (listener) => subscribe(CHANNELS.duck, listener),
  onCue: (listener) => subscribe(CHANNELS.cue, listener),
  onSnapshot: (listener) => subscribe(CHANNELS.snapshotChanged, listener),
  onTelemetry: (listener) => subscribe(CHANNELS.telemetry, listener),
  onActivated: (listener) => subscribe(CHANNELS.activated, listener),
  onNavigate: (listener) => subscribe(CHANNELS.navigate, listener)
}

contextBridge.exposeInMainWorld('jarvis', api)
