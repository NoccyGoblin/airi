import { describe, expect, it } from 'vitest'

import { commentGapMs, costUsd, eyesQuestion, fillEyesPrompt, NOTES_LENGTH, parseEyes } from './live-mode-eyes'

describe('parseEyes', () => {
  it('reads her answer, also inside a code fence', () => {
    expect(parseEyes('```json\n{"notes": "Watching a cat video.", "say": true, "why": "The cat fell off the sofa."}\n```')).toEqual({
      notes: 'Watching a cat video.',
      say: true,
      why: 'The cat fell off the sofa.',
    })
  })

  it('treats anything but true as staying quiet, and rejects broken answers', () => {
    expect(parseEyes('{"notes": "Reading mail.", "say": "maybe"}')?.say).toBe(false)
    expect(parseEyes('I think she should talk.')).toBeUndefined()
    expect(parseEyes('{"say": true}')).toBeUndefined()
  })

  it('keeps the notebook short', () => {
    expect(parseEyes(JSON.stringify({ notes: 'x'.repeat(5000), say: false }))?.notes).toHaveLength(NOTES_LENGTH)
  })
})

describe('her thinking prompt', () => {
  it('fills in her name and card', () => {
    expect(fillEyesPrompt('{name} is {character}. {name}!', 'Lumi', 'a fairy')).toBe('Lumi is a fairy. Lumi!')
  })

  it('tells her what happened and how the talk went', () => {
    const question = eyesQuestion({ reason: 'The owner switched to firefox.', app: 'firefox', title: 'News', time: '20:15', notes: '', unanswered: 2 })
    expect(question).toContain('The owner switched to firefox.')
    expect(question).toContain('2 of her comments in a row got no answer')
    expect(question).toContain('she just started watching')
  })

  it('tells her which song plays', () => {
    const question = eyesQuestion({ reason: 'The music changed.', app: 'spotify', title: '', nowPlaying: '"Song" by Artist (Spotify)', time: '20:15', notes: '', unanswered: 0 })
    expect(question).toContain('Music playing: "Song" by Artist (Spotify).')
  })
})

describe('commentGapMs', () => {
  it('gives the owner more room when they do not answer', () => {
    expect(commentGapMs(0)).toBeLessThan(commentGapMs(2))
    expect(commentGapMs(2)).toBeLessThan(commentGapMs(4))
  })
})

describe('costUsd', () => {
  it('prices a call per million tokens', () => {
    expect(costUsd({ inputTokens: 2_000, outputTokens: 100 }, { input: 0.1, output: 0.5 })).toBeCloseTo(0.00025)
  })

  it('prices cached tokens at a tenth and cache writes higher', () => {
    const prices = { input: 0.1, output: 0 }
    expect(costUsd({ cacheReadTokens: 20_000 }, prices)).toBeCloseTo(0.0002)
    expect(costUsd({ cacheWrite5mTokens: 1_000, cacheWrite1hTokens: 1_000 }, prices)).toBeCloseTo(0.000325)
  })
})
