/** Free public sources for things the AI can't know by itself. None of them needs an account. */

/** A reason there is no answer, in words for the person. */
export class NoInfo extends Error {}

type Fetch = (url: string, init: { signal: AbortSignal }) => Promise<Response>

const TIMEOUT_MS = 12_000
const MOST_HEADLINES = 12
const MOST_GAMES = 25

async function get(fetcher: Fetch, url: string, source: string, signal: AbortSignal): Promise<Response> {
  let response: Response
  try {
    response = await fetcher(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) })
  } catch (error) {
    signal.throwIfAborted()
    throw new NoInfo(`I couldn't reach ${source}. Check your internet.`, { cause: error })
  }
  if (!response.ok) throw new NoInfo(`${source} isn't answering right now. Try again in a little while.`, { cause: response.status })
  return response
}

/** What the weather codes of the World Meteorological Organization mean. */
const SKIES: [number, string][] = [
  [0, 'clear'], [1, 'mostly clear'], [2, 'partly cloudy'], [3, 'cloudy'], [48, 'fog'], [57, 'drizzle'], [65, 'rain'], [67, 'freezing rain'],
  [77, 'snow'], [82, 'rain showers'], [86, 'snow showers'], [99, 'thunderstorms']
]
const sky = (code: number): string => SKIES.find(([highest]) => code <= highest)?.[1] ?? 'unknown'

interface Place {
  name: string
  admin1?: string
  country?: string
  country_code?: string
  latitude: number
  longitude: number
}
interface Forecast {
  current: Record<string, number | string>
  hourly: Record<string, (number | string)[]>
  daily: Record<string, (number | string)[]>
}

export async function weather(fetcher: Fetch, wanted: string, signal: AbortSignal): Promise<string> {
  if (!wanted) throw new NoInfo('Which city? If you ask me to remember where you live, you won\'t have to say it next time.')
  // The search only knows the names of places, so "Phoenix, Arizona" is looked up as "Phoenix" and then narrowed down.
  const [city = '', ...rest] = wanted.split(',').map((part) => part.trim())
  const search = new URLSearchParams({ name: city, count: '10', language: 'en', format: 'json' })
  const found = (await (await get(fetcher, `https://geocoding-api.open-meteo.com/v1/search?${search}`, 'the weather service', signal)).json()) as { results?: Place[] }
  const region = rest.join(' ').toLowerCase()
  const fits = ({ admin1 = '', country = '', country_code = '' }: Place): boolean =>
    [admin1, country, country_code].some((name) => name !== '' && region.includes(name.toLowerCase()))
  const place = (region && found.results?.find(fits)) || found.results?.[0]
  if (!place) throw new NoInfo(`I couldn't find a place called ${wanted}.`)
  const american = place.country_code === 'US'
  const ask = new URLSearchParams({
    latitude: String(place.latitude),
    longitude: String(place.longitude),
    current: 'temperature_2m,apparent_temperature,weather_code,wind_speed_10m,relative_humidity_2m',
    hourly: 'temperature_2m,precipitation_probability,weather_code',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset',
    forecast_hours: '24',
    forecast_days: '7',
    timezone: 'auto',
    ...(american ? { temperature_unit: 'fahrenheit', wind_speed_unit: 'mph' } : {})
  })
  const { current, hourly, daily } = (await (await get(fetcher, `https://api.open-meteo.com/v1/forecast?${ask}`, 'the weather service', signal)).json()) as Forecast
  const degrees = american ? '°F' : '°C'
  const at = (table: Forecast['daily'], name: string, i: number): string => String(table[name]?.[i] ?? '?')
  const hours = hourly['time']!.flatMap((time, i) =>
    i % 2 ? [] : [`${time}: ${at(hourly, 'temperature_2m', i)}${degrees}, ${sky(Number(at(hourly, 'weather_code', i)))}, ${at(hourly, 'precipitation_probability', i)}% chance of rain or snow`]
  )
  const days = daily['time']!.map(
    (day, i) =>
      `${new Date(`${day}T12:00`).toLocaleDateString('en-US', { weekday: 'long' })} ${day}: ${sky(Number(at(daily, 'weather_code', i)))}, high ${at(daily, 'temperature_2m_max', i)}${degrees}, low ${at(daily, 'temperature_2m_min', i)}${degrees}, ${at(daily, 'precipitation_probability_max', i)}% chance of rain or snow, sunrise ${at(daily, 'sunrise', i).slice(11)}, sunset ${at(daily, 'sunset', i).slice(11)}`
  )
  return [
    `Weather for ${[place.name, place.admin1, place.country].filter(Boolean).join(', ')}, from Open-Meteo. Times are local there.`,
    `Now: ${current['temperature_2m']}${degrees}, feels like ${current['apparent_temperature']}${degrees}, ${sky(Number(current['weather_code']))}, wind ${current['wind_speed_10m']} ${american ? 'mph' : 'km/h'}, humidity ${current['relative_humidity_2m']}%`,
    'Next hours:',
    ...hours,
    'Next days:',
    ...days
  ].join('\n')
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
const readText = (text: string): string =>
  text
    .replace(/^<!\[CDATA\[|\]\]>$/g, '')
    .replace(/&(?:#(\d{1,6})|#x([\da-f]{1,5})|(\w+));/gi, (all, decimal?: string, hex?: string, name?: string) =>
      name ? (ENTITIES[name] ?? all) : String.fromCodePoint(Math.min(0x10ffff, decimal ? Number(decimal) : parseInt(hex!, 16)))
    )
    .replace(/\s+/g, ' ')
    .trim()

export async function news(fetcher: Fetch, topic: string, signal: AbortSignal): Promise<string> {
  const query = new URLSearchParams({ ...(topic ? { q: topic } : {}), hl: 'en-US', gl: 'US', ceid: 'US:en' })
  const feed = await (await get(fetcher, `https://news.google.com/rss${topic ? '/search' : ''}?${query}`, 'Google News', signal)).text()
  const headlines = [...feed.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, item]) => {
    const read = (tag: string): string => readText(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`).exec(item!)?.[1] ?? '')
    return { title: read('title').slice(0, 300), at: Date.parse(read('pubDate')) || 0 }
  })
  if (headlines.length === 0) throw new NoInfo(topic ? `I couldn't find any news about ${topic}.` : "I couldn't get the news right now.")
  // A search puts the best match first, however old it is.
  const chosen = headlines.slice(0, 40).sort((a, b) => (topic ? b.at - a.at : 0)).slice(0, MOST_HEADLINES)
  const when = (at: number): string => (at ? new Date(at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : 'no date')
  return [`Headlines from Google News${topic ? ` about "${topic}"` : ''}. Only the headlines are known, not the full stories.`, ...chosen.map(({ title, at }) => `${when(at)}: ${title}`)].join('\n')
}

export const LEAGUES = {
  NBA: 'basketball/nba', WNBA: 'basketball/wnba', NFL: 'football/nfl', MLB: 'baseball/mlb', NHL: 'hockey/nhl', MLS: 'soccer/usa.1',
  'college football': 'football/college-football', 'college basketball': 'basketball/mens-college-basketball',
  'Premier League': 'soccer/eng.1', 'Champions League': 'soccer/uefa.champions'
} as const

interface Scoreboard {
  events?: {
    id: string
    date: string
    status: { type: { state: string; shortDetail?: string } }
    competitions: { competitors: { homeAway: string; score?: string; team: { displayName: string; abbreviation?: string } }[] }[]
  }[]
}

export async function scores(fetcher: Fetch, league: string, team: string, signal: AbortSignal): Promise<string> {
  const path = Object.entries(LEAGUES).find(([name]) => name === league)?.[1]
  if (!path) throw new NoInfo(`I can look up scores for ${Object.keys(LEAGUES).slice(0, -1).join(', ')} and the Champions League.`)
  const day = (offset: number): string => {
    const date = new Date()
    date.setDate(date.getDate() + offset)
    return `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`
  }
  // Football and soccer teams play about once a week, the others every few days. ESPN answers for one day at a time.
  const reach = !team ? 1 : /^(?:football|soccer)/.test(path) ? 8 : 4
  const days = await Promise.allSettled(
    Array.from({ length: reach * 2 + 1 }, async (_, i) => {
      const response = await get(fetcher, `https://site.api.espn.com/apis/site/v2/sports/${path}/scoreboard?dates=${day(i - reach)}`, 'ESPN', signal)
      return ((await response.json()) as Scoreboard).events ?? []
    })
  )
  signal.throwIfAborted()
  const answered = days.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []))
  if (answered.length === 0) throw (days[0] as PromiseRejectedResult).reason
  // Football answers with the whole week each time.
  const events = new Map(answered.flat().map((event) => [event.id, event]))
  const wanted = team.toLowerCase().replace(/^the /, '')
  const now = Date.now()
  const games = [...events.values()]
    .map(({ date, status, competitions }) => ({ at: Date.parse(date), status: status.type, teams: competitions[0]?.competitors ?? [] }))
    .filter(({ teams }) => teams.length === 2 && (!wanted || teams.some((side) => `${side.team.displayName} ${side.team.abbreviation ?? ''}`.toLowerCase().includes(wanted))))
    .sort((a, b) => Math.abs(a.at - now) - Math.abs(b.at - now))
    .slice(0, MOST_GAMES)
    .sort((a, b) => a.at - b.at)
  if (games.length === 0) throw new NoInfo(`I couldn't find any ${league} games ${team ? `for ${team} this week` : 'around today'}.`)
  const lines = games.map(({ at, status, teams }) => {
    const when = new Date(at).toLocaleString('en-US', { weekday: 'long', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
    const away = teams.find(({ homeAway }) => homeAway === 'away') ?? teams[0]!
    const home = teams.find((side) => side !== away)!
    if (status.state === 'pre') return `${when}: ${away.team.displayName} at ${home.team.displayName}, not started`
    return `${when}: ${away.team.displayName} ${away.score ?? '?'}, ${home.team.displayName} ${home.score ?? '?'} (home), ${status.state === 'post' ? 'finished' : 'playing now'}, ${status.shortDetail ?? ''}`
  })
  return [`${league} games from ESPN. Times are the user's own.`, ...lines].join('\n')
}
