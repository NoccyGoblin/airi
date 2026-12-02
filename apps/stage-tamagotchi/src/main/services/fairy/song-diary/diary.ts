import type { NowPlaying } from '../now-playing'

import { formatDistanceStrict, formatISO, isAfter, parseISO, subDays } from 'date-fns'

/**
 * FAIRY: the song diary, the songs the owner played on the PC. A song counts once it played for half a minute. Anything
 * longer than a quarter hour is a video or a stream, not a song, so it does not count.
 */

/** A song counts after this much listening. */
export const MIN_LISTEN_MS = 30_000
/** A longer play is a video, a stream, or a long mix. */
export const MAX_SONG_MS = 15 * 60_000
/** A pause longer than this ends the song. */
export const PAUSE_END_MS = 2 * 60_000
/** The diary keeps the time of each play for this many days, for the weekly list. */
const RECENT_DAYS = 30
const LIST_SIZE = { week: 5, ever: 3, last: 3 }
const TITLE_LENGTH = 80

export interface SongEntry {
  title: string
  artist: string
  /** All plays, ever. */
  plays: number
  firstHeard: string
  lastHeard: string
  /** The times of the plays in the last days. */
  recent: string[]
}

export interface SongDiary {
  songs: SongEntry[]
}

/** The song that plays now, and how long the owner listened to it. */
export interface Listening {
  title: string
  artist: string
  heardMs: number
  lastPlayingAt: number
}

/** Her own app is not the owner's music. */
const OWN_APP = /electron|airi/i

function sameSong(a: { title: string, artist: string }, b: { title: string, artist: string }) {
  return a.title.toLowerCase() === b.title.toLowerCase() && a.artist.toLowerCase() === b.artist.toLowerCase()
}

/**
 * One check of what plays. `sinceLastCheckMs` is the time since the check before.
 * Returns the song that plays on, and the song that ended, if one did.
 */
export function listenStep(listening: Listening | undefined, now: number, sinceLastCheckMs: number, song: NowPlaying | undefined) {
  const title = song?.title?.trim() ?? ''
  if (!song?.playing || !title || OWN_APP.test(song.app ?? '')) {
    if (listening && now - listening.lastPlayingAt > PAUSE_END_MS)
      return { listening: undefined, ended: listening }
    return { listening, ended: undefined }
  }
  const heard = { title, artist: song.artist?.trim() ?? '' }
  if (listening && sameSong(listening, heard)) {
    const heardMs = listening.heardMs + Math.min(now - listening.lastPlayingAt, sinceLastCheckMs)
    return { listening: { ...listening, heardMs, lastPlayingAt: now }, ended: undefined }
  }
  return { listening: { ...heard, heardMs: 0, lastPlayingAt: now }, ended: listening }
}

/** Whether a song that ended counts as a play. */
export function countsAsPlay(listening: Listening) {
  return listening.heardMs >= MIN_LISTEN_MS && listening.heardMs <= MAX_SONG_MS
}

/** The diary with one more play of the song. */
export function recordPlay(diary: SongDiary, song: { title: string, artist: string }, at: Date): SongDiary {
  const time = formatISO(at)
  const keepAfter = subDays(at, RECENT_DAYS)
  const known = diary.songs.find(entry => sameSong(entry, song))
  const entry: SongEntry = known
    ? { ...known, plays: known.plays + 1, lastHeard: time, recent: [...known.recent.filter(play => isAfter(parseISO(play), keepAfter)), time] }
    : { title: song.title, artist: song.artist, plays: 1, firstHeard: time, lastHeard: time, recent: [time] }
  return { songs: [...diary.songs.filter(other => other !== known), entry] }
}

function songLabel(entry: SongEntry) {
  const title = entry.title.length > TITLE_LENGTH ? `${entry.title.slice(0, TITLE_LENGTH)}...` : entry.title
  return `"${title}"${entry.artist ? ` by ${entry.artist}` : ''}`
}

function times(count: number) {
  return count === 1 ? 'once' : `${count} times`
}

/** The diary as a short hidden note for her messages, or an empty text when it has no songs. */
export function diarySummary(diary: SongDiary, now: Date) {
  if (!diary.songs.length)
    return ''
  const weekStart = subDays(now, 7)
  const week = diary.songs
    .map(entry => ({ entry, count: entry.recent.filter(play => isAfter(parseISO(play), weekStart)).length }))
    .filter(item => item.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, LIST_SIZE.week)
  const ever = [...diary.songs]
    .filter(entry => !week.some(item => item.entry === entry))
    .sort((a, b) => b.plays - a.plays)
    .slice(0, LIST_SIZE.ever)
  const last = [...diary.songs]
    .sort((a, b) => parseISO(b.lastHeard).getTime() - parseISO(a.lastHeard).getTime())
    .slice(0, LIST_SIZE.last)
  const lines = ['Your song diary: the songs the owner played on the PC.']
  if (week.length)
    lines.push(`- Most played in the last 7 days: ${week.map(item => `${songLabel(item.entry)} (${times(item.count)})`).join(', ')}.`)
  if (ever.length)
    lines.push(`- Most played of all time: ${ever.map(entry => `${songLabel(entry)} (${times(entry.plays)})`).join(', ')}.`)
  lines.push(`- Last played: ${last.map(entry => `${songLabel(entry)} (${formatDistanceStrict(parseISO(entry.lastHeard), now, { addSuffix: true })})`).join(', ')}.`)
  return lines.join('\n')
}
