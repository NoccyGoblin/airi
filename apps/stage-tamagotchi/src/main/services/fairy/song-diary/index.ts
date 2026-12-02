import type { createContext } from '@moeru/eventa/adapters/electron/main'

import type { Listening, SongDiary } from './diary'

import { existsSync, writeFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { useLogg } from '@guiiai/logg'
import { errorMessageFrom } from '@moeru/std'
import { array, number, object, parse, string } from 'valibot'

import { electronHiddenContext } from '../../../../shared/eventa'
import { FAIRY_DATA_DIR } from '../memory-files'
import { isGameMode } from '../mouse-through'
import { readNowPlaying } from '../now-playing'
import { PowerShellHost } from '../pc-actions/powershell-host'
import { countsAsPlay, diarySummary, listenStep, recordPlay } from './diary'

/**
 * FAIRY: her song diary. She notes each song that the owner plays on the PC in `fairy-data/song-diary.json`, and a
 * short summary goes along with her messages as hidden context. Only the owner's own chats get it, never Discord.
 */

const log = useLogg('fairy-song-diary').useGlobalConfig()
const DIARY_FILE = join(FAIRY_DATA_DIR, 'song-diary.json')
const CONTEXT_ID = 'fairy:song-diary'
const CHECK_MS = 15_000
/** During a game she checks less often. */
const GAME_CHECK_MS = 30_000
/** The summary goes out again this often, so its times stay right and a main window that started later gets it. */
const SHARE_EVERY_MS = 2 * 60_000

const diarySchema = object({
  songs: array(object({
    title: string(),
    artist: string(),
    plays: number(),
    firstHeard: string(),
    lastHeard: string(),
    recent: array(string()),
  })),
})

function diaryText(diary: SongDiary) {
  return `${JSON.stringify(diary, null, 2)}\n`
}

export function createSongDiaryService(params: { context: ReturnType<typeof createContext>['context'] }) {
  const shell = new PowerShellHost()
  let diary: SongDiary = { songs: [] }
  let listening: Listening | undefined
  let lastCheckAt = Date.now()
  let lastSharedAt = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false

  function share() {
    lastSharedAt = Date.now()
    params.context.emit(electronHiddenContext, { contextId: CONTEXT_ID, text: diarySummary(diary, new Date()), ownerOnly: true })
  }

  async function check() {
    const song = await readNowPlaying(shell)
    const now = Date.now()
    const step = listenStep(listening, now, now - lastCheckAt, song)
    lastCheckAt = now
    listening = step.listening
    if (step.ended && countsAsPlay(step.ended)) {
      diary = recordPlay(diary, step.ended, new Date(now))
      await writeFile(DIARY_FILE, diaryText(diary))
      log.log('noted a song in her diary')
      share()
    }
    else if (now - lastSharedAt >= SHARE_EVERY_MS) {
      share()
    }
  }

  function loop() {
    if (stopped)
      return
    void check()
      .catch(error => log.warn(`song diary check failed: ${errorMessageFrom(error)}`))
      .finally(() => {
        if (!stopped)
          timer = setTimeout(loop, isGameMode() ? GAME_CHECK_MS : CHECK_MS)
      })
  }

  void (async () => {
    if (existsSync(DIARY_FILE))
      diary = parse(diarySchema, JSON.parse(await readFile(DIARY_FILE, 'utf8')))
  })()
    .catch(error => log.warn(`could not read the song diary: ${errorMessageFrom(error)}`))
    .finally(() => {
      share()
      loop()
    })

  return () => {
    stopped = true
    clearTimeout(timer)
    shell.stop()
    // The song that plays at the end still counts.
    if (listening && countsAsPlay(listening)) {
      diary = recordPlay(diary, listening, new Date())
      try {
        writeFileSync(DIARY_FILE, diaryText(diary))
      }
      catch (error) {
        log.warn(`could not save the song diary: ${errorMessageFrom(error)}`)
      }
    }
  }
}
