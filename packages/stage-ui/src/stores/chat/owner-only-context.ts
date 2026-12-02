import type { Conversation } from '@proj-airi/core-agent'

/**
 * Removes the hidden context of owner-only sources from a request.
 *
 * Use when:
 * - A session answers other people, for example a Discord channel, and some context tells private things about the
 *   owner, such as what is on their screen
 *
 * Expects:
 * - `isOwnerOnly` gets the source key of a runtime context entry
 *
 * Returns:
 * - The same conversation without those entries. A context segment with no entries left goes away.
 */
export function withoutOwnerOnlyContexts(conversation: Conversation, isOwnerOnly: (source: string) => boolean): Conversation {
  return {
    ...conversation,
    turns: conversation.turns.map((turn) => {
      if (turn.type !== 'user')
        return turn
      return {
        ...turn,
        content: turn.content
          .map(segment => segment.type === 'runtime-context' ? { ...segment, entries: segment.entries.filter(entry => !isOwnerOnly(entry.source)) } : segment)
          .filter(segment => segment.type !== 'runtime-context' || segment.entries.length > 0),
      }
    }),
  }
}
