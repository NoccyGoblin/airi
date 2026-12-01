import type { createContext } from '@moeru/eventa/adapters/electron/main'
import type { BrowserWindow } from 'electron'

import type { FrontWindow } from '../front-window'

import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { useLogg } from '@guiiai/logg'
import { errorMessageFrom } from '@moeru/std'
import { screen } from 'electron'
import { boolean, object, optional, parse } from 'valibot'

import { electronWatchTogetherNotice } from '../../../../shared/eventa'
import { METER_SCRIPT, parsePeaks } from '../desktop-life/audio-meter'
import { readFrontWindow } from '../front-window'
import { captureWithoutAiri } from '../look-at-screen'
import { FAIRY_DATA_DIR } from '../memory-files'
import { registerMode } from '../modes'
import { PowerShellHost } from '../pc-actions/powershell-host'
import { isWatching, nextLookIn, videoTitle } from './watch'

/**
 * FAIRY: watch together. While a YouTube video plays in the browser in front, she looks at it every two to three
 * minutes and can react, as a friend on the couch would. Each look is one screenshot that goes to her chat as a
 * notice (renderer/bridges/watch-together.ts). Live mode, when it is on, watches by itself instead.
 */

const log = useLogg('fairy-watch-together').useGlobalConfig()
const SETTINGS_FILE = join(FAIRY_DATA_DIR, 'watch-together.json')
const settingsSchema = object({ enabled: optional(boolean(), true) })

const CHECK_MS = 20_000
const LOOK_MIN_MS = 2 * 60_000
const LOOK_MAX_MS = 3 * 60_000

export function createWatchTogetherService(params: { context: ReturnType<typeof createContext>['context'], window: BrowserWindow }) {
  const shell = new PowerShellHost()
  let enabled = true
  /** The video she watches now, and when she looks next. */
  let watching: { title: string, nextAt: number } | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false

  async function look(app: FrontWindow, title: string) {
    const box = screen.screenToDipRect(null, { x: app.x, y: app.y, width: Math.max(1, app.width), height: Math.max(1, app.height) })
    const shot = await captureWithoutAiri(screen.getDisplayMatching(box))
    const text = `Watching together: the owner is watching a YouTube video${title ? `, "${title}"` : ''}. The image shows it right now. You can react to it briefly, or stay quiet.`
    params.context.emit(electronWatchTogetherNotice, { text, mimeType: shot.mimeType, data: shot.data })
    log.log(`looked at the video "${title}"`)
  }

  async function tick() {
    if (!enabled || params.window.isDestroyed()) {
      watching = undefined
      return
    }
    const app = await readFrontWindow(shell)
    // The sound check runs only while a YouTube tab is in front.
    const levels = app && /YouTube/i.test(app.title) ? parsePeaks(await shell.run(METER_SCRIPT).catch(() => '')) : []
    if (!app || !isWatching(app, levels)) {
      watching = undefined
      return
    }
    const now = Date.now()
    const title = videoTitle(app.title)
    // A new video: she watches a bit before she says something.
    if (watching?.title !== title) {
      watching = { title, nextAt: now + nextLookIn(LOOK_MIN_MS, LOOK_MAX_MS) }
      log.log(`the owner watches "${title}"`)
      return
    }
    if (now < watching.nextAt)
      return
    watching.nextAt = now + nextLookIn(LOOK_MIN_MS, LOOK_MAX_MS)
    await look(app, title)
  }

  function loop() {
    if (stopped)
      return
    void tick()
      .catch(error => log.warn(`watch together check failed: ${errorMessageFrom(error)}`))
      .finally(() => {
        if (!stopped)
          timer = setTimeout(loop, CHECK_MS)
      })
  }

  async function save() {
    await mkdir(FAIRY_DATA_DIR, { recursive: true })
    await writeFile(SETTINGS_FILE, `${JSON.stringify({ enabled }, null, 2)}\n`)
  }

  const unregister = registerMode('watchTogether', {
    get: () => enabled,
    set: async (on) => {
      if (on === enabled)
        return
      enabled = on
      watching = undefined
      await save().catch(error => log.warn(`could not save watch together: ${errorMessageFrom(error)}`))
    },
  })

  void (async () => {
    if (existsSync(SETTINGS_FILE))
      enabled = parse(settingsSchema, JSON.parse(await readFile(SETTINGS_FILE, 'utf8'))).enabled
  })()
    .catch(error => log.warn(`could not read watch together: ${errorMessageFrom(error)}`))
    .finally(loop)

  return () => {
    unregister()
    stopped = true
    clearTimeout(timer)
    shell.stop()
  }
}
