import { describe, expect, it } from 'vitest'

import { describeSong } from './now-playing'

describe('describeSong', () => {
  it('names the song, the artist, and the app', () => {
    expect(describeSong({ app: 'Spotify.exe', title: 'Blinding Lights', artist: 'The Weeknd', playing: true })).toBe('"Blinding Lights" by The Weeknd (Spotify)')
    expect(describeSong({ app: 'SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify', title: 'Song', playing: true })).toBe('"Song" (Spotify)')
  })

  it('leaves out an app that is only a hex id', () => {
    expect(describeSong({ app: '308046B0AF4A39CB', title: 'Lofi beats', artist: 'Lofi Girl', playing: true })).toBe('"Lofi beats" by Lofi Girl')
  })

  it('is empty when nothing plays', () => {
    expect(describeSong({ app: 'Spotify.exe', title: 'Song', playing: false })).toBe('')
    expect(describeSong(undefined)).toBe('')
  })
})
