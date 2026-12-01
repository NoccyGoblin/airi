import type { createContext } from '@moeru/eventa/adapters/electron/renderer'

import { errorMessageFrom } from '@moeru/std'
import { useChatStore } from '@proj-airi/stage-ui/stores/chat'
import { useChatSessionStore } from '@proj-airi/stage-ui/stores/chat/session-store'
import { nanoid } from 'nanoid'

import { electronWatchTogetherNotice } from '../../shared/eventa'
import { useLiveModeStore } from '../stores/live-mode'
import { dropNotice } from './live-mode'

type RendererContext = ReturnType<typeof createContext>['context']

/**
 * FAIRY: watch together. A look at the owner's video reaches her as a notice with the screenshot, so she decides from
 * her own card whether to react. The notice goes away afterwards, so only what she said stays. A busy chat skips the
 * look, and live mode already watches the screen by itself. Only the main window runs her turns.
 */
export function setupWatchTogetherBridge(context: RendererContext) {
  let running = false
  return context.on(electronWatchTogetherNotice, (event) => {
    const notice = event.body
    const chat = useChatStore()
    const sessionId = useChatSessionStore().activeSessionId
    if (!notice || running || !sessionId || useLiveModeStore().enabled || chat.sending || chat.activeTurns.some(turn => turn.sessionId === sessionId))
      return
    running = true
    const noticeId = nanoid()
    void chat.notifyConversation(sessionId, {
      source: 'watch-together',
      text: notice.text,
      messageId: noticeId,
      attachments: [{ type: 'image', mimeType: notice.mimeType, data: notice.data }],
    })
      .then(() => dropNotice(sessionId, noticeId))
      .catch(error => console.warn('[watch-together]', errorMessageFrom(error)))
      .finally(() => {
        running = false
      })
  })
}
