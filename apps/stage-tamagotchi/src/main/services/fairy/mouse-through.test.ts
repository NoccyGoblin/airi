import { describe, expect, it, vi } from 'vitest'

const windows: ReturnType<typeof fakeWindow>[] = []

function fakeWindow() {
  return { isDestroyed: () => false, setIgnoreMouseEvents: vi.fn() }
}

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => windows } }))
vi.mock('@guiiai/logg', () => ({ useLogg: () => ({ useGlobalConfig: () => ({ warn: vi.fn() }) }) }))

describe('setMouseThrough', async () => {
  const { setMouseThrough, setMouseThroughGameMode } = await import('./mouse-through')

  it('drops the mouse hook during game mode and brings it back afterwards', () => {
    const window = fakeWindow()
    windows.push(window)
    setMouseThrough(window as never, true, { forward: true })
    expect(window.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true, { forward: true })

    setMouseThroughGameMode(true)
    expect(window.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true)

    // A request during the game stays without the hook.
    setMouseThrough(window as never, true, { forward: true })
    expect(window.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true)

    setMouseThroughGameMode(false)
    expect(window.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true, { forward: true })
  })

  it('keeps a window that takes the mouse as it is', () => {
    const window = fakeWindow()
    windows.push(window)
    setMouseThrough(window as never, false)
    setMouseThroughGameMode(true)
    expect(window.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)
    setMouseThroughGameMode(false)
  })
})
