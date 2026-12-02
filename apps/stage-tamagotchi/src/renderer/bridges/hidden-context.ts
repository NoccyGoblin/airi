import type { createContext } from '@moeru/eventa/adapters/electron/renderer'
import type { ContextMessage } from '@proj-airi/core-agent'

import { ContextUpdateStrategy } from '@proj-airi/server-sdk'
import { useChatContextStore } from '@proj-airi/stage-ui/stores/chat/context-store'
import { getEventSourceKey } from '@proj-airi/stage-ui/utils/event-source'
import { nanoid } from 'nanoid'

import { electronHiddenContext } from '../../shared/eventa'

type RendererContext = ReturnType<typeof createContext>['context']

/**
 * FAIRY: hidden notes from the main process go along with her messages, for example her sleepy mood late at night
 * (services/fairy/wellbeing) and her song diary (services/fairy/song-diary). An empty text removes a note.
 */
export function setupHiddenContextBridge(context: RendererContext) {
  const current = new Map<string, string>()
  return context.on(electronHiddenContext, (event) => {
    if (!event.body)
      return
    const { contextId, text, ownerOnly } = event.body
    if ((current.get(contextId) ?? '') === text)
      return
    current.set(contextId, text)
    const chatContext = useChatContextStore()
    const message: ContextMessage = {
      id: nanoid(),
      contextId,
      strategy: ContextUpdateStrategy.ReplaceSelf,
      metadata: { source: { id: contextId } },
      text,
      createdAt: Date.now(),
    }
    if (text)
      chatContext.ingestContextMessage(message, { ownerOnly })
    else
      chatContext.removeContextWriter(getEventSourceKey(message))
  })
}
