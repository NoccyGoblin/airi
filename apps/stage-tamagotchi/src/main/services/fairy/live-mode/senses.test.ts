import { describe, expect, it } from 'vitest'

import { freshSenses, GLANCE_MS, greyFingerprint, isIgnoredApp, isPrivate, MIN_LOOK_GAP_MS, nextLook, screenChange, SETTLE_MS } from './senses'

const video = { app: 'firefox', title: 'Cute cats - YouTube' }

/** Runs beats two seconds apart and returns the looks with their times. */
function run(steps: Array<{ sight: { app: string, title: string, song?: string }, change?: number }>, start = 100_000) {
  let state = freshSenses()
  const looks: Array<{ at: number, reason: string }> = []
  steps.forEach((step, index) => {
    const at = start + index * 2_000
    const result = nextLook(state, at, step.sight, step.change ?? 0)
    state = result.state
    if (result.look)
      looks.push({ at, reason: result.look })
  })
  return looks
}

describe('nextLook', () => {
  it('looks once a new app settles, not on every beat', () => {
    const looks = run(Array.from({ length: 5 }, () => ({ sight: video })))
    expect(looks).toHaveLength(1)
    expect(looks[0].reason).toContain('switched to firefox')
    expect(looks[0].at - 100_000).toBeGreaterThanOrEqual(SETTLE_MS)
  })

  it('looks when the window title changes, for example a new video', () => {
    const looks = run([
      ...Array.from({ length: 6 }, () => ({ sight: video })),
      ...Array.from({ length: 4 }, () => ({ sight: { app: 'firefox', title: 'Dog fails - YouTube' } })),
    ])
    expect(looks.map(look => look.reason)).toEqual([
      expect.stringContaining('switched to firefox'),
      'firefox now shows "Dog fails - YouTube".',
    ])
  })

  it('waits between looks while titles keep changing', () => {
    const looks = run(Array.from({ length: 10 }, (_, index) => ({ sight: { app: 'firefox', title: `Tab ${Math.floor(index / 2)}` } })))
    for (let index = 1; index < looks.length; index++)
      expect(looks[index].at - looks[index - 1].at).toBeGreaterThanOrEqual(MIN_LOOK_GAP_MS)
  })

  it('looks when the song changes, but not when the music only stops', () => {
    const looks = run([
      ...Array.from({ length: 6 }, () => ({ sight: { ...video, song: '' } })),
      ...Array.from({ length: 5 }, () => ({ sight: { ...video, song: '"Song" by Artist (Spotify)' } })),
      ...Array.from({ length: 5 }, () => ({ sight: { ...video, song: '' } })),
    ])
    expect(looks.map(look => look.reason)).toEqual([
      expect.stringContaining('switched to firefox'),
      'The music changed: now playing "Song" by Artist (Spotify).',
    ])
  })

  it('glances while things move, but not at a still screen', () => {
    const beats = Math.ceil(GLANCE_MS / 2_000) + 4
    const moving = run(Array.from({ length: beats }, () => ({ sight: video, change: 3 })))
    expect(moving.at(-1)?.reason).toBe('A glance at what is happening now.')
    const still = run(Array.from({ length: beats }, () => ({ sight: video, change: 0 })))
    expect(still).toHaveLength(1)
  })
})

describe('nextLook when the owner is stuck', () => {
  const sheet = { app: 'EXCEL', title: 'Book1 - Excel' }
  const stuck = { afterMs: 6 * 60_000, stillMs: 4 * 60_000, repeatMs: 10 * 60_000 }

  /** Runs beats two seconds apart for some minutes and returns the minutes of the stuck looks. */
  function stuckLooks(steps: Array<{ minutes: number, change: number, away?: boolean }>) {
    let state = freshSenses()
    let at = 100_000
    const looks: number[] = []
    for (const step of steps) {
      const end = at + step.minutes * 60_000
      if (step.away) {
        at = end
        continue
      }
      for (; at < end; at += 2_000) {
        const result = nextLook(state, at, sheet, step.change, stuck)
        state = result.state
        if (result.look?.includes('hardly changed'))
          looks.push(Math.round((at - 100_000) / 60_000))
      }
    }
    return looks
  }

  it('looks after a long time on one window with a still screen, then waits', () => {
    expect(stuckLooks([{ minutes: 20, change: 0 }])).toEqual([6, 16])
  })

  it('does not look while the screen moves', () => {
    expect(stuckLooks([{ minutes: 20, change: 5 }])).toEqual([])
  })

  it('starts again after the owner was away', () => {
    expect(stuckLooks([{ minutes: 5, change: 0 }, { minutes: 30, change: 0, away: true }, { minutes: 5, change: 0 }])).toEqual([])
  })

  it('tells how long the owner has been there', () => {
    let state = freshSenses()
    let look: string | undefined
    for (let at = 100_000; !look; at += 2_000) {
      const result = nextLook(state, at, sheet, 0, stuck)
      state = result.state
      look = result.look?.includes('hardly changed') ? result.look : undefined
    }
    expect(look).toBe('The owner has been on EXCEL for 6 minutes, and the screen has hardly changed for 6 minutes. They can be stuck, or deep in focus.')
  })
})

describe('screen helpers', () => {
  it('measures a change of the grey copy', () => {
    const black = greyFingerprint(new Uint8Array([0, 0, 0, 255, 0, 0, 0, 255]))
    const white = greyFingerprint(new Uint8Array([255, 255, 255, 255, 255, 255, 255, 255]))
    expect(screenChange(black, white)).toBe(255)
    expect(screenChange(black, black)).toBe(0)
    expect(screenChange(undefined, white)).toBe(0)
  })

  it('keeps password managers and private windows out', () => {
    expect(isPrivate({ name: 'KeePassXC', title: 'Passwords' })).toBe(true)
    expect(isPrivate({ name: 'firefox', title: 'Mozilla Firefox Private Browsing' })).toBe(true)
    expect(isPrivate({ name: 'firefox', title: 'Cute cats - YouTube' })).toBe(false)
  })

  it('skips the apps that the owner told live mode to ignore', () => {
    expect(isIgnoredApp('Discord', ['discord'])).toBe(true)
    expect(isIgnoredApp('Discord', [' Discord.exe '])).toBe(true)
    expect(isIgnoredApp('firefox', ['discord'])).toBe(false)
    expect(isIgnoredApp('Discord', [])).toBe(false)
  })
})
