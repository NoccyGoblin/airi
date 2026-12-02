import type { Conversation } from '@proj-airi/core-agent'

import { describe, expect, it } from 'vitest'

import { withoutOwnerOnlyContexts } from './owner-only-context'

describe('withoutOwnerOnlyContexts', () => {
  const isOwnerOnly = (source: string) => source === 'screen'

  it('removes owner-only entries and keeps the others', () => {
    const conversation: Conversation = {
      turns: [
        { type: 'system', id: 'system', authority: 'system', content: [{ type: 'text', text: 'You are a fairy.' }] },
        { type: 'user', id: 'user', content: [
          { type: 'text', text: 'Hello' },
          { type: 'runtime-context', entries: [{ source: 'screen', text: 'The owner reads mail.' }, { source: 'weather', text: 'Sunny' }] },
        ] },
      ],
    }

    expect(withoutOwnerOnlyContexts(conversation, isOwnerOnly).turns[1]).toEqual({ type: 'user', id: 'user', content: [
      { type: 'text', text: 'Hello' },
      { type: 'runtime-context', entries: [{ source: 'weather', text: 'Sunny' }] },
    ] })
  })

  it('drops a context segment with only owner-only entries', () => {
    const conversation: Conversation = {
      turns: [{ type: 'user', id: 'user', content: [
        { type: 'text', text: 'Hello' },
        { type: 'runtime-context', entries: [{ source: 'screen', text: 'The owner reads mail.' }] },
      ] }],
    }

    expect(withoutOwnerOnlyContexts(conversation, isOwnerOnly).turns[0]).toEqual({ type: 'user', id: 'user', content: [{ type: 'text', text: 'Hello' }] })
  })
})
