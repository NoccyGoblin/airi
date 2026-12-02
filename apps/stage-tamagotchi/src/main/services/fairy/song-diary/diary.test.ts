import type { NowPlaying } from '../now-playing'
import type { Listening, SongDiary } from './diary'

import { addDays, addMinutes } from 'date-fns'
import { describe, expect, it } from 'vitest'

import { countsAsPlay, diarySummary, listenStep, recordPlay } from './diary'

const STEP = 15_000

/** Runs checks every 15 seconds and returns the songs that ended, with their listening time in seconds. */
function listen(sights: Array<NowPlaying | undefined>) {
  let listening: Listening | undefined
  const ended: Array<{ title: string, seconds: number }> = []
  sights.forEach((song, index) => {
    const step = listenStep(listening, (index + 1) * STEP, STEP, song)
    listening = step.listening
    if (step.ended)
      ended.push({ title: step.ended.title, seconds: step.ended.heardMs / 1000 })
  })
  return { ended, listening }
}

function repeat<T>(item: T, count: number): T[] {
  const items: T[] = []
  for (let index = 0; index < count; index++)
    items.push(item)
  return items
}

const songA: NowPlaying = { app: 'Spotify.exe', title: 'Song A', artist: 'Band', playing: true }
const songB: NowPlaying = { app: 'Spotify.exe', title: 'Song B', artist: 'Band', playing: true }

describe('listenStep', () => {
  it('ends a song when the next one starts', () => {
    expect(listen([...repeat(songA, 5), songB]).ended).toEqual([{ title: 'Song A', seconds: 60 }])
  })

  it('does not count paused time, and ends a song after a long pause', () => {
    const paused = { ...songA, playing: false }
    // 30 seconds before the pause, and three checks of 15 seconds after it.
    expect(listen([...repeat(songA, 3), ...repeat(paused, 4), ...repeat(songA, 3)]).listening?.heardMs).toBe(75_000)
    expect(listen([...repeat(songA, 3), ...repeat(paused, 10)]).ended).toEqual([{ title: 'Song A', seconds: 30 }])
  })

  it('ignores her own app', () => {
    expect(listen(repeat({ ...songA, app: 'electron.exe' }, 5)).listening).toBeUndefined()
  })
})

describe('countsAsPlay', () => {
  it('counts a song, but not a skip or a long video', () => {
    const play = (seconds: number) => countsAsPlay({ title: 'Song', artist: '', heardMs: seconds * 1000, lastPlayingAt: 0 })
    expect([10, 30, 200, 20 * 60].map(play)).toEqual([false, true, true, false])
  })
})

describe('recordPlay and diarySummary', () => {
  const start = new Date(2026, 11, 1, 20, 0)

  it('counts plays of the same song and lists the songs of the week', () => {
    let diary: SongDiary = { songs: [] }
    diary = recordPlay(diary, { title: 'Song A', artist: 'Band' }, start)
    diary = recordPlay(diary, { title: 'song a', artist: 'band' }, addMinutes(start, 5))
    diary = recordPlay(diary, { title: 'Song B', artist: '' }, addMinutes(start, 10))

    expect(diary.songs.map(song => [song.title, song.plays])).toEqual([['Song A', 2], ['Song B', 1]])
    expect(diarySummary(diary, addMinutes(start, 30))).toBe([
      'Your song diary: the songs the owner played on the PC.',
      '- Most played in the last 7 days: "Song A" by Band (2 times), "Song B" (once).',
      '- Last played: "Song B" (20 minutes ago), "Song A" by Band (25 minutes ago).',
    ].join('\n'))
  })

  it('keeps old favourites apart from the songs of the week', () => {
    let diary: SongDiary = { songs: [] }
    for (let index = 0; index < 3; index++)
      diary = recordPlay(diary, { title: 'Old', artist: 'Band' }, addMinutes(start, index))
    diary = recordPlay(diary, { title: 'New', artist: 'Band' }, addDays(start, 10))

    expect(diarySummary(diary, addDays(start, 10)).split('\n').slice(1, 3)).toEqual([
      '- Most played in the last 7 days: "New" by Band (once).',
      '- Most played of all time: "Old" by Band (3 times).',
    ])
  })

  it('is empty without songs', () => {
    expect(diarySummary({ songs: [] }, start)).toBe('')
  })
})
