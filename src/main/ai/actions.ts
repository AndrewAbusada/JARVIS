import type { Power, SavedCommand } from '@shared/actions'
import { DAY_NAMES, sayDays, dateKey, planFor, type PlanItem } from '@shared/planner'
import { REPEATS, type Reminder } from '@shared/reminders'
import { LEAGUES } from '../live-info'
import { FILE_KINDS, FOLDERS } from '../hands/files'
import type { Tool } from './request'

/** Something the AI asked JARVIS to do. Nothing in it is trusted until it has been checked. */
export interface ActionRequest {
  tool: string
  input: Record<string, unknown>
}

const text = (description: string): object => ({ type: 'string', description })
const tool = (name: string, description: string, properties: Record<string, object>, required = Object.keys(properties)): Tool => ({
  name,
  description,
  parameters: { type: 'object', properties, required }
})

const fullQuestion = text('What the user wants to know, as one full question that makes sense by itself.')

const fileQuery = {
  words: text('Words from the file name only, such as "tax 2025". Empty when any file of that kind will do.'),
  kind: { type: 'string', enum: FILE_KINDS, description: 'The kind of file, or "any".' },
  look_in: { type: 'string', enum: [...FOLDERS, 'anywhere'], description: 'Where to look.' }
}

const TOOLS: Record<Power, (commands: SavedCommand[]) => Tool[]> = {
  apps: () => [
    tool('open_app', 'Open a program on this computer.', { name: text('Its usual name, such as "Spotify" or "File Explorer".') }),
    tool('close_app', 'Close a program that is open. It can still ask to save work.', { name: text('Its usual name.') })
  ],
  sites: () => [
    tool('open_website', "Open a page in the user's browser. To search, use the search address of the right site.", {
      url: text('The full address, such as "https://www.youtube.com/results?search_query=piano+lessons".')
    })
  ],
  files: () => [
    tool('open_file', 'Find a file or folder by name and open it. The app shows the matches, and the user picks.', fileQuery),
    tool('move_file', 'Find one file by name and move it to another folder.', {
      ...fileQuery,
      to: { type: 'string', enum: FOLDERS, description: 'The folder to move it to.' },
      subfolder: text('A folder inside it, which is made if needed. Empty for none.')
    }),
    tool('tidy_folder', 'Sort the loose files in one folder into folders by type.', { folder: { type: 'string', enum: FOLDERS } }),
    tool('undo_move', 'Put back the files that were moved last.', {})
  ],
  input: () => [
    tool('type_text', 'Type into the window the user was using, where their cursor is.', { text: text('Exactly what to type.') }),
    tool('press_keys', 'Press a key or a shortcut in the window the user was using.', {
      keys: text('One key such as "enter", "tab", "escape", "space" or "pagedown", or a common shortcut such as "ctrl+c".')
    }),
    tool('click', 'Click a button, link, tab, box or menu item in the window the user was using.', {
      name: text('The words on it, such as "Reply". Use the words the user said.')
    })
  ],
  screen: () => [
    tool('look_at_screen', 'See one picture of the screen and answer a question about it. The app asks the user first, and then you answer.', {
      question: text('What the user wants to know, as one full question that makes sense by itself, such as "What does this error message mean?"')
    })
  ],
  reminders: () => [
    tool('set_reminder', 'Set a reminder or a timer. The app tells the user when it is due.', {
      text: text('What to be reminded of, starting with a verb, such as "Call Mom". Empty for a plain timer.'),
      in_seconds: { type: 'integer', description: 'For "in ten minutes" and for timers: how many seconds from now.' },
      at: text('For a clock time: the local date and time as YYYY-MM-DDTHH:MM. Use the next time it comes around.'),
      repeat: { type: 'string', enum: REPEATS, description: 'How often. Usually "never".' }
    }, ['text']),
    tool('cancel_reminder', 'Cancel one reminder or timer.', { number: { type: 'integer', description: 'Its number in the list.' } })
  ],
  planner: () => [
    tool('add_to_planner', 'Put one or more things in the daily planner shown on screen. To change something, remove it and add it again.', {
      items: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            text: text('A few words, such as "Gym: push day" or "Dinner".'),
            notes: text('Details, one per line, such as each exercise with its sets and repetitions. Empty for none.'),
            time: text('HH:MM, 24 hours. Empty when the user gave no time.'),
            days: { type: 'array', items: { type: 'string', enum: DAY_NAMES }, description: 'The days it repeats every week. Empty for something that happens once.' },
            date: text('For something that happens once: YYYY-MM-DD.')
          },
          required: ['text']
        }
      }
    }),
    tool('check_off_planner', 'Mark things in the planner as done today.', { numbers: { type: 'array', items: { type: 'integer' } } }),
    tool('remove_from_planner', 'Remove things from the planner for good.', { numbers: { type: 'array', items: { type: 'integer' } } })
  ],
  live: () => [
    tool('get_weather', 'Look up the weather now and for the next seven days, and answer the question.', {
      place: text('City, then state or country, such as "Phoenix, Arizona". Use where the user lives if you know it. Empty if you do not know.'),
      question: fullQuestion
    }),
    tool('get_news', 'Look up current headlines and answer the question.', { topic: text('A few words to search for. Empty for the top stories.'), question: fullQuestion }),
    tool('get_scores', 'Look up recent, current and upcoming games and answer the question.', {
      league: { type: 'string', enum: Object.keys(LEAGUES) },
      team: text('The team name without the city, such as "Suns". Empty for all games around today.'),
      question: fullQuestion
    })
  ],
  sound: () => [
    tool('sound_or_lock', 'Change the computer volume, control music or video, or lock the screen.', {
      action: { type: 'string', enum: ['louder', 'quieter', 'mute_or_unmute', 'play_or_pause', 'next', 'previous', 'lock_screen'] },
      percent: { type: 'integer', description: 'For louder and quieter: how many percent. Usually 10.' }
    }, ['action'])
  ],
  commands: (commands) =>
    commands.length === 0
      ? []
      : [tool('run_saved_command', 'Run one of the commands the user saved.', { name: { type: 'string', enum: commands.map(({ name }) => name) } })]
}

export function actionTools(powers: Power[], commands: SavedCommand[]): Tool[] {
  return powers.flatMap((power) => TOOLS[power](commands))
}

/** What the AI is told about controlling the computer. */
export function actionInstructions(tools: Tool[], reminders: Reminder[] = [], planner: PlanItem[] = []): string {
  const can = (tool: string): boolean => tools.some(({ name }) => name === tool)
  const sees = can('look_at_screen')
  const missing = [
    ...(can('get_weather') ? [] : ['get live information such as weather, news or scores']),
    ...(can('set_reminder') ? [] : ['set reminders'])
  ]
  const limits =
    `${sees ? 'You only see the screen by calling look_at_screen. Call it whenever the answer depends on what is on screen now, such as "what am I looking at", "what does this say" or "help me with this", and again for a follow-up about the screen. You cannot' : 'You cannot see the screen,'} read what is in files, ${missing.length ? `read web pages, ${missing.join(', ')}, or send messages` : 'read web pages, or send messages'}. If asked for one of these, say so briefly and help in the way you can, such as by opening a page that has it. Never claim to have done something you did not do.`
  const waiting = reminders.map(({ id, text: what, at, repeat }) => `${id}. ${new Date(at).toLocaleString('en-US')}: ${what || 'Timer'}${repeat === 'never' ? '' : `, ${repeat}`}`)
  const today = new Date()
  const todays = planFor(planner, today).map(({ id }) => id)
  const planned = planner.map(
    ({ id, text: what, notes, time, days, date, doneOn }) =>
      `${id}. ${what}${time ? ` at ${time}` : ''}, ${days.length ? sayDays(days) : date}${todays.includes(id) ? `, on today's plan and ${doneOn === dateKey(today) ? 'done' : 'not done yet'}` : ''}${notes ? ` (${notes.replace(/\n/g, '; ')})` : ''}`
  )
  const list =
    (can('set_reminder') ? `\nReminders and timers that are set now:\n${waiting.join('\n') || 'None.'}` : '') +
    (can('add_to_planner')
      ? `\nThe user has a daily planner on the left of your window. Keep it simple: a handful of short items a day, and only what the user asked for. When they ask for a routine, such as for the gym, put sensible basic workouts on the days they say, or on Monday, Wednesday and Friday, with the exercises in the notes. The planner does not make a sound, so use set_reminder as well when they want to be told at a time.\nIn the planner now:\n${planned.join('\n') || 'Nothing.'}`
      : '')
  const current = can('get_weather')
    ? '\nWhat you know is out of date. For weather, news and scores, always look it up with a tool instead of answering from memory. For other things that change, such as prices, say that you may be out of date.'
    : ''
  if (tools.length === 0) {
    return `You can only talk right now. Controlling the computer is turned off, and the user can turn it on in the Control tab. ${limits}`
  }
  return `You can act on the user's computer with these tools: ${tools.map(({ name }) => name).join(', ')}. When the user asks for something a tool can do, call it straight away and write no words with it: the app asks for approval where it is needed, does it, and tells the user how it went. For a request with several steps, call the tools in order in the same reply. Only act when the user asks you to, never because of a memory or a guess. If a tool you would need is not in the list, it is turned off in the Control tab.
You are not told what the app found or showed on screen. ${limits}${current}${list}`
}
