import { Menu, nativeImage, Tray } from 'electron'
import type { AssistantState } from '@shared/assistant'

export interface TrayActions {
  open(): void
  openSettings(): void
  toggleMute(): void
  quit(): void
}

const STATE_LABEL: Record<AssistantState, string> = {
  standby: 'Standing by',
  listening: 'Microphone in use',
  thinking: 'Thinking',
  speaking: 'Speaking',
  muted: 'Microphone muted',
  error: 'Needs attention'
}

export class JarvisTray {
  private readonly tray: Tray

  constructor(
    private readonly icons: { normal: string; muted: string },
    private readonly actions: TrayActions
  ) {
    this.tray = new Tray(nativeImage.createFromPath(icons.normal))
    this.tray.on('click', () => actions.open())
  }

  update(state: AssistantState, muted: boolean): void {
    this.tray.setImage(nativeImage.createFromPath(muted ? this.icons.muted : this.icons.normal))
    this.tray.setToolTip(`JARVIS: ${STATE_LABEL[state]}`)
    this.tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Open JARVIS', click: () => this.actions.open() },
        { label: 'Mute microphone', type: 'checkbox', checked: muted, click: () => this.actions.toggleMute() },
        { label: 'Settings', click: () => this.actions.openSettings() },
        { type: 'separator' },
        { label: 'Quit JARVIS', click: () => this.actions.quit() }
      ])
    )
  }

  destroy(): void {
    this.tray.destroy()
  }
}
