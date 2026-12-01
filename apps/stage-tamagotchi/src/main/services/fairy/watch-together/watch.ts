import type { AppLevel } from '../desktop-life/audio-meter'
import type { FrontWindow } from '../front-window'

/** FAIRY: when the owner counts as watching a video with her, and what the video is called. */

/** Browsers by process name. YouTube plays in one of them. */
const BROWSERS = new Set(['chrome', 'msedge', 'firefox', 'brave', 'opera', 'vivaldi'])
/** A browser that plays louder than this plays the video. Lower peaks are noise or a silent page. */
const PLAYING_LEVEL = 0.01

/** The video title from a browser window title such as "Title - YouTube — Mozilla Firefox". */
export function videoTitle(windowTitle: string) {
  const index = windowTitle.search(/ [-–—] YouTube/i)
  const title = (index >= 0 ? windowTitle.slice(0, index) : windowTitle).replace(/^\(\d+\)\s*/, '').trim()
  return title.slice(0, 200)
}

/** Whether a YouTube video plays in the browser in front. The sound must come from that browser, so a paused video does not count. */
export function isWatching(front: Pick<FrontWindow, 'name' | 'title'> | undefined, levels: readonly AppLevel[]) {
  if (!front)
    return false
  const name = front.name.toLowerCase()
  if (!BROWSERS.has(name) || !/YouTube/i.test(front.title))
    return false
  return levels.some(level => level.name.toLowerCase() === name && level.peak > PLAYING_LEVEL)
}

/** The time until her next look, between `min` and `max` milliseconds, so her comments do not come like a clock. */
export function nextLookIn(min: number, max: number, random = Math.random) {
  return Math.round(min + (max - min) * random())
}
