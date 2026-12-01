/**
 * FAIRY: the small parts of her thinking in live mode: the question for each look, reading her answer, how long she
 * waits after comments that got no answer, and what a call cost. See ./live-mode.ts.
 */

export interface EyesVerdict {
  /** Her running notebook of what the owner does and what already happened. */
  notes: string
  /** Whether this is the right moment to say something. */
  say: boolean
  /** What she wants to react to. */
  why: string
}

/** The longest notebook she keeps. Older details fall out as she rewrites it. */
export const NOTES_LENGTH = 1200
/** The longest part of her card that goes into her thinking. */
const CHARACTER_LENGTH = 2500

/** Fills `{name}` and `{character}` into her thinking prompt. */
export function fillEyesPrompt(template: string, name: string, character: string) {
  return template.replaceAll('{name}', name).replaceAll('{character}', character.trim().slice(0, CHARACTER_LENGTH) || '(no description)')
}

/** The question that goes with one look. */
export function eyesQuestion(look: { reason: string, app: string, title: string, nowPlaying?: string, time: string, notes: string, lastComment?: string, unanswered: number }) {
  return [
    `What just happened: ${look.reason}`,
    `App in front: ${look.app}${look.title ? `, window title "${look.title}"` : ''}. Time: ${look.time}.`,
    ...(look.nowPlaying ? [`Music playing: ${look.nowPlaying}.`] : []),
    `Her last comment: ${look.lastComment ?? 'none yet in this session'}.${look.unanswered ? ` ${look.unanswered} of her comments in a row got no answer from the owner.` : ''}`,
    `Notebook so far: ${look.notes || '(empty, she just started watching)'}`,
    'The image is the owner\'s screen right now.',
  ].join('\n')
}

/** Reads her JSON answer. Text around the JSON, such as a code fence, is ignored. */
export function parseEyes(text: string): EyesVerdict | undefined {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start)
    return undefined
  try {
    const data = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>
    if (typeof data.notes !== 'string')
      return undefined
    return {
      notes: data.notes.trim().slice(0, NOTES_LENGTH),
      say: data.say === true,
      why: typeof data.why === 'string' ? data.why.trim().slice(0, 300) : '',
    }
  }
  catch {
    return undefined
  }
}

/**
 * The shortest time between two of her own comments. She decides herself when a moment is right, and this only keeps
 * her from talking over herself. When the owner does not answer, she gives them more room.
 */
export function commentGapMs(unanswered: number) {
  if (unanswered >= 4)
    return 10 * 60_000
  if (unanswered >= 2)
    return 3 * 60_000
  return 45_000
}

/** Claude's cache prices as parts of the input price: a read, a five-minute write, and a one-hour write. */
const CACHE_PRICE = { read: 0.1, write5m: 1.25, write1h: 2 }

/**
 * What a call cost in US dollars, from its token counts and the prices per million tokens. `inputTokens` are the
 * tokens at the full price. Cached tokens count at their own, lower or higher, price.
 */
export function costUsd(usage: { inputTokens?: number, outputTokens?: number, cacheReadTokens?: number, cacheWrite5mTokens?: number, cacheWrite1hTokens?: number }, prices: { input: number, output: number }) {
  const input = (usage.inputTokens ?? 0)
    + (usage.cacheReadTokens ?? 0) * CACHE_PRICE.read
    + (usage.cacheWrite5mTokens ?? 0) * CACHE_PRICE.write5m
    + (usage.cacheWrite1hTokens ?? 0) * CACHE_PRICE.write1h
  return (input * prices.input + (usage.outputTokens ?? 0) * prices.output) / 1_000_000
}
