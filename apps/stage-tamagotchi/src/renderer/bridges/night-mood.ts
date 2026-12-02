import type { createContext } from '@moeru/eventa/adapters/electron/renderer'
import type { ContextMessage } from '@proj-airi/core-agent'

import { ContextUpdateStrategy } from '@proj-airi/server-sdk'
import { useChatContextStore } from '@proj-airi/stage-ui/stores/chat/context-store'
import { getEventSourceKey } from '@proj-airi/stage-ui/utils/event-source'
import { nanoid } from 'nanoid'

import { electronNightMood } from '../../shared/eventa'

type RendererContext = ReturnType<typeof createContext>['context']

const CONTEXT_ID = 'fairy:night-mood'

/**
 * FAIRY: late at night, her sleepy mood goes along with her messages as hidden context, so her answers get drowsy.
 * In the morning it goes away. The main process sends the mood from her reactions file (services/fairy/wellbeing).
 */
export function setupNightMoodBridge(context: RendererContext) {
  let current = ''
  return context.on(electronNightMood, (event) => {
    const text = event.body?.text ?? ''
    if (text === current)
      return
    current = text
    const chatContext = useChatContextStore()
    const message: ContextMessage = {
      id: nanoid(),
      contextId: CONTEXT_ID,
      strategy: ContextUpdateStrategy.ReplaceSelf,
      metadata: { source: { id: CONTEXT_ID } },
      text,
      createdAt: Date.now(),
    }
    if (text)
      chatContext.ingestContextMessage(message)
    else
      chatContext.removeContextWriter(getEventSourceKey(message))
  })
}
