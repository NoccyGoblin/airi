import type { createContext } from '@moeru/eventa/adapters/electron/main'
import type { BrowserWindow } from 'electron'

import type { SenseState } from './senses'

import process from 'node:process'

import { Buffer } from 'node:buffer'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, parse as parsePath } from 'node:path'

import { useLogg } from '@guiiai/logg'
import { defineInvokeHandler } from '@moeru/eventa'
import { errorMessageFrom } from '@moeru/std'
import { format } from 'date-fns'
import { powerMonitor, screen } from 'electron'
import { array, number, object, optional, parse, string } from 'valibot'

import { electronLiveModeLook, electronLiveModeScreenshot, electronLiveModeSetActive, electronLiveModeSpend } from '../../../../shared/eventa'
import { bubbleSay } from '../activity-bubble'
import { readFrontWindow } from '../front-window'
import { captureWithoutAiri, setWindowsOutOfCaptures } from '../look-at-screen'
import { FAIRY_DATA_DIR } from '../memory-files'
import { isGameMode } from '../mouse-through'
import { describeSong, readNowPlaying } from '../now-playing'
import { PowerShellHost } from '../pc-actions/powershell-host'
import { captureFramesScript, captureJpegScript } from '../screen-capture'
import { DEFAULT_STUCK, freshSenses, greyFingerprint, isIgnoredApp, isPrivate, nextLook, screenChange } from './senses'

/**
 * FAIRY: live mode in the main process. While she runs, her senses (./senses.ts) watch the screen every two
 * seconds for free, and when something happens she takes a real look: a screenshot that goes to the main window, where
 * she thinks about it and decides whether to say something (renderer/bridges/live-mode.ts). Screenshots stay in
 * memory and never go into the chat.
 *
 * - She does not watch during games, while the owner is away, on password managers, or in private browser windows.
 * - She never sees the apps in `ignoredApps` of `fairy-data/live-mode.json`, Discord by default. In front she does not
 *   look, and elsewhere on the screen their windows are black.
 * - A still screen gets no look, except when the owner stays on one window for long. Then she looks to see whether
 *   they are stuck.
 * - The camera button in the chat window pauses her until the next start.
 * - Each day has a spending limit, `fairy-data/live-mode.json`. At the limit she stops watching until the next day.
 */

const log = useLogg('fairy-live-mode').useGlobalConfig()
const SETTINGS_FILE = join(FAIRY_DATA_DIR, 'live-mode.json')
const EYES_FILE = join(FAIRY_DATA_DIR, 'live-mode-eyes.md')

const BEAT_MS = 2_000
/** The owner counts as away after this many seconds without mouse or keyboard. */
const AWAY_SECONDS = 180
/** The longest side of her real look. Smaller costs fewer tokens and still shows what happens. */
const LOOK_SIDE = 1024
const FINGERPRINT = { width: 32, height: 18 }
/** The song is read on every third beat, about every six seconds. */
const SONG_EVERY = 3

const settingsSchema = object({
  /** About one euro. */
  dailyLimitUsd: optional(number(), 1.1),
  /** The price of her model, Claude Haiku 5.5 by default, in US dollars per million tokens. */
  inputUsdPerMillion: optional(number(), 0.1),
  outputUsdPerMillion: optional(number(), 0.5),
  day: optional(string(), ''),
  spentUsd: optional(number(), 0),
  /** On one window this long with a still screen, she looks to see whether the owner is stuck. */
  stuckAfterMinutes: optional(number(), DEFAULT_STUCK.afterMs / 60_000),
  stuckStillMinutes: optional(number(), DEFAULT_STUCK.stillMs / 60_000),
  /** The least time between two such looks. */
  stuckRepeatMinutes: optional(number(), DEFAULT_STUCK.repeatMs / 60_000),
  /** Apps that she never sees, by process name. In front she does not look, and elsewhere on the screen they are black. */
  ignoredApps: optional(array(string()), ['discord']),
})
type Settings = ReturnType<typeof parse<typeof settingsSchema>>

/** The first version of her thinking prompt. The owner can change the file. `{name}` and `{character}` get filled in. */
const DEFAULT_EYES = `You are the inner thoughts of {name} while she watches the owner's screen with them, like a friend who sits next to them. You never talk to the owner here. You only think.

Who {name} is:
{character}

Keep a short notebook of what the owner is doing and what happened so far, in a few sentences, so {name} can follow along over time and remembers what she already saw and said.

Then think about whether this is the right moment for {name} to say something. It is when she has something worth saying: a real reaction, something funny, an opinion, a helpful thought, or because the owner just started something new. It is not when she would only describe the screen, repeat herself, or interrupt at a bad moment. Decide as {name} would.

Answer with JSON only, in this shape:
{"notes": "the updated notebook", "say": true or false, "why": "what she wants to react to, in one sentence"}
`

export function createLiveModeService(params: { context: ReturnType<typeof createContext>['context'], window: BrowserWindow }) {
  const shell = new PowerShellHost()
  const ownName = parsePath(process.execPath).name.toLowerCase()
  let settings: Settings = parse(settingsSchema, {})
  let active = false
  let senses: SenseState = freshSenses()
  let lastGrey: Uint8Array | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let toldLimit = ''
  let beats = 0
  let song = ''

  const loaded = (async () => {
    if (existsSync(SETTINGS_FILE))
      settings = parse(settingsSchema, JSON.parse(await readFile(SETTINGS_FILE, 'utf8')))
    // The file gets settings that came in a later version, so the owner can find and change them.
    await save()
    if (!existsSync(EYES_FILE)) {
      await mkdir(FAIRY_DATA_DIR, { recursive: true })
      await writeFile(EYES_FILE, DEFAULT_EYES)
    }
  })().catch(error => log.warn(`could not read live mode settings: ${errorMessageFrom(error)}`))

  async function save() {
    await mkdir(FAIRY_DATA_DIR, { recursive: true })
    await writeFile(SETTINGS_FILE, `${JSON.stringify(settings, null, 2)}\n`)
  }

  /** Today's spending. A new day starts at zero. */
  function today() {
    const day = format(new Date(), 'yyyy-MM-dd')
    if (settings.day !== day)
      settings = { ...settings, day, spentUsd: 0 }
    return settings
  }

  async function beat() {
    if (!active || params.window.isDestroyed() || isGameMode() || powerMonitor.getSystemIdleTime() >= AWAY_SECONDS)
      return
    const budget = today()
    if (budget.spentUsd >= budget.dailyLimitUsd) {
      if (toldLimit !== budget.day) {
        toldLimit = budget.day
        log.log(`live mode reached today's limit of $${budget.dailyLimitUsd}`)
        bubbleSay('I watched a lot today. I will rest my eyes until tomorrow.', 4000)
      }
      return
    }
    const front = await readFrontWindow(shell)
    if (!front?.name || front.name.toLowerCase() === ownName)
      return
    if (isPrivate(front) || isIgnoredApp(front.name, settings.ignoredApps)) {
      // A private or skipped window counts as another app, so she looks again when the owner comes back from it.
      senses = { ...senses, app: 'private', title: '', pending: undefined }
      return
    }

    const box = screen.screenToDipRect(null, { x: front.x, y: front.y, width: Math.max(1, front.width), height: Math.max(1, front.height) })
    const area = screen.dipToScreenRect(null, screen.getDisplayMatching(box).bounds)
    const tiny = (await shell.run(captureFramesScript(area, FINGERPRINT, 1, 0, settings.ignoredApps))).trim()
    const grey = greyFingerprint(new Uint8Array(Buffer.from(tiny, 'base64')))
    const change = screenChange(lastGrey, grey)
    lastGrey = grey

    const songThisBeat = beats++ % SONG_EVERY === 0 ? describeSong(await readNowPlaying(shell)) : undefined
    if (songThisBeat !== undefined)
      song = songThisBeat
    const stuck = { afterMs: settings.stuckAfterMinutes * 60_000, stillMs: settings.stuckStillMinutes * 60_000, repeatMs: settings.stuckRepeatMinutes * 60_000 }
    const result = nextLook(senses, Date.now(), { app: front.name, title: front.title.slice(0, 200), song: songThisBeat }, change, stuck)
    senses = result.state
    if (!result.look)
      return
    const data = (await shell.run(captureJpegScript(area, LOOK_SIDE, 80, settings.ignoredApps))).trim()
    if (!data)
      return
    const eyesPrompt = await readFile(EYES_FILE, 'utf8').catch(() => DEFAULT_EYES)
    params.context.emit(electronLiveModeLook, {
      reason: result.look,
      app: front.name,
      title: front.title.slice(0, 200),
      mimeType: 'image/jpeg',
      data,
      nowPlaying: song || undefined,
      eyesPrompt,
      prices: { input: settings.inputUsdPerMillion, output: settings.outputUsdPerMillion },
    })
  }

  function loop() {
    if (stopped || !active)
      return
    void beat()
      .catch(error => log.warn(`live mode beat failed: ${errorMessageFrom(error)}`))
      .finally(() => {
        if (!stopped && active)
          timer = setTimeout(loop, BEAT_MS)
      })
  }

  function setActive(on: boolean) {
    if (on === active)
      return
    active = on
    clearTimeout(timer)
    senses = freshSenses()
    lastGrey = undefined
    // Her own windows stay out of every capture while she watches, so they do not flicker on each look.
    setWindowsOutOfCaptures(on)
    log.log(on ? 'live mode on: watching the screen' : 'live mode off')
    // A pause from the chat window shows on her. Watching is the normal state, so it starts without a word.
    if (!on)
      bubbleSay('I closed my eyes for a bit. The camera button in the chat opens them again.', 3500)
    if (on)
      void loaded.then(loop)
  }

  defineInvokeHandler(params.context, electronLiveModeSetActive, ({ active: on }) => setActive(on))
  // A message of the owner gets a screenshot as well. It skips the same apps as her looks.
  defineInvokeHandler(params.context, electronLiveModeScreenshot, async () => {
    await loaded
    const front = await readFrontWindow(shell)
    if (front && (isPrivate(front) || isIgnoredApp(front.name, settings.ignoredApps)))
      return null
    const { width, height, ...shot } = await captureWithoutAiri(screen.getDisplayMatching(params.window.getBounds()), settings.ignoredApps)
    return shot
  })

  defineInvokeHandler(params.context, electronLiveModeSpend, async ({ usd }) => {
    const budget = today()
    settings = { ...budget, spentUsd: budget.spentUsd + Math.max(0, usd) }
    await save().catch(error => log.warn(`could not save live mode spending: ${errorMessageFrom(error)}`))
    return { spentUsd: settings.spentUsd, limitUsd: settings.dailyLimitUsd }
  })

  return () => {
    stopped = true
    clearTimeout(timer)
    shell.stop()
    if (active)
      setWindowsOutOfCaptures(false)
  }
}
