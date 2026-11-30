import type { UtilityProcess } from 'electron'

import type { HearingReply, HearingRequest } from './hearing-protocol'

import { join } from 'node:path'
import { env } from 'node:process'

import { useLogg } from '@guiiai/logg'
import { utilityProcess } from 'electron'

import { getElectronMainDirname } from '../../../libs/electron/location'

const log = useLogg('fairy-local-voice').useGlobalConfig()

/**
 * FAIRY: runs Whisper in its own utility process (./hearing-process.ts), so loading and listening never block the main
 * process. After `idleMs` without listening the process ends, and the next sentence starts it again.
 */
export class HearingProcess {
  private child: UtilityProcess | undefined
  private nextId = 1
  private readonly pending = new Map<number, { resolve: (text: string) => void, reject: (error: Error) => void }>()
  private idleTimer: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly options: { modelsDir: string, idleMs: number }) {}

  /** Turns mono 16 kHz audio into text. The first call after a pause waits about a second for the model. */
  transcribe(model: HearingRequest['model'], samples: Float32Array): Promise<string> {
    clearTimeout(this.idleTimer)
    const child = this.ensureChild()
    const id = this.nextId++
    return new Promise<string>((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      child.postMessage({ id, model, samples } satisfies HearingRequest)
    }).finally(() => this.stopLater())
  }

  /** Ends the hearing process now. The next transcription starts a new one. */
  stop() {
    clearTimeout(this.idleTimer)
    this.child?.kill()
    this.child = undefined
  }

  private stopLater() {
    clearTimeout(this.idleTimer)
    if (this.pending.size)
      return
    this.idleTimer = setTimeout(() => {
      if (this.pending.size || !this.child)
        return
      log.log(`Whisper unloaded after ${Math.round(this.options.idleMs / 60_000)} minutes without listening`)
      this.stop()
    }, this.options.idleMs)
  }

  private ensureChild() {
    if (this.child)
      return this.child
    const child = utilityProcess.fork(join(getElectronMainDirname(), 'hearing.mjs'), [], {
      serviceName: 'Lumi hearing',
      env: { ...env, FAIRY_MODELS_DIR: this.options.modelsDir },
    })
    child.on('message', (reply: HearingReply) => {
      if (reply.type === 'log') {
        log.log(reply.message)
        return
      }
      const waiting = this.pending.get(reply.id)
      this.pending.delete(reply.id)
      if (reply.type === 'text')
        waiting?.resolve(reply.text)
      else
        waiting?.reject(new Error(reply.message))
    })
    child.on('exit', (code) => {
      if (this.child === child)
        this.child = undefined
      // A crash must not leave a sentence waiting forever.
      for (const [id, waiting] of this.pending) {
        this.pending.delete(id)
        waiting.reject(new Error(`The hearing process stopped (exit code ${code}).`))
      }
    })
    this.child = child
    return child
  }
}
