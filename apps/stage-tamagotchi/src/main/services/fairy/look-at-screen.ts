import type { createContext } from '@moeru/eventa/adapters/electron/main'
import type { Display } from 'electron'

import type { LookAtScreenResult } from '../../../shared/eventa'

import { setTimeout as sleep } from 'node:timers/promises'

import { defineInvokeHandler } from '@moeru/eventa'
import { BrowserWindow, screen } from 'electron'

import { electronLookAtScreen } from '../../../shared/eventa'
import { PowerShellHost } from './pc-actions/powershell-host'
import { captureJpegScript, jpegSize } from './screen-capture'

/**
 * The longest side of the screenshot. 1600 keeps normal text readable for a local vision model, and needs about a third
 * fewer image tokens than full HD, so the read is faster.
 */
const MAX_SIDE = 1600
/** Windows needs a moment before a window that turned on content protection disappears from captures. */
const HIDE_DELAY_MS = 120
/** While live mode runs, AIRI's windows stay out of every capture, so frequent captures do not make them flicker. */
let keepWindowsOutOfCaptures = false

/**
 * "Look at my screen": takes ONE screenshot of the display under `window`, only when the renderer asks.
 *
 * Privacy: the image stays in memory and goes back to the renderer, which attaches it to the next chat message for the
 * local models. Nothing is saved to disk here. Only live mode (./live-mode.ts), which the owner turns on, captures on a timer.
 *
 * AIRI's own windows (the fairy, the chat) are hidden from the capture with content protection while it runs, so they do
 * not cover what the user wants to show.
 */
export async function lookAtScreen(window: BrowserWindow): Promise<LookAtScreenResult> {
  const { width, height, ...shot } = await captureWithoutAiri(screen.getDisplayMatching(window.getBounds()))
  return shot
}

/**
 * One screenshot of `display` with AIRI's windows hidden, and the size of the image in pixels.
 *
 * Use when:
 * - A position in the image must map back to the screen, for example for a click
 *
 * The windows of the apps in `hide` are black, for example the apps that live mode never looks at.
 */
export async function captureWithoutAiri(display: Display, hide: readonly string[] = []): Promise<LookAtScreenResult & { width: number, height: number }> {
  if (keepWindowsOutOfCaptures)
    return await captureDisplayOf(display, hide)

  const ownWindows = BrowserWindow.getAllWindows().filter(w => !w.isDestroyed())
  for (const w of ownWindows)
    w.setContentProtection(true)

  try {
    await sleep(HIDE_DELAY_MS)
    return await captureDisplayOf(display, hide)
  }
  finally {
    for (const w of ownWindows) {
      if (!w.isDestroyed())
        w.setContentProtection(keepWindowsOutOfCaptures)
    }
  }
}

/**
 * Keeps AIRI's windows out of captures until called with `false`.
 *
 * Use when:
 * - Live mode captures the screen every second
 */
/** Whether live mode keeps AIRI's windows out of captures now. */
export function windowsKeptOutOfCaptures() {
  return keepWindowsOutOfCaptures
}

export function setWindowsOutOfCaptures(on: boolean) {
  keepWindowsOutOfCaptures = on
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed())
      w.setContentProtection(on)
  }
}

/** One screenshot of the display under `window`, as it is. AIRI's windows are in it unless they are protected. */
export async function captureDisplay(window: BrowserWindow): Promise<LookAtScreenResult> {
  const { width, height, ...shot } = await captureDisplayOf(screen.getDisplayMatching(window.getBounds()))
  return shot
}

/** Captures run in their own PowerShell, so they never block the main process. See ./screen-capture.ts. */
const captureShell = new PowerShellHost()

async function captureDisplayOf(display: Display, hide: readonly string[] = []): Promise<LookAtScreenResult & { width: number, height: number }> {
  const area = screen.dipToScreenRect(null, display.bounds)
  const data = (await captureShell.run(captureJpegScript(area, MAX_SIDE, 85, hide))).trim()
  if (!data)
    throw new Error('Could not capture the screen.')
  return { mimeType: 'image/jpeg', data, ...jpegSize(area, MAX_SIDE) }
}

export function createLookAtScreenService(params: {
  context: ReturnType<typeof createContext>['context']
  window: BrowserWindow
}): void {
  defineInvokeHandler(params.context, electronLookAtScreen, () => lookAtScreen(params.window))
}
