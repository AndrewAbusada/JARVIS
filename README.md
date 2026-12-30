# JARVIS

A personal AI desktop assistant for Windows 11.

**Phase 1 is built: the desktop app and its interface.** JARVIS can't hear you, talk to you or control your computer yet. Those come in later phases; see [the plan](docs/PLAN.md).

## What works today

- A desktop window with an animated core and six states: Standby, Listening, Thinking, Speaking, Muted and Error.
- Runs in the system tray (the icons next to the clock) after you close the window.
- A keyboard shortcut that opens JARVIS from any program: Ctrl + Alt + J. You can change it.
- An option to start with Windows.
- A microphone mute that blocks the microphone inside JARVIS and is remembered after a restart.
- Microphone and speaker choice, volume, and a real test for each.
- Live processor, memory and storage readings from your computer.
- Settings and conversation history saved on your computer. History stays empty until Phase 2.

Listening shows for real during a microphone test, and Speaking during the speaker test. Until Phase 2, Thinking can only be seen with the preview buttons in Settings.

## Install it on Windows 11

1. Open the [Actions page](../../actions) while signed in to GitHub.
2. Click the newest run with a green tick.
3. Under **Artifacts**, click **JARVIS-Setup**. A zip file downloads.
4. Open the zip and double-click **JARVIS-Setup**.
5. Windows may say it "protected your PC", because the app isn't signed with a paid certificate. Click **More info**, then **Run anyway**.

To close JARVIS completely, right-click its icon next to the clock and choose **Quit JARVIS**.

## Run it from the code instead

Install [Node.js](https://nodejs.org) 24, then in this folder:

```
npm install
npm run dev
```

| Command | What it does |
| --- | --- |
| `npm test` | Quick checks of the logic and storage |
| `npm run test:e2e` | Opens the real app and tests it |
| `npm run package:win` | Makes the Windows installer in `dist` |

How it is put together: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
