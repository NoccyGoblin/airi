/**
 * FAIRY: her senses in live mode. They run on the PC every two seconds and cost nothing: which app is in front, its
 * window title, the song that plays, and how much a tiny grey copy of the screen changed. From that they decide when
 * she takes a real look. Her thinking (renderer/bridges/live-mode.ts) then decides whether she says something.
 */

/** A real look waits this long after a change, so a page that loads or a quick Alt+Tab settles first. */
export const SETTLE_MS = 2_500
/** At most one look in this time, also when much happens. */
export const MIN_LOOK_GAP_MS = 8_000
/** While things move on screen, she glances again after this long. A still screen gets no glance. */
export const GLANCE_MS = 60_000
/** Mean grey change of the tiny screen copy, 0 to 255. Above it, the screen changed a lot at once. */
const BIG_CHANGE = 30
/** The summed change since the last look that makes a glance worth it. */
const GLANCE_CHANGE = 40
/** A beat with at least this change moves the screen. Typing hardly changes the tiny grey copy, scrolling does. */
const MOVE_CHANGE = 4
/** A longer gap between beats means she did not watch: the owner was away, in a game, or in a private window. */
const BEAT_GAP_MS = 15_000

/**
 * When the owner stays on one window with a still screen, she looks to see whether they are stuck. `afterMs` is the
 * time on the window, `stillMs` the time without a move, and `repeatMs` the least time between two such looks.
 */
export interface StuckSettings {
  afterMs: number
  stillMs: number
  repeatMs: number
}

export const DEFAULT_STUCK: StuckSettings = { afterMs: 20 * 60_000, stillMs: 10 * 60_000, repeatMs: 30 * 60_000 }

/** Apps whose screens she never looks at: password managers. */
const PRIVATE_APPS = new Set(['keepass', 'keepassxc', 'bitwarden', '1password', 'lastpass', 'dashlane', 'enpass', 'nordpass'])
/** Private browser windows. */
const PRIVATE_TITLE = /InPrivate|Private Browsing|Incognito|Privénavigatie|Navigation privée/i

export function isPrivate(front: { name: string, title: string }) {
  return PRIVATE_APPS.has(front.name.toLowerCase()) || PRIVATE_TITLE.test(front.title)
}

/**
 * Whether the owner told live mode to skip this app. Names are process names in any case, with or without ".exe".
 *
 * @example
 * isIgnoredApp('Discord', ['discord']) // => true
 */
export function isIgnoredApp(name: string, ignored: readonly string[]) {
  const app = name.toLowerCase()
  return ignored.some(entry => entry.trim().toLowerCase().replace(/\.exe$/, '') === app)
}

/** A tiny grey copy of a BGRA screenshot. */
export function greyFingerprint(bgra: Uint8Array) {
  const grey = new Uint8Array(Math.floor(bgra.length / 4))
  for (let index = 0; index < grey.length; index++)
    grey[index] = (bgra[index * 4] + bgra[index * 4 + 1] + bgra[index * 4 + 2]) / 3
  return grey
}

/** How much the screen changed between two grey copies, as the mean change of a pixel from 0 to 255. */
export function screenChange(before: Uint8Array | undefined, after: Uint8Array) {
  if (!before || before.length !== after.length || !after.length)
    return 0
  let sum = 0
  for (let index = 0; index < after.length; index++)
    sum += Math.abs(after[index] - before[index])
  return sum / after.length
}

export interface SenseState {
  app: string
  title: string
  /** The song that plays, as `describeSong` gives it, or empty. */
  song: string
  lastLookAt: number
  /** The summed screen change since the last look. */
  changeSinceLook: number
  /** A change that waits to settle before she looks. */
  pending?: { reason: string, at: number }
  /** Since when the owner is on this window. */
  windowSince: number
  /** Since when the screen did not move. */
  stillSince: number
  lastBeatAt: number
  lastStuckLookAt: number
}

export function freshSenses(): SenseState {
  return { app: '', title: '', song: '', lastLookAt: 0, changeSinceLook: 0, windowSince: 0, stillSince: 0, lastBeatAt: 0, lastStuckLookAt: Number.NEGATIVE_INFINITY }
}

function minutes(ms: number) {
  return Math.round(ms / 60_000)
}

/**
 * One beat of her senses. Returns the next state, and a reason when she takes a look now.
 *
 * @example
 * nextLook(freshSenses(), 10_000, { app: 'firefox', title: 'News', song: '' }, 0) // a pending look, no look yet
 */
export function nextLook(state: SenseState, now: number, sight: { app: string, title: string, song?: string }, change: number, stuck: StuckSettings = DEFAULT_STUCK): { state: SenseState, look?: string } {
  const next: SenseState = { ...state, changeSinceLook: state.changeSinceLook + change, lastBeatAt: now }
  // After a gap she did not see what the owner did, so the times on the window start again.
  const gap = now - state.lastBeatAt > BEAT_GAP_MS
  if (gap || sight.app !== state.app || (sight.title !== state.title && sight.title))
    next.windowSince = now
  if (gap || change >= MOVE_CHANGE)
    next.stillSince = now
  if (sight.app !== state.app) {
    next.pending = { reason: `The owner switched to ${sight.app}${sight.title ? ` ("${sight.title}")` : ''}.`, at: now }
  }
  else if (sight.title !== state.title && sight.title) {
    next.pending = { reason: `${sight.app} now shows "${sight.title}".`, at: now }
  }
  else if (sight.song && sight.song !== state.song) {
    next.pending = { reason: `The music changed: now playing ${sight.song}.`, at: now }
  }
  else if (change >= BIG_CHANGE && !next.pending) {
    next.pending = { reason: 'The screen changed a lot.', at: now }
  }
  next.app = sight.app
  next.title = sight.title
  // A beat without a song reading keeps the last one.
  if (sight.song !== undefined)
    next.song = sight.song

  const canLook = now - state.lastLookAt >= MIN_LOOK_GAP_MS
  let look: string | undefined
  if (next.pending && canLook && now - next.pending.at >= SETTLE_MS) {
    look = next.pending.reason
  }
  else if (!next.pending && canLook && now - state.lastLookAt >= GLANCE_MS && next.changeSinceLook >= GLANCE_CHANGE) {
    look = 'A glance at what is happening now.'
  }
  else if (!next.pending && canLook && now - next.windowSince >= stuck.afterMs && now - next.stillSince >= stuck.stillMs && now - state.lastStuckLookAt >= stuck.repeatMs) {
    look = `The owner has been on ${sight.app} for ${minutes(now - next.windowSince)} minutes, and the screen has hardly changed for ${minutes(now - next.stillSince)} minutes. They can be stuck, or deep in focus.`
    next.lastStuckLookAt = now
  }
  if (look) {
    next.pending = undefined
    next.lastLookAt = now
    next.changeSinceLook = 0
  }
  return { state: next, look }
}
