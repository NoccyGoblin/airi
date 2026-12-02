import { describe, expect, it } from 'vitest'

import { DEFAULT_WELLBEING, freshStreak, isCodingApp, isLateHour, nextStreak } from './plan'

describe('isLateHour', () => {
  it('counts the night across midnight', () => {
    expect([22, 23, 0, 5, 6].map(hour => isLateHour(hour, DEFAULT_WELLBEING))).toEqual([false, true, true, true, false])
  })

  it('also works for a night inside one day', () => {
    expect([0, 1, 4].map(hour => isLateHour(hour, { lateFrom: 1, lateUntil: 4 }))).toEqual([false, true, false])
  })
})

describe('nextStreak', () => {
  const STEP = 30_000
  interface Sight { coding: boolean, idleSeconds: number }
  /** The same sight for some minutes of checks. */
  function minutes(sight: Sight, count: number): Sight[] {
    const sights: Sight[] = []
    for (let index = 0; index < 2 * count; index++)
      sights.push(sight)
    return sights
  }
  /** Runs checks every 30 seconds and returns the minutes at which a note came. */
  function run(sights: Sight[]) {
    let streak = freshStreak()
    const notes: number[] = []
    sights.forEach((sight, index) => {
      const result = nextStreak(streak, (index + 1) * STEP, STEP, sight, DEFAULT_WELLBEING)
      streak = result.streak
      if (result.noteHours)
        notes.push((index + 1) * STEP / 60_000)
    })
    return notes
  }
  const coding: Sight = { coding: true, idleSeconds: 5 }

  it('leaves a note after 90 minutes of coding, then every hour', () => {
    expect(run(minutes(coding, 160))).toEqual([90, 150])
  })

  it('starts again after a break', () => {
    const away: Sight = { coding: false, idleSeconds: 11 * 60 }
    expect(run([...minutes(coding, 80), away, ...minutes(coding, 80)])).toEqual([])
  })

  it('does not count other apps, and starts again after a long time in them', () => {
    const browsing: Sight = { coding: false, idleSeconds: 5 }
    expect(run([...minutes(coding, 60), ...minutes(browsing, 15), ...minutes(coding, 60)])).toEqual([])
    expect(run([...minutes(coding, 60), ...minutes(browsing, 5), ...minutes(coding, 31)])).toEqual([95])
  })
})

describe('isCodingApp', () => {
  it('knows editors, terminals, and the Claude app', () => {
    expect(['Code', 'WindowsTerminal', 'claude', 'firefox'].map(isCodingApp)).toEqual([true, true, true, false])
  })
})
