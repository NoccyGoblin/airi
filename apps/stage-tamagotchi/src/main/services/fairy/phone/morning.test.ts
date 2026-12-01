import { describe, expect, it, vi } from 'vitest'

vi.mock('@guiiai/logg', () => ({ useLogg: () => ({ useGlobalConfig: () => ({ warn: vi.fn() }) }) }))

describe('morning message', async () => {
  const { morningNotice, roughCoordinate, weatherWords } = await import('./morning')

  it('rounds the location to about 10 km', () => {
    expect(roughCoordinate(52.37403)).toBe(52.4)
    expect(roughCoordinate(-0.12345)).toBe(-0.1)
  })

  it('names the weather codes', () => {
    expect(weatherWords(0)).toBe('clear sky')
    expect(weatherWords(61)).toBe('rain')
    expect(weatherWords(95)).toBe('thunderstorm')
  })

  it('gives her the time and the weather', () => {
    const text = morningNotice(new Date(2026, 11, 1, 7, 42), { now: 8.6, code: 61, low: 6.2, high: 11.8, rainChance: 80 })
    expect(text).toContain('Tuesday 1 December, 07:42')
    expect(text).toContain('9°C and rain now, 6 to 12°C today, 80% chance of rain')
  })

  it('works without the weather', () => {
    expect(morningNotice(new Date(2026, 11, 1, 7, 42), undefined)).not.toContain('weather')
  })
})
