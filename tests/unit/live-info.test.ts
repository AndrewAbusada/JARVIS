import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTime, sayDuration, sayWhen, type Reminder } from '@shared/reminders'
import { news, scores, weather } from '../../src/main/live-info'
import { Reminders } from '../../src/main/reminders'

const signal = new AbortController().signal
const answering =
  (reply: (url: URL) => unknown, seen: string[] = []) =>
  async (url: string): Promise<Response> => {
    seen.push(url)
    const body = reply(new URL(url))
    return new Response(typeof body === 'string' ? body : JSON.stringify(body))
  }

describe('live information', () => {
  it('finds the right city and uses the units of its country', async () => {
    const seen: string[] = []
    const hours = Array.from({ length: 24 }, (_, i) => i)
    const fetcher = answering(
      ({ hostname }) =>
        hostname.startsWith('geocoding')
          ? { results: [
              { name: 'Phoenix', admin1: 'New York', country: 'United States', country_code: 'US', latitude: 1, longitude: 2 },
              { name: 'Phoenix', admin1: 'Arizona', country: 'United States', country_code: 'US', latitude: 33.4, longitude: -112 }
            ] }
          : {
              current: { temperature_2m: 61, apparent_temperature: 59, weather_code: 2, wind_speed_10m: 5, relative_humidity_2m: 30 },
              hourly: { time: hours.map((h) => `2027-01-01T${h}:00`), temperature_2m: hours, precipitation_probability: hours, weather_code: hours.map(() => 61) },
              daily: { time: ['2027-01-01'], weather_code: [0], temperature_2m_max: [65], temperature_2m_min: [44], precipitation_probability_max: [10], sunrise: ['2027-01-01T07:32'], sunset: ['2027-01-01T17:32'] }
            },
      seen
    )
    const facts = await weather(fetcher, 'Phoenix, Arizona', signal)
    expect(facts).toContain('Phoenix, Arizona, United States')
    expect(facts).toContain('Now: 61°F, feels like 59°F, partly cloudy')
    expect(facts).toContain('Friday 2027-01-01: clear, high 65°F, low 44°F, 10%')
    expect(seen[1]).toContain('latitude=33.4')
    await expect(weather(fetcher, '', signal)).rejects.toThrow('Which city?')
    await expect(weather(answering(() => ({})), 'Nowhere', signal)).rejects.toThrow("couldn't find a place")
  })
  it('reads headlines', async () => {
    const seen: string[] = []
    const item = (title: string, date: string): string => `<item><title>${title}</title><link>x</link><pubDate>${date}</pubDate></item>`
    const feed = `<rss><channel><title>Google News</title>${item('Old &amp; gone - AP', 'Mon, 28 Dec 2026 10:00:00 GMT')}${item('<![CDATA[It&#39;s new]]>', 'Fri, 01 Jan 2027 10:00:00 GMT')}</channel></rss>`
    const lines = (await news(answering(() => feed, seen), 'Phoenix Suns', signal)).split('\n')
    expect(lines[1]).toContain("It's new")
    expect(lines[2]).toContain('Old & gone - AP')
    expect(seen[0]).toContain('/rss/search?q=Phoenix+Suns')
    await expect(news(answering(() => '<rss></rss>'), 'x', signal)).rejects.toThrow("couldn't find any news")
  })
  it('reads scores, for one team or a whole day', async () => {
    const game = (date: string, state: string, away: string, home: string): object => ({
      id: date, date, status: { type: { state, shortDetail: 'Final' } },
      competitions: [{ competitors: [
        { homeAway: 'home', score: '101', team: { displayName: home } },
        { homeAway: 'away', score: '99', team: { displayName: away } }
      ] }]
    })
    const board = { events: [game('2027-01-01T02:00Z', 'post', 'Phoenix Suns', 'Utah Jazz'), game('2027-01-03T02:00Z', 'pre', 'Boston Celtics', 'Miami Heat')] }
    const all = await scores(answering(() => board), 'NBA', '', signal)
    expect(all).toContain('Phoenix Suns 99, Utah Jazz 101 (home), finished')
    expect(all).toContain('Boston Celtics at Miami Heat, not started')
    expect(await scores(answering(() => board), 'NBA', 'the Suns', signal)).not.toContain('Celtics')
    await expect(scores(answering(() => board), 'NBA', 'Lakers', signal)).rejects.toThrow("couldn't find any NBA games for Lakers")
    await expect(scores(answering(() => board), 'Curling', '', signal)).rejects.toThrow('I can look up scores for')
  })
  it('explains when a service is down or out of reach', async () => {
    await expect(news(async () => new Response('', { status: 503 }), '', signal)).rejects.toThrow("isn't answering")
    await expect(news(async () => { throw new TypeError('fetch failed') }, '', signal)).rejects.toThrow("couldn't reach Google News")
  })
  it.runIf(process.env['JARVIS_LIVE'])('gets real answers from the real services', { timeout: 60_000 }, async () => {
    const facts = await Promise.allSettled([
      weather(fetch, 'Phoenix, Arizona', signal), news(fetch, '', signal), news(fetch, 'Phoenix Suns', signal),
      scores(fetch, 'NBA', '', signal), scores(fetch, 'NBA', 'Suns', signal), scores(fetch, 'NFL', 'Cardinals', signal), scores(fetch, 'Premier League', 'Arsenal', signal)
    ])
    for (const fact of facts) console.log(fact.status === 'fulfilled' ? fact.value.slice(0, 900) : fact.reason, '\n')
    expect(facts.map(({ status }) => status)).toEqual(facts.map(() => 'fulfilled'))
    expect((facts[0] as PromiseFulfilledResult<string>).value).toMatch(/Phoenix, Arizona[\s\S]*Now: -?\d/)
  })
})

describe('reminders', () => {
  afterEach(() => void vi.useRealTimers())
  const at = (text: string): number => new Date(text).getTime()

  it('repeats at the same time of day', () => {
    expect(nextTime({ at: at('2027-01-01T08:00'), repeat: 'never' }, at('2027-01-01T08:00'))).toBeNull()
    expect(nextTime({ at: at('2027-01-01T08:00'), repeat: 'daily' }, at('2027-01-01T08:00'))).toBe(at('2027-01-02T08:00'))
    // After a Friday comes a Monday, and days that were missed are not repeated.
    expect(nextTime({ at: at('2027-01-01T08:00'), repeat: 'weekdays' }, at('2027-01-01T08:00'))).toBe(at('2027-01-04T08:00'))
    expect(nextTime({ at: at('2027-01-01T08:00'), repeat: 'weekly' }, at('2027-01-20T08:00'))).toBe(at('2027-01-22T08:00'))
  })
  it('says times the way people do', () => {
    const now = at('2027-01-01T13:00')
    expect(sayWhen(at('2027-01-01T18:00'), now)).toBe('today at 6 PM')
    expect(sayWhen(at('2027-01-02T08:30'), now)).toBe('tomorrow at 8:30 AM')
    expect(sayWhen(at('2027-01-05T08:00'), now)).toBe('on Tuesday at 8 AM')
    expect(sayWhen(at('2027-02-05T08:00'), now)).toBe('on February 5 at 8 AM')
    expect(sayDuration(5400)).toBe('1 hour and 30 minutes')
    expect(sayDuration(1)).toBe('1 second')
  })
  it('announces each one once, on time, and keeps those that repeat', () => {
    vi.useFakeTimers({ now: at('2027-01-01T07:00') })
    let saved: Reminder[] = [{ id: 1, text: 'Missed', at: at('2027-01-01T06:00'), repeat: 'never' }]
    const said: string[] = []
    const list = (): Reminder[] => [...saved].sort((a, b) => a.at - b.at)
    const reminders = new Reminders(
      {
        listReminders: list,
        addReminder: (one) => void saved.push({ id: 10 + saved.length, ...one }),
        moveReminder: (id, time) => void (saved = saved.map((one) => (one.id === id ? { ...one, at: time } : one))),
        deleteReminder: (id) => void (saved = saved.filter((one) => one.id !== id))
      },
      { changed: () => {}, due: (due) => said.push(...due.map(({ text }) => text)) }
    )
    reminders.check()
    expect(said).toEqual(['Missed'])
    reminders.add({ text: 'Stretch', at: at('2027-01-01T08:00'), repeat: 'daily' })
    vi.advanceTimersByTime(59 * 60_000)
    expect(said).toEqual(['Missed'])
    vi.advanceTimersByTime(60_000)
    expect(said).toEqual(['Missed', 'Stretch'])
    vi.advanceTimersByTime(24 * 60 * 60_000)
    expect(said).toEqual(['Missed', 'Stretch', 'Stretch'])
    expect(saved).toHaveLength(1)
    reminders.close()
  })
})
