import { describe, expect, it } from 'vitest'

import { isWatching, nextLookIn, videoTitle } from './watch'

describe('videoTitle', () => {
  it('takes the video title out of the browser window title', () => {
    expect(videoTitle('Cute cat compilation - YouTube — Mozilla Firefox')).toBe('Cute cat compilation')
    expect(videoTitle('(3) Lofi beats - YouTube - Google Chrome')).toBe('Lofi beats')
  })
})

describe('isWatching', () => {
  const front = { name: 'firefox', title: 'Cute cat compilation - YouTube — Mozilla Firefox' }

  it('counts a YouTube tab in front whose browser plays sound', () => {
    expect(isWatching(front, [{ name: 'firefox', pid: 1, peak: 0.2 }])).toBe(true)
  })

  it('does not count a paused video, another site, or another app', () => {
    expect(isWatching(front, [])).toBe(false)
    expect(isWatching({ name: 'firefox', title: 'News - Mozilla Firefox' }, [{ name: 'firefox', pid: 1, peak: 0.2 }])).toBe(false)
    expect(isWatching({ name: 'spotify', title: 'YouTube music' }, [{ name: 'spotify', pid: 1, peak: 0.2 }])).toBe(false)
    expect(isWatching(front, [{ name: 'spotify', pid: 2, peak: 0.2 }])).toBe(false)
  })
})

describe('nextLookIn', () => {
  it('stays between the limits', () => {
    expect(nextLookIn(120_000, 180_000, () => 0)).toBe(120_000)
    expect(nextLookIn(120_000, 180_000, () => 1)).toBe(180_000)
  })
})
