import type Anthropic from '@anthropic-ai/sdk'

import { describe, expect, it } from 'vitest'

import { chunkStream, toMessagesRequest, usesNativeApi } from './native-messages'

describe('usesNativeApi', () => {
  it('sends Haiku 5.5 and Claude 4 models through the native API', () => {
    expect(usesNativeApi('claude-haiku-5-5')).toBe(true)
    expect(usesNativeApi('claude-sonnet-4-5-20250929')).toBe(true)
    expect(usesNativeApi('claude-opus-5-5')).toBe(false)
  })
})

describe('toMessagesRequest', () => {
  it('caches the stable system part and the conversation', () => {
    const params = toMessagesRequest({
      model: 'claude-haiku-5-5',
      messages: [
        { role: 'system', content: 'You are Lumi.' },
        { role: 'system', content: 'Your memories.' },
        { role: 'user', content: 'Hi!' },
        { role: 'system', content: 'Late note.' },
      ],
    })
    expect(params.system).toEqual([
      { type: 'text', text: 'You are Lumi.' },
      { type: 'text', text: 'Your memories.', cache_control: { type: 'ephemeral', ttl: '1h' } },
      { type: 'text', text: 'Late note.' },
    ])
    expect(params.cache_control).toEqual({ type: 'ephemeral' })
    expect(params.thinking).toEqual({ type: 'disabled' })
  })

  it('turns tool calls and results into tool_use and tool_result blocks with the right roles', () => {
    const params = toMessagesRequest({
      model: 'claude-haiku-5-5',
      messages: [
        { role: 'user', content: 'Skip this song.' },
        { role: 'assistant', content: '', tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'media_control', arguments: '{"action":"next"}' } }] },
        { role: 'tool', tool_call_id: 'call_1', content: 'Skipped.' },
        { role: 'user', content: 'Thanks' },
      ],
      tools: [{ type: 'function', function: { name: 'media_control', description: 'Media keys', parameters: { $schema: 'x', type: 'object', properties: { action: { type: 'string' } } } } }],
    })
    expect(params.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'Skip this song.' }] },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'call_1', name: 'media_control', input: { action: 'next' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_1', content: [{ type: 'text', text: 'Skipped.' }] }, { type: 'text', text: 'Thanks' }] },
    ])
    expect(params.tools).toEqual([{ name: 'media_control', description: 'Media keys', input_schema: { type: 'object', properties: { action: { type: 'string' } } } }])
  })

  it('sends pictures as base64 images and leaves out empty text', () => {
    const params = toMessagesRequest({
      model: 'claude-haiku-5-5',
      messages: [{ role: 'user', content: [{ type: 'text', text: '' }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } }, { type: 'text', text: 'Look!' }] }],
    })
    expect(params.messages[0].content).toEqual([
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' } },
      { type: 'text', text: 'Look!' },
    ])
  })

  it('drops images older than the last few messages', () => {
    const image = { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } }
    const turns = Array.from({ length: 4 }, (_, index) => [
      { role: 'user' as const, content: [{ type: 'text', text: `Look ${index}` }, image] },
      { role: 'assistant' as const, content: `Nice ${index}` },
    ]).flat()
    const params = toMessagesRequest({ model: 'claude-haiku-5-5', messages: turns })
    const images = params.messages.map(message => Array.isArray(message.content) && message.content.some(block => block.type === 'image'))
    expect(images).toEqual([false, false, true, false, true, false, true, false])
    expect(params.messages[0].content).toEqual([{ type: 'text', text: 'Look 0' }, { type: 'text', text: '(An image from earlier. It is no longer shown, to save space.)' }])
  })

  it('starts with the owner', () => {
    const params = toMessagesRequest({ model: 'claude-haiku-5-5', messages: [{ role: 'assistant', content: 'Hello!' }] })
    expect(params.messages[0]).toEqual({ role: 'user', content: '(The conversation starts.)' })
  })
})

describe('chunkStream', () => {
  async function* events(): AsyncGenerator<Anthropic.RawMessageStreamEvent> {
    yield { type: 'message_start', message: { id: 'msg_1', usage: { input_tokens: 10, output_tokens: 0, cache_read_input_tokens: 900, cache_creation_input_tokens: 0 } } } as unknown as Anthropic.RawMessageStreamEvent
    yield { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } as unknown as Anthropic.RawMessageStreamEvent
    yield { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Sure!' } } as unknown as Anthropic.RawMessageStreamEvent
    yield { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_1', name: 'media_control', input: {} } } as unknown as Anthropic.RawMessageStreamEvent
    yield { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"action":' } } as unknown as Anthropic.RawMessageStreamEvent
    yield { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '"next"}' } } as unknown as Anthropic.RawMessageStreamEvent
    yield { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 20 } } as unknown as Anthropic.RawMessageStreamEvent
    yield { type: 'message_stop' } as unknown as Anthropic.RawMessageStreamEvent
  }

  it('streams text, tool calls, the finish reason, and usage as OpenAI chunks', async () => {
    let reported: unknown
    const text = await new Response(chunkStream(events(), 'claude-haiku-5-5', (usage) => {
      reported = usage
    })).text()
    expect(reported).toMatchObject({ input_tokens: 10, cache_read_input_tokens: 900, output_tokens: 20 })
    const chunks = text.split('\n\n').filter(Boolean).map(line => line.replace(/^data: /, ''))
    expect(chunks.at(-1)).toBe('[DONE]')
    const data = chunks.slice(0, -1).map(chunk => JSON.parse(chunk))
    expect(data.map(chunk => chunk.choices[0].delta)).toEqual([
      { role: 'assistant', content: '' },
      { content: 'Sure!' },
      { tool_calls: [{ index: 0, id: 'toolu_1', type: 'function', function: { name: 'media_control', arguments: '' } }] },
      { tool_calls: [{ index: 0, function: { arguments: '{"action":' } }] },
      { tool_calls: [{ index: 0, function: { arguments: '"next"}' } }] },
      {},
    ])
    expect(data.at(-1).choices[0].finish_reason).toBe('tool_calls')
    expect(data.at(-1).usage).toMatchObject({ prompt_tokens: 910, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 900 } })
  })
})
