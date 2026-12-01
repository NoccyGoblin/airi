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

/**
 * Ollama's server, and the `llama-server` runner that it starts for a loaded model. The runner starts with an above
 * normal priority, so it matters most. Only the runner from Ollama's folder counts, not one of another app.
 */
const VOICE_PROCESSES_SCRIPT = `(Get-Process ollama, llama-server -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq 'ollama' -or $_.Path -like '*\\Ollama\\*' }).Id`

/** The processes that have the lower priority now. */
const lowered = new Set<number>()

/** The process ids to lower: her own processes, and the voice processes that PowerShell finds. */
async function processIds(shell: PowerShellHost) {
  const own = app.getAppMetrics().map(metric => metric.pid)
  const voice = (await shell.run(VOICE_PROCESSES_SCRIPT).catch(() => '')).split(/\s+/).map(Number).filter(id => Number.isInteger(id) && id > 0)
  return { own, voice }
}

function trySetPriority(id: number, priority: number) {
  try {
    setPriority(id, priority)
    return true
  }
  catch (error) {
    // A process can end in the meantime, or belong to another user.
    log.warn(`could not change the priority of process ${id}: ${errorMessageFrom(error)}`)
    return false
  }
}

/** Lowers the priority during a game, or gives the normal priority back. */
export async function setGamePriority(on: boolean, shell: PowerShellHost) {
  const { own, voice } = await processIds(shell)
  const ids = new Set([...own, ...voice, ...lowered])
  lowered.clear()
  let changed = 0
  for (const id of ids) {
    if (!trySetPriority(id, on ? constants.priority.PRIORITY_BELOW_NORMAL : constants.priority.PRIORITY_NORMAL))
      continue
    changed++
    if (on)
      lowered.add(id)
  }
  log.log(`${on ? 'lowered' : 'restored'} the priority of ${changed} processes (${voice.length} for her voice)`)
}

/**
 * Lowers processes that started during the game. Ollama starts a new runner when it loads the voice model again, for
 * example when she speaks after a pause.
 */
export async function lowerNewGameProcesses(shell: PowerShellHost) {
  const { own, voice } = await processIds(shell)
  const fresh = [...own, ...voice].filter(id => !lowered.has(id))
  for (const id of fresh) {
    if (trySetPriority(id, constants.priority.PRIORITY_BELOW_NORMAL))
      lowered.add(id)
  }
  if (fresh.length)
    log.log(`lowered the priority of ${fresh.length} processes that started during the game`)
}
