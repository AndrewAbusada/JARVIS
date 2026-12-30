# JARVIS

A personal AI desktop assistant for Windows 11.

**Phases 1 and 2 are built.** You can say "Hey Jarvis", ask something, and hear an answer. JARVIS can't remember things between conversations or control your computer yet. Those come in later phases; see [the plan](docs/PLAN.md).

## What works today

- Say "Hey Jarvis" and ask a question. JARVIS answers out loud, then listens for a follow-up without the wake phrase.
- Talk over JARVIS to interrupt. Say "stop" or "that's all" to end the conversation.
- What you both say appears live, and is saved in History on your computer.
- The microphone status is always on screen, and Mute cuts the microphone off.
- Runs in the system tray, opens with Ctrl + Alt + J, and can start with Windows.
- Five British voices, speaking speed, volume, and microphone and speaker choice.

## What leaves your computer

Sound never does. The wake word, speech recognition and JARVIS's voice all run on your computer. The **words** of a conversation are sent to Claude, made by Anthropic, to get an answer. Your key is encrypted by Windows.

## Set it up

JARVIS shows these two steps the first time it opens:

1. **Voice:** click **Download voice files** (about 620 MB, once).
2. **Intelligence:** click **Get a key**, sign in, add a payment method, create a key and paste it into JARVIS. Paste it only there, never in a chat or in this repository. This account is separate from a Claude subscription and charges for use.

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
