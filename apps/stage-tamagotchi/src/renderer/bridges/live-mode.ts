import type { createContext } from '@moeru/eventa/adapters/electron/renderer'
import type { Conversation } from '@proj-airi/core-agent'

import type { LiveModeLook } from '../../shared/eventa'
import type { EyesVerdict } from './live-mode-eyes'

import { defineInvoke } from '@moeru/eventa'
import { errorMessageFrom } from '@moeru/std'
import { ContextUpdateStrategy } from '@proj-airi/server-sdk'
import { getChatHistoryItemCopyText } from '@proj-airi/stage-ui/components/scenarios/chat/utils'
import { useLLM } from '@proj-airi/stage-ui/stores/ai/chat-llm/llm'
import { useChatStore } from '@proj-airi/stage-ui/stores/chat'
import { useChatContextStore } from '@proj-airi/stage-ui/stores/chat/context-store'
import { useChatSessionStore } from '@proj-airi/stage-ui/stores/chat/session-store'
import { useContextObservabilityStore } from '@proj-airi/stage-ui/stores/devtools/context-observability'
import { useAiriCardStore } from '@proj-airi/stage-ui/stores/modules/airi-card'
import { useConsciousnessStore } from '@proj-airi/stage-ui/stores/modules/consciousness'
import { useProviderStore } from '@proj-airi/stage-ui/stores/providers/provider'
import { format, formatDistanceStrict } from 'date-fns'
import { nanoid } from 'nanoid'
import { watch } from 'vue'

import { electronLiveModeLook, electronLiveModeSetActive, electronLiveModeSpend } from '../../shared/eventa'
import { useLiveModeStore } from '../stores/live-mode'
import { commentGapMs, costUsd, eyesQuestion, fillEyesPrompt, parseEyes } from './live-mode-eyes'

type RendererContext = ReturnType<typeof createContext>['context']

export const LIVE_MODE_SOURCE = 'live-mode'
const CONTEXT_ID = 'fairy:live-mode'
/** The longest answer of her thinking. */
const EYES_MAX_TOKENS = 500
/** After the owner or she said something this recently, the two are talking, so she does not start a new topic. */
const TALKING_MS = 30_000
/** When the provider reports no token counts for a comment, it counts as this many. Her whole card goes along. */
const COMMENT_TOKENS_GUESS = { inputTokens: 20_000, outputTokens: 200 }

/**
 * Removes a notice from the chat, also when she answered it. Her answer stays, so screenshots and notices never fill
 * up the chat.
 */
export async function dropNotice(sessionId: string, noticeId: string) {
  const sessions = useChatSessionStore()
  if ((sessions.sessionMessages[sessionId] ?? []).some(message => message.id === noticeId))
    await sessions.deleteMessage({ sessionId, messageId: noticeId })
}

/**
 * FAIRY: live mode in the main window. It is on whenever she runs, and the chat window's camera button pauses it. Her
 * senses on the PC (main/services/fairy/live-mode) send a look when something
 * happens on the owner's screen. She then thinks in a short call of her own: she updates her notebook of what the owner
 * does and decides as herself whether this is the right moment to say something. Only then does she talk, as a notice
 * in her chat with her whole card. The notice goes away afterwards, so only what she said stays.
 *
 * Her notebook also goes along with every message as hidden context, so she knows what is on the screen when the
 * owner talks to her, without a screenshot in the chat.
 */
export function setupLiveModeBridge(context: RendererContext) {
  const live = useLiveModeStore()
  const setActive = defineInvoke(context, electronLiveModeSetActive)
  const spend = defineInvoke(context, electronLiveModeSpend)
  let notes = ''
  let thinking = false
  /** Her own live mode comments in this app run, newest last. */
  const comments: Array<{ at: number, text: string }> = []

  function shareNotes(text: string) {
    useChatContextStore().ingestContextMessage({
      id: nanoid(),
      contextId: CONTEXT_ID,
      strategy: ContextUpdateStrategy.ReplaceSelf,
      metadata: { source: { id: CONTEXT_ID } },
      text,
      createdAt: Date.now(),
    })
  }

  async function pay(usage: { inputTokens?: number, outputTokens?: number }, prices: LiveModeLook['prices']) {
    const usd = costUsd(usage, prices)
    if (usd > 0)
      await spend({ usd }).catch(error => console.warn('[live-mode] could not count the cost', errorMessageFrom(error)))
  }

  /** Her short thinking call: the notebook and the decision. Returns nothing when the model gives no clear answer. */
  async function think(look: LiveModeLook, unanswered: number): Promise<EyesVerdict | undefined> {
    const consciousness = useConsciousnessStore()
    if (!consciousness.activeProvider || !consciousness.activeModel)
      return undefined
    const cards = useAiriCardStore()
    const card = cards.getCard(cards.activeCardId)
    const name = card?.name ?? 'the character'
    const character = [card?.description, card?.personality].filter(Boolean).join('\n\n')
    const last = comments.at(-1)
    const provider = await useProviderStore().getChatProviderInstance(consciousness.activeProvider, { reasoning: 'disabled' })
    let reply = ''
    let usage: { inputTokens?: number, outputTokens?: number, source: string } | undefined
    const conversation: Conversation = { turns: [
      { type: 'system', id: nanoid(), authority: 'system', content: [{ type: 'text', text: fillEyesPrompt(look.eyesPrompt, name, character) }] },
      {
        type: 'user',
        id: nanoid(),
        content: [
          {
            type: 'text',
            text: eyesQuestion({
              reason: look.reason,
              app: look.app,
              title: look.title,
              nowPlaying: look.nowPlaying,
              time: format(new Date(), 'HH:mm'),
              notes,
              lastComment: last ? `"${last.text.slice(0, 200)}", ${formatDistanceStrict(last.at, Date.now())} ago` : undefined,
              unanswered,
            }),
          },
          { type: 'image', url: `data:${look.mimeType};base64,${look.data}` },
        ],
      },
    ] }
    await useLLM().stream(consciousness.activeModel, provider, conversation, {
      supportsTools: false,
      maxTokens: EYES_MAX_TOKENS,
      abortSignal: AbortSignal.timeout(60_000),
      onUsage: (reported) => {
        usage = reported
      },
      onStreamEvent: (event) => {
        if (event.type === 'text-delta')
          reply += event.text
      },
    })
    // Without reported counts, the image and the prompt count as about 3000 tokens.
    await pay(usage?.source === 'reported' ? usage : { inputTokens: 3_000, outputTokens: 150 }, look.prices)
    return parseEyes(reply)
  }

  /** She says something about the moment, in her chat, with her whole card. Only her words stay in the chat. */
  async function comment(look: LiveModeLook, sessionId: string, verdict: EyesVerdict) {
    const chat = useChatStore()
    const sessions = useChatSessionStore()
    const noticeId = nanoid()
    const startedAt = Date.now()
    await chat.notifyConversation(sessionId, {
      source: LIVE_MODE_SOURCE,
      text: `Live mode: you decided to say something now. What caught your attention: ${verdict.why} What you have seen so far: ${verdict.notes} The image is the owner's screen right now.`,
      messageId: noticeId,
      attachments: [{ type: 'image', mimeType: look.mimeType, data: look.data }],
    }, { waitForCompletion: true })
    const messages = sessions.sessionMessages[sessionId] ?? []
    const index = messages.findIndex(message => message.id === noticeId)
    const said = index < 0
      ? ''
      : messages.slice(index + 1).filter(message => message.role === 'assistant').map(getChatHistoryItemCopyText).join(' ').trim()
    await dropNotice(sessionId, noticeId)
    if (said)
      comments.push({ at: Date.now(), text: said })
    const reported = useContextObservabilityStore().lastPromptProjection?.reportedUsage
    await pay(reported && reported.capturedAt >= startedAt ? reported : COMMENT_TOKENS_GUESS, look.prices)
  }

  async function onLook(look: LiveModeLook) {
    const chat = useChatStore()
    const sessions = useChatSessionStore()
    const sessionId = sessions.activeSessionId
    if (!sessionId || chat.sending || chat.activeTurns.some(turn => turn.sessionId === sessionId))
      return
    const messages = sessions.sessionMessages[sessionId] ?? []
    const ownerSaid = messages.filter(message => message.role === 'user' && !message.notice).map(message => message.createdAt ?? 0)
    const lastOwnerAt = ownerSaid.length ? Math.max(...ownerSaid) : 0
    const unanswered = comments.filter(item => item.at > lastOwnerAt).length

    const verdict = await think(look, unanswered)
    if (!verdict || !live.enabled)
      return
    notes = verdict.notes
    shareNotes(`Live mode is on: you watch the owner's screen with them. What you have seen so far: ${notes}${look.nowPlaying ? ` Music playing now: ${look.nowPlaying}.` : ''}`)
    if (!verdict.say)
      return

    const now = Date.now()
    const lastMessageAt = Math.max(0, ...messages.map(message => message.createdAt ?? 0))
    const lastCommentAt = comments.at(-1)?.at ?? 0
    if (now - lastMessageAt < TALKING_MS || now - lastCommentAt < commentGapMs(unanswered))
      return
    await comment(look, sessionId, verdict)
  }

  // She watches whenever she runs. A pause from the chat window lasts until the next start.
  live.resumeAfterRestart(performance.timeOrigin)

  const stopWatch = watch(() => live.enabled, (on, before) => {
    setActive({ active: on }).catch(error => console.warn('[live-mode] switch failed', errorMessageFrom(error)))
    if (!on && before) {
      notes = ''
      shareNotes('Live mode is off. You do not see the owner\'s screen now.')
    }
  }, { immediate: true })

  const stopLooks = context.on(electronLiveModeLook, (event) => {
    if (!event.body || thinking || !live.enabled)
      return
    thinking = true
    onLook(event.body)
      .catch(error => console.warn('[live-mode]', errorMessageFrom(error)))
      .finally(() => {
        thinking = false
      })
  })

  return () => {
    stopWatch()
    stopLooks()
  }
}
