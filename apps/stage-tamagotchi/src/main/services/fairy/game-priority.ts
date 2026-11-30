import type { PowerShellHost } from './pc-actions/powershell-host'

import { constants, setPriority } from 'node:os'

import { useLogg } from '@guiiai/logg'
import { errorMessageFrom } from '@moeru/std'
import { app } from 'electron'

/**
 * FAIRY: while a game is in front, her processes and her voice (Ollama, which runs Orpheus on the GPU) get a lower
 * priority, so Windows gives the game the CPU first. On Windows the GPU scheduling priority of a process follows its
 * CPU priority class by default, so the game also gets the GPU first while she speaks. Her voice itself stays the same.
 *
 * Afterwards every process gets the normal priority back.
 */

const log = useLogg('fairy-game-mode').useGlobalConfig()
const VOICE_PROCESSES_SCRIPT = `(Get-Process ollama -ErrorAction SilentlyContinue).Id`

/** The process ids to lower: her own processes, and the voice processes that PowerShell finds. */
async function processIds(shell: PowerShellHost) {
  const own = app.getAppMetrics().map(metric => metric.pid)
  const voice = (await shell.run(VOICE_PROCESSES_SCRIPT).catch(() => '')).split(/\s+/).map(Number).filter(id => Number.isInteger(id) && id > 0)
  return { own, voice }
}

/** Lowers the priority during a game, or gives the normal priority back. */
export async function setGamePriority(on: boolean, shell: PowerShellHost) {
  const priority = on ? constants.priority.PRIORITY_BELOW_NORMAL : constants.priority.PRIORITY_NORMAL
  const { own, voice } = await processIds(shell)
  let changed = 0
  for (const id of [...own, ...voice]) {
    try {
      setPriority(id, priority)
      changed++
    }
    catch (error) {
      // A process can end in the meantime, or belong to another user.
      log.warn(`could not change the priority of process ${id}: ${errorMessageFrom(error)}`)
    }
  }
  log.log(`${on ? 'lowered' : 'restored'} the priority of ${changed} processes (${voice.length} for her voice)`)
}
