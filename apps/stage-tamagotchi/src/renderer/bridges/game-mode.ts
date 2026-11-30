import type { createContext } from '@moeru/eventa/adapters/electron/renderer'

import { useSettingsLive2d } from '@proj-airi/stage-ui-live2d'

import { electronGameFocus } from '../../shared/eventa'

type RendererContext = ReturnType<typeof createContext>['context']

/**
 * Her frame rate while a full-screen app such as a game is in front. Her window stays on top of the game, so Windows
 * blends her into each game frame. An unlimited Live2D frame rate made games stutter.
 */
export const GAME_MODE_FPS = 15
/** The owner's own frame limit, kept while game mode runs, so a restart in the middle of a game still restores it. */
const SAVED_KEY = 'fairy/fps-before-game'

/**
 * FAIRY: game mode. The main process tells when a full-screen app comes to the front or leaves it (see smart spot),
 * and she draws fewer frames in between. Only the main window draws her, so only it sets this up.
 */
export function setupGameModeBridge(context: RendererContext) {
  const live2d = useSettingsLive2d()

  function restore() {
    const saved = localStorage.getItem(SAVED_KEY)
    if (saved === null)
      return
    live2d.live2dMaxFps = Number(saved) || 0
    localStorage.removeItem(SAVED_KEY)
  }

  // A game that was still in front when the app closed left the lower limit in the settings.
  restore()

  return context.on(electronGameFocus, (event) => {
    if (event.body?.active) {
      if (localStorage.getItem(SAVED_KEY) === null)
        localStorage.setItem(SAVED_KEY, String(live2d.live2dMaxFps ?? 0))
      live2d.live2dMaxFps = GAME_MODE_FPS
      return
    }
    restore()
  })
}
