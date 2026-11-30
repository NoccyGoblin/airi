import type { BrowserWindow, IgnoreMouseEventsOptions } from 'electron'

import { useLogg } from '@guiiai/logg'
import { BrowserWindow as Windows } from 'electron'

/**
 * FAIRY: click-through for AIRI's windows, with game mode.
 *
 * On Windows, `setIgnoreMouseEvents(true, { forward: true })` makes Electron install a system-wide low-level mouse
 * hook that runs on the main process thread. Every mouse move of every app then waits for the main process, so a busy
 * moment there shows up as mouse lag and stutter in a full-screen game. While a game is in front, the windows stay
 * click-through without the hook. Afterwards each window gets back what it asked for.
 */

const log = useLogg('fairy-game-mode').useGlobalConfig()
const requested = new WeakMap<BrowserWindow, { ignore: boolean, forward: boolean }>()
let gameMode = false

function apply(window: BrowserWindow) {
  const wanted = requested.get(window)
  if (!wanted || window.isDestroyed())
    return
  if (wanted.ignore && wanted.forward && !gameMode)
    window.setIgnoreMouseEvents(true, { forward: true })
  else
    window.setIgnoreMouseEvents(wanted.ignore)
}

/** Sets click-through like `BrowserWindow.setIgnoreMouseEvents`, but without the mouse hook during game mode. */
export function setMouseThrough(window: BrowserWindow, ignore: boolean, options?: IgnoreMouseEventsOptions) {
  requested.set(window, { ignore, forward: !!options?.forward })
  apply(window)
}

/** A main process stall longer than this during a game is logged, so lag in a game can be traced. */
const STALL_MS = 150
const WATCH_MS = 100
let watchdog: ReturnType<typeof setInterval> | undefined

/** Whether a game or another full-screen app is in front now. */
export function isGameMode() {
  return gameMode
}

/** Turns game mode on or off for every window. */
export function setMouseThroughGameMode(on: boolean) {
  if (gameMode === on)
    return
  gameMode = on
  for (const window of Windows.getAllWindows())
    apply(window)
  clearInterval(watchdog)
  watchdog = undefined
  if (on) {
    let last = performance.now()
    watchdog = setInterval(() => {
      const now = performance.now()
      const late = now - last - WATCH_MS
      last = now
      if (late > STALL_MS)
        log.warn(`the main process was busy for ${Math.round(late)} ms during a game`)
    }, WATCH_MS)
  }
}
