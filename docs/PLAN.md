# Plan

Each phase is finished, tested and tried on Windows before the next one starts.

## Phase 1: desktop app and interface (built)

Window, tray, shortcut, startup option, settings, storage, animated core with six states, transcript and history views, Windows installer.

## Phase 2: voice (built)

Wake word, live speech to text, streamed answers from Gemini or Claude, spoken replies, interruptions, follow-up questions within a conversation, saved history, and an encrypted key.

Not included: live information such as weather and news. JARVIS says so when asked.

## Phase 3: context and memory (built)

Lasting memories saved only with approval, by voice or click, with a screen to review, add, edit, delete and clear them, and a switch to turn memory off.

Not included: searching old conversations by voice. They stay in History.

## Phase 4: computer control (built)

Open and close apps, open websites, find, open, move and tidy files, type, press keys, click by name, volume and media keys, lock the screen, and run commands saved by the person. Each kind of action has its own permission. Closing, moving, typing, clicking and commands always ask. Everything is listed, and file moves can be undone.

Added in 0.6.0: one picture of the screen, after a yes, so JARVIS can answer questions about it. Also a daily planner, reminders and timers, and live weather, news and scores.

Not included: watching the screen, reading file contents, deleting files, and working in programs that run as administrator.

## Phase 5: polish (built)

- Speed: the AI connection opens while the person is still talking, actions need only one AI request, and short network hiccups are retried.
- Battery: the animation draws less often while another program is in use and stops when hidden. Waiting for the wake word can be turned off on battery.
- Reliability: the microphone is reopened after sleep and after it is plugged back in.
- Animation: a power-up when JARVIS opens, a pulse when it has done something, and softer arrivals for messages and cards.
