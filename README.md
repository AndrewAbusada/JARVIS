# JARVIS

A personal AI desktop assistant for Windows 11.

**All five phases are built.** You can say "Hey Jarvis", ask something, hear an answer, have JARVIS remember things you approve, and have it do things on your computer with your permission; see [the plan](docs/PLAN.md).

## What works today

- Say "Hey Jarvis" and ask a question. JARVIS answers out loud, then listens for a follow-up without the wake phrase.
- Talk over JARVIS to interrupt. Say "stop" or "that's all" to end the conversation.
- What you both say appears live, and is saved in History on your computer.
- Say "Remember that...", and JARVIS asks before saving it. Say yes or no, or click. The Memory tab lets you review, add, edit, delete and clear memories, or turn memory off.
- Ask JARVIS to open or close apps, open websites, find, open, move or tidy files, type, press keys, click buttons by name, change the volume, or lock the screen. It asks first: say yes or no, or click. Moved files can be put back.
- The Control tab sets what JARVIS may do, lists everything it did, and holds your own saved commands.
- Ask "What am I looking at?" or "What does this error mean?" JARVIS asks first, then sends one picture of that screen to the AI you chose and tells you. The picture is not kept on your computer. On Gemini's free plan, Google may use it and people there may see it, so close anything private first.
- Say "Remind me at six to call Mom" or "Set a timer for ten minutes". Reminders can repeat daily, on weekdays or weekly. JARVIS says them aloud and shows a Windows notification. It has to be running, and the tray is enough. Anything missed is said at the next start.
- A daily planner sits on the left: type in it, or say "Add gym at five to my planner" or "Make me a simple gym routine". Things can repeat on the days you choose, hold notes such as exercises, and be checked off.
- Ask about the weather, the news, or scores. They come from Open-Meteo, Google News headlines and ESPN, for free and without an account.
- JARVIS can't watch your screen, open and read your files, or delete files.
- The microphone status is always on screen, and Mute cuts the microphone off.
- Runs in the system tray, opens with Ctrl + Alt + J, and can start with Windows.
- Five British voices, speaking speed, volume, and microphone and speaker choice.

## What leaves your computer

Sound never does. The wake word, speech recognition and JARVIS's voice all run on your computer. The **words** of a conversation and, while memory is on, your saved memories are sent to the AI you choose, to get an answer: Gemini, made by Google, or Claude, made by Anthropic. On Gemini's free plan, Google may use those words to improve its products and people there may read them, so don't say anything private. Your keys are encrypted by Windows.

## Set it up

JARVIS shows these two steps the first time it opens:

1. **Voice:** click **Download voice files** (about 620 MB, once).
2. **Intelligence:** choose an AI model, click **Get a key**, sign in, create a key and paste it into JARVIS. Paste it only there, never in a chat or in this repository.
   - **Gemini** is free within Google's daily limits, and you must be 18 or older. Don't turn on billing if you want it to stay free.
   - **Claude** charges for use and needs credit on a Claude developer account, which is separate from a Claude subscription.

You can save a key for each and switch between them in Settings at any time.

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
