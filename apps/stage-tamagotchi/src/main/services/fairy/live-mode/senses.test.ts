import { describe, expect, it } from 'vitest'

import { freshSenses, GLANCE_MS, greyFingerprint, isPrivate, MIN_LOOK_GAP_MS, nextLook, screenChange, SETTLE_MS } from './senses'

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
})
