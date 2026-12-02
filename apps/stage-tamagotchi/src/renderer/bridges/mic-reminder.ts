import type { createContext } from '@moeru/eventa/adapters/electron/renderer'

import { defineInvoke } from '@moeru/eventa'
import { errorMessageFrom } from '@moeru/std'
import { useSettingsAudioDevice } from '@proj-airi/stage-ui/stores/settings'

import { electronMicOffReminder } from '../../shared/eventa'

type RendererContext = ReturnType<typeof createContext>['context']

/** She waits this long after the start, so her model and her bubble are on the screen. */
const REMIND_AFTER_MS = 10_000

/**
 * FAIRY: when she starts without listening, she says so in her bubble. She listens only while the microphone switch is
 * on and listening is on. Both are remembered, so one click, or a microphone that failed to start once, can leave her
 * deaf for days without the owner knowing why.
 */
export function setupMicReminderBridge(context: RendererContext) {
  const remind = defineInvoke(context, electronMicOffReminder)
  const timer = setTimeout(() => {
    if (useSettingsAudioDevice().listening)
      return
    remind().catch(error => console.warn('[mic-reminder] failed', errorMessageFrom(error)))
  }, REMIND_AFTER_MS)
  return () => clearTimeout(timer)
}
