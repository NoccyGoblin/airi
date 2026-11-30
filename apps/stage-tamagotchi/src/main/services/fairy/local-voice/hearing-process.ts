import type { HearingReply, HearingRequest } from './hearing-protocol'

import process, { env } from 'node:process'

import { errorMessageFrom } from '@moeru/std'

/**
 * FAIRY: Whisper in its own Electron utility process.
 *
 * Loading Whisper blocks the JavaScript thread for about a second, and each transcription for about half a second.
 * In the main process, that froze her windows, and outside games also the mouse (see ../mouse-through.ts).
 * Here, only this process waits. The main process ends it when she has not listened for a while, which frees
 * the memory of the model.
 *
 * Call stack:
 * local-voice server -> HearingProcess (./hearing.ts) -> this process -> transformers.js -> onnxruntime-node
 */

type Transformers = typeof import('@huggingface/transformers')
type Transcriber = (audio: Float32Array) => Promise<{ text: string } | { text: string }[]>

let transformers: Promise<Transformers> | undefined
const models = new Map<string, Promise<Transcriber>>()

function send(reply: HearingReply) {
  process.parentPort.postMessage(reply)
}

function loadModel(id: string, dtype: 'fp32' | 'q8') {
  let loaded = models.get(id)
  if (!loaded) {
    loaded = (async () => {
      transformers ??= import('@huggingface/transformers').then((module) => {
        if (env.FAIRY_MODELS_DIR)
          module.env.cacheDir = env.FAIRY_MODELS_DIR
        return module
      })
      const { pipeline } = await transformers
      const started = Date.now()
      const asr = await pipeline('automatic-speech-recognition', id, { device: 'cpu', dtype })
      send({ type: 'log', message: `Whisper ${id} ready in ${Date.now() - started} ms` })
      return asr as unknown as Transcriber
    })().catch((error) => {
      models.delete(id)
      throw error
    })
    models.set(id, loaded)
  }
  return loaded
}

process.parentPort.on('message', (event) => {
  const request = event.data as HearingRequest
  void (async () => {
    try {
      const asr = await loadModel(request.model.id, request.model.dtype)
      const result = await asr(request.samples)
      const text = (Array.isArray(result) ? result.map(part => part.text).join(' ') : result.text).trim()
      send({ type: 'text', id: request.id, text })
    }
    catch (error) {
      send({ type: 'error', id: request.id, message: errorMessageFrom(error) ?? 'Whisper failed' })
    }
  })()
})
