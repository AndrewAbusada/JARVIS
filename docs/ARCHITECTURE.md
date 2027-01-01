# Architecture

## The shape of it

JARVIS is two programs that talk through one narrow gate.

| Part | Folder | Job |
| --- | --- | --- |
| Desktop side | `src/main` | Window, tray, shortcut, startup, saved data, permissions. The AI connection, voice engines and computer control. |
| Gate | `src/preload` | The short list of requests the interface may make. |
| Interface | `src/renderer` | Everything you see. It has no access to files, keys or Windows. |
| Shared rules | `src/shared` | States, settings and shortcut rules used by both sides. |

The desktop side decides what state JARVIS is in. The interface and the tray icon only display it, so they can't disagree.

## Choices

| Need | Choice | Why |
| --- | --- | --- |
| Desktop app | Electron 45 | Supports the tray, global shortcuts, startup and microphone on Windows 11. |
| Interface | React 19 and TypeScript | As requested. Type checks catch mistakes early. |
| Saved data | SQLite, using the copy built into Electron's Node.js | Nothing extra to compile on Windows. Node still labels this module experimental, so all use is kept in `src/main/database.ts`. |
| Core animation | Canvas, no 3D library | Small, and works without a powerful graphics card. |
| Installer | electron-builder | Makes a normal Windows setup file. |

Main dependencies: electron, electron-vite, vite, react, zustand, lucide-react, two open fonts, electron-builder, vitest and Playwright. The interface libraries are MIT or ISC licensed and the fonts are OFL.

## Voice and AI

```
microphone -> interface -> ears  (wake word, speech to text)
                             |
                        conversation (src/main/voice/session.ts) <-> Gemini or Claude (src/main/ai)
                             |
speaker   <- interface <- mouth (text to speech)
```

"Ears" and "mouth" are separate programs, so heavy work can't freeze the window, and JARVIS can listen while it prepares speech.

| Need | Choice | Why |
| --- | --- | --- |
| Voice engine | sherpa-onnx-node 1.13.8 | One library for all three jobs, on Windows, offline. **Stay on 1.x for now:** in testing, 2.0.4 silently skipped numbers and names, including "Jarvis". |
| Wake word | Zipformer keyword model (Apache 2.0) | Heard 19 of 20 synthetic "Hey Jarvis" clips, with no false alarms from 21 similar phrases. Real rooms will differ. |
| Speech to text | Moonshine base, English (MIT) | Silence around the words is cut off first, because long silences make it return nothing. Voices well below the speaker's loudness are left out. About 0.4 seconds per sentence on a 4-core machine, and accurate in testing. |
| Voice | Kokoro 82M (Apache 2.0) | Natural, and faster than real time without a graphics card. The smaller compressed version was slower than real time. |
| AI | Gemini or Claude, streamed | Starts speaking after the first sentence instead of waiting for the whole reply. Gemini 3.5 Flash-Lite is the default because it is free and allows far more questions a day than Google's larger free models. Both services can use tools and read images, which later phases need. |

The 1.x voice library includes espeak-ng, which is under the GPL. That is fine for personal use. Check it before selling JARVIS or sharing it under other terms.

Interruptions: the browser engine removes JARVIS's own voice from the microphone. Anything left over that matches what JARVIS is saying is ignored, so it does not interrupt itself.

## Memory

The AI can only *suggest* a change, through one tool (`src/main/ai/memory.ts`). The app itself asks the question, and only a clear yes or a click changes anything, so the AI can't save by itself. Approved memories are short sentences, sent with each question while memory is on. Passwords, codes and card numbers are refused. Deleting overwrites the saved data and empties SQLite's side file.

## Computer control

```
AI -> tool request -> checks and permission (src/main/hands) -> question -> yes -> Windows helper (native/Hands.cs)
```

- The AI can only *request* an action. The app checks it, works out exactly what it means, and asks with its own words. The interface sends back only the number of the plan and the answer, so neither side can swap in something else.
- `jarvis-hands.exe` does the few things that need Windows itself: listing and opening Start menu apps, windows, keys and clicks. It is small, built from source by the C# compiler that comes with Windows, and ends with JARVIS.
- Clicking uses the names that screen readers use, not pictures. Two things with the same name means no click.
- File names, window names and command output stay on this computer. JARVIS says "I found 3, which one?" because what it says aloud becomes part of the conversation the AI sees.
- A picture of the screen is taken only after a yes, every time (`src/main/screen.ts`). It shows the screen the person was using when they asked, without JARVIS's own window, goes only to the chosen AI, and is never saved. It is refused while a password manager is open. That request has no tools, so words on the screen can't make JARVIS do anything.
- Programs that control Windows or hold passwords always ask before opening, and JARVIS never types or clicks in them or in password boxes. Clicks that buy, delete, submit or confirm need a click, not a spoken yes.
- Only documents are opened, never files that would run. Moves never overwrite. Nothing is deleted.

## Live information and reminders

- Google Search inside Gemini is not part of the free plan, so JARVIS looks things up itself (`src/main/live-info.ts`) and both AIs work the same way. Weather is from Open-Meteo (free for personal use), headlines from Google News, scores from ESPN. ESPN's feed has no official promise behind it and could change. The `live` job of the Windows build asks the real services.
- Like a picture of the screen, what was looked up goes to the AI in a request without tools, so a headline can't make JARVIS do anything.
- Reminders are kept in the database (`src/main/reminders.ts`). JARVIS waits until it is free to talk before saying one, and the notification appears right away.

## Safety rules in place now

- The interface runs in a sandbox. It can't open web pages or new windows, or load outside scripts.
- Only the microphone and speaker choice can be used. The interface is refused the camera, screen, location and the rest.
- The AI key is encrypted by Windows and never reaches the interface. The installed app sends each key only to its own service, api.anthropic.com or generativelanguage.googleapis.com.
- Voice files are checked against a known fingerprint before use.
- Muting releases the microphone and refuses new requests for it until you unmute.
- Every request through the gate is checked for who sent it and what it contains.
- A damaged data file is moved aside, never deleted.
