# Architecture

## The shape of it

JARVIS is two programs that talk through one narrow gate.

| Part | Folder | Job |
| --- | --- | --- |
| Desktop side | `src/main` | Window, tray, shortcut, startup, saved data, permissions. Later: the AI connection, voice engines and computer control. |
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

Dependencies for Phase 1: electron, electron-vite, vite, react, zustand, lucide-react, two open fonts, electron-builder, vitest and Playwright. The app's own libraries are MIT or ISC licensed and the fonts are OFL.

## Planned for Phase 2, not built

These come from reading each project's documentation. Each needs a trial on Windows before it is adopted.

| Need | Candidate | Notes |
| --- | --- | --- |
| "Hey Jarvis" wake word | sherpa-onnx keyword spotting, or openWakeWord | Both run on the computer, with no upload. openWakeWord has a ready-made "hey jarvis" model, but its licence is non-commercial (CC BY-NC-SA 4.0). |
| Speech to text and voice | sherpa-onnx, or a cloud voice service | Local is private. Cloud usually sounds more natural but costs money per use. |
| Thinking | A streaming AI API | Called from the desktop side only. |
| API key | Electron `safeStorage` | Encrypts with Windows' own per-user protection. The key never reaches the interface. |

## Safety rules in place now

- The interface runs in a sandbox. It can't open web pages or new windows, or load outside scripts.
- Only the microphone and speaker choice can be used. Camera, screen, location and the rest are refused.
- Muting releases the microphone and refuses new requests for it until you unmute.
- Every request through the gate is checked for who sent it and what it contains.
- A damaged data file is moved aside, never deleted.
