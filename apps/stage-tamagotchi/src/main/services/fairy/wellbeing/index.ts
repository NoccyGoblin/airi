import type { createContext } from '@moeru/eventa/adapters/electron/main'

import type { WellbeingSettings } from './plan'

import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { useLogg } from '@guiiai/logg'
import { errorMessageFrom } from '@moeru/std'
import { powerMonitor } from 'electron'
import { number, object, optional, parse } from 'valibot'

import { electronHiddenContext } from '../../../../shared/eventa'
import { activeCharacterName, loadReactions, pickLine } from '../desktop-life/reactions'
import { readFrontWindow } from '../front-window'
import { FAIRY_DATA_DIR } from '../memory-files'
import { isGameMode } from '../mouse-through'
import { PowerShellHost } from '../pc-actions/powershell-host'
import { addStickyNote } from '../sticky-notes'
import { DEFAULT_WELLBEING, freshStreak, isCodingApp, isLateHour, nextStreak } from './plan'

/**
 * FAIRY: her care for the owner, two wishes of her own:
 *
 * - After a long coding stretch she leaves a sticky note that asks for a break.
 * - Late at night she gets sleepy: her messages get a sleepy mood (renderer/bridges/hidden-context.ts), and she dozes off
 *   now and then (desktop-life).
 *
 * The lines are in her reactions file, and the times in `fairy-data/wellbeing.json`.
 */

const log = useLogg('fairy-wellbeing').useGlobalConfig()
const SETTINGS_FILE = join(FAIRY_DATA_DIR, 'wellbeing.json')
const CHECK_MS = 30_000
/** The night mood goes out again this often, so a main window that started later gets it too. */
const MOOD_EVERY_CHECKS = 10

const settingsSchema = object({
  lateFrom: optional(number(), DEFAULT_WELLBEING.lateFrom),
  lateUntil: optional(number(), DEFAULT_WELLBEING.lateUntil),
  firstNoteMinutes: optional(number(), DEFAULT_WELLBEING.firstNoteMinutes),
  noteEveryMinutes: optional(number(), DEFAULT_WELLBEING.noteEveryMinutes),
  breakMinutes: optional(number(), DEFAULT_WELLBEING.breakMinutes),
})

let settings: WellbeingSettings = DEFAULT_WELLBEING

/** Whether it is late at night now, by the owner's settings. */
export function isLateNow() {
  return isLateHour(new Date().getHours(), settings)
}

export function createWellbeingService(params: { context: ReturnType<typeof createContext>['context'] }) {
  const shell = new PowerShellHost()
  let streak = freshStreak()
  let mood: string | undefined
  let checks = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false

  async function checkMood() {
    const reactions = await loadReactions()
    const text = isLateNow() ? (reactions.sleepyMood[0] ?? '') : ''
    if (text !== mood || checks % MOOD_EVERY_CHECKS === 0) {
      if (text !== mood)
        log.log(text ? 'it is late, so she gets sleepy' : 'it is not late any more')
      mood = text
      params.context.emit(electronHiddenContext, { contextId: 'fairy:night-mood', text })
    }
  }

  async function checkStreak() {
    // A game is not coding, and it is no break either.
    if (isGameMode())
      return
    const front = await readFrontWindow(shell)
    const sight = { coding: Boolean(front?.name && isCodingApp(front.name)), idleSeconds: powerMonitor.getSystemIdleTime() }
    const result = nextStreak(streak, Date.now(), CHECK_MS, sight, settings)
    streak = result.streak
    if (!result.noteHours)
      return
    const line = pickLine(await loadReactions(), 'breakNote')
    if (!line)
      return
    await addStickyNote(line.replaceAll('{hours}', String(result.noteHours)), activeCharacterName() || 'Your companion')
    log.log(`the owner coded for ${result.noteHours} hours, so she left a break note`)
  }

  async function check() {
    checks++
    await checkMood()
    await checkStreak()
  }

  function loop() {
    if (stopped)
      return
    void check()
      .catch(error => log.warn(`wellbeing check failed: ${errorMessageFrom(error)}`))
      .finally(() => {
        if (!stopped)
          timer = setTimeout(loop, CHECK_MS)
      })
  }

  void (async () => {
    if (existsSync(SETTINGS_FILE)) {
      settings = parse(settingsSchema, JSON.parse(await readFile(SETTINGS_FILE, 'utf8')))
    }
    else {
      await mkdir(FAIRY_DATA_DIR, { recursive: true })
      await writeFile(SETTINGS_FILE, `${JSON.stringify(DEFAULT_WELLBEING, null, 2)}\n`)
    }
  })()
    .catch(error => log.warn(`could not read the wellbeing settings: ${errorMessageFrom(error)}`))
    .finally(loop)

  return () => {
    stopped = true
    clearTimeout(timer)
    shell.stop()
  }
}
