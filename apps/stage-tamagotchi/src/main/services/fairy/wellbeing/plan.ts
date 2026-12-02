/**
 * FAIRY: the small decisions of her care for the owner: whether it is late at night, and when a long coding stretch
 * earns a break note. See ./index.ts.
 */

export interface WellbeingSettings {
  /** Late night starts at this hour, 0 to 23. */
  lateFrom: number
  /** Late night ends at this hour, 0 to 23. */
  lateUntil: number
  /** The first break note comes after this many minutes of coding. */
  firstNoteMinutes: number
  /** Later notes come after this many more minutes. */
  noteEveryMinutes: number
  /** This long without mouse or keyboard counts as a break, and the stretch starts again. */
  breakMinutes: number
}

export const DEFAULT_WELLBEING: WellbeingSettings = {
  lateFrom: 23,
  lateUntil: 6,
  firstNoteMinutes: 90,
  noteEveryMinutes: 60,
  breakMinutes: 10,
}

/** Whether an hour is late at night. The night can wrap past midnight. */
export function isLateHour(hour: number, settings: Pick<WellbeingSettings, 'lateFrom' | 'lateUntil'>) {
  return settings.lateFrom > settings.lateUntil
    ? hour >= settings.lateFrom || hour < settings.lateUntil
    : hour >= settings.lateFrom && hour < settings.lateUntil
}

/** Apps the owner codes in: editors, terminals, and the Claude app. */
const CODING_APPS = new Set([
  'code',
  'cursor',
  'windsurf',
  'devenv',
  'idea64',
  'pycharm64',
  'webstorm64',
  'rider64',
  'clion64',
  'goland64',
  'phpstorm64',
  'studio64',
  'sublime_text',
  'notepad++',
  'windowsterminal',
  'powershell',
  'pwsh',
  'cmd',
  'claude',
  'githubdesktop',
])

export function isCodingApp(name: string) {
  return CODING_APPS.has(name.toLowerCase())
}

export interface CodingStreak {
  /** Coding time in this stretch, in milliseconds. */
  codingMs: number
  /** The coding time at the last note, or 0 before the first note. */
  notedAtMs: number
  /** When the owner last coded, in epoch milliseconds. */
  lastCodingAt: number
}

export function freshStreak(): CodingStreak {
  return { codingMs: 0, notedAtMs: 0, lastCodingAt: 0 }
}

/**
 * One check of the coding stretch, `stepMs` after the last one. A break, a long idle time or a long time in other
 * apps, starts the stretch again. Returns the next stretch, and the coded hours when a note is due.
 */
export function nextStreak(streak: CodingStreak, now: number, stepMs: number, sight: { coding: boolean, idleSeconds: number }, settings: WellbeingSettings): { streak: CodingStreak, noteHours?: number } {
  const breakMs = settings.breakMinutes * 60_000
  if (sight.idleSeconds * 1000 >= breakMs || (streak.lastCodingAt && !sight.coding && now - streak.lastCodingAt >= breakMs))
    return { streak: freshStreak() }
  if (!sight.coding)
    return { streak }
  const next = { ...streak, codingMs: streak.codingMs + stepMs, lastCodingAt: now }
  const due = next.notedAtMs
    ? next.codingMs - next.notedAtMs >= settings.noteEveryMinutes * 60_000
    : next.codingMs >= settings.firstNoteMinutes * 60_000
  if (!due)
    return { streak: next }
  return { streak: { ...next, notedAtMs: next.codingMs }, noteHours: Math.round(next.codingMs / 360_000) / 10 }
}
