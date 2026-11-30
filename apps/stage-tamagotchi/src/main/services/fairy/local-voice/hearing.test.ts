import { EventEmitter } from 'node:events'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

class FakeChild extends EventEmitter {
  sent: Array<{ id: number }> = []
  kill = vi.fn(() => this.emit('exit', 0))
  postMessage(message: { id: number }) {
    this.sent.push(message)
  }
}

const children: FakeChild[] = []

vi.mock('electron', () => ({
  utilityProcess: {
    fork: () => {
      const child = new FakeChild()
      children.push(child)
      return child
    },
  },
}))
vi.mock('@guiiai/logg', () => ({ useLogg: () => ({ useGlobalConfig: () => ({ log: vi.fn(), warn: vi.fn() }) }) }))
vi.mock('../../../libs/electron/location', () => ({ getElectronMainDirname: () => '/home/user/app' }))

describe('hearingProcess', async () => {
  const { HearingProcess } = await import('./hearing')
  const model = { id: 'whisper', dtype: 'q8' as const }

  beforeEach(() => {
    vi.useFakeTimers()
    children.length = 0
  })
  afterEach(() => vi.useRealTimers())

  it('ends the process after the idle time and starts a new one for the next sentence', async () => {
    const hearing = new HearingProcess({ modelsDir: '/home/user/models', idleMs: 1000 })
    const first = hearing.transcribe(model, new Float32Array(4))
    children[0].emit('message', { type: 'text', id: children[0].sent[0].id, text: 'hello' })
    await expect(first).resolves.toBe('hello')

    await vi.advanceTimersByTimeAsync(999)
    expect(children[0].kill).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(children[0].kill).toHaveBeenCalled()

    void hearing.transcribe(model, new Float32Array(4))
    expect(children).toHaveLength(2)
  })

  it('rejects a waiting sentence when the process crashes', async () => {
    const hearing = new HearingProcess({ modelsDir: '/home/user/models', idleMs: 1000 })
    const waiting = hearing.transcribe(model, new Float32Array(4))
    children[0].emit('exit', 1)
    await expect(waiting).rejects.toThrow('exit code 1')
  })
})
