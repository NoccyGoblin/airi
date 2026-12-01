import Anthropic from '@anthropic-ai/sdk'

import { errorMessageFrom } from '@moeru/std'

/**
 * Sends the chat requests of the Anthropic provider to Claude's native Messages API instead of its OpenAI-compatible
 * endpoint, and streams the answers back in the OpenAI chat completion format that the rest of AIRI reads.
 *
 * Use when:
 * - The Anthropic provider sends a chat completion. The native API supports prompt caching, which the compatible
 *   endpoint does not. Cached prompt parts cost about a tenth and the answer starts sooner.
 *
 * Caching:
 * - The system messages before the first conversation message are the stable part, for example the character card.
 *   They get a cache breakpoint with a one-hour life, which also covers the tools. So the first answer after a pause
 *   of less than an hour still starts fast.
 * - Automatic caching keeps the growing conversation cached from one message to the next.
 * - Images older than the last few messages leave the request. Each one costs more than a thousand tokens on every
 *   later message, and the conversation text already says what they showed.
 *
 * A request that Claude rejects as invalid goes once more through the compatible endpoint, so a gap in this
 * translation never stops a chat. Sampling settings such as `temperature` stay out: the API version of the SDK
 * accepts none.
 */

/** One part of an OpenAI-style message. */
interface ChatPart {
  type: string
  text?: string
  image_url?: { url: string }
}

interface ChatToolCall {
  id: string
  type?: string
  function: { name: string, arguments?: string }
}

interface ChatMessage {
  role: 'system' | 'developer' | 'user' | 'assistant' | 'tool'
  content?: string | ChatPart[] | null
  tool_calls?: ChatToolCall[]
  tool_call_id?: string
}

interface ChatTool {
  type: 'function'
  function: { name: string, description?: string, parameters?: Record<string, unknown> }
}

type ChatToolChoice = 'auto' | 'none' | 'required' | { type: 'function', function: { name: string } }

/** The OpenAI-style chat completion request that the xsai chat provider sends. */
export interface ChatRequest {
  model: string
  messages: ChatMessage[]
  tools?: ChatTool[]
  tool_choice?: ChatToolChoice
  parallel_tool_calls?: boolean
  max_tokens?: number
  max_completion_tokens?: number
  stop?: string | string[]
  stream?: boolean
}

/** A reply needs no more room than this unless the request asks for more. */
const DEFAULT_MAX_TOKENS = 8192
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp'])
/** Images stay in the request only within this many messages from the end. */
const KEEP_IMAGES_IN_LAST = 6
const OLD_IMAGE_NOTE = '(An image from earlier. It is no longer shown, to save space.)'
/** The request header that tags a request for `onAnthropicUsage`. It is removed before any request goes out. */
export const USAGE_TAG_HEADER = 'x-airi-usage-tag'

/**
 * Whether a model goes through the native API. Claude 5 models other than Haiku 5.5 think in every answer, and their
 * thinking blocks cannot travel through the OpenAI format of the chat history, so they keep the compatible endpoint.
 */
export function usesNativeApi(model: string) {
  return model.startsWith('claude-haiku-5-5') || /^claude-(?:3|[a-z]+-4|[a-z]+-3)/.test(model)
}

function textOf(content: ChatMessage['content']) {
  if (typeof content === 'string')
    return content
  return (content ?? []).filter(part => part.type === 'text' && part.text).map(part => part.text).join('\n')
}

function imageBlock(url: string): Anthropic.ImageBlockParam | undefined {
  const data = /^data:([^;,]+);base64,(.+)$/s.exec(url)
  if (data)
    return IMAGE_TYPES.has(data[1]) ? { type: 'image', source: { type: 'base64', media_type: data[1] as Anthropic.Base64ImageSource['media_type'], data: data[2] } } : undefined
  return /^https?:\/\//.test(url) ? { type: 'image', source: { type: 'url', url } } : undefined
}

/** The text and image blocks of a user message or a tool result. Empty text is left out, as the API rejects it. */
function contentBlocks(content: ChatMessage['content']): Array<Anthropic.TextBlockParam | Anthropic.ImageBlockParam> {
  if (typeof content === 'string')
    return content.trim() ? [{ type: 'text', text: content }] : []
  const blocks: Array<Anthropic.TextBlockParam | Anthropic.ImageBlockParam> = []
  for (const part of content ?? []) {
    if (part.type === 'text' && part.text?.trim()) {
      blocks.push({ type: 'text', text: part.text })
    }
    else if (part.type === 'image_url' && part.image_url) {
      const image = imageBlock(part.image_url.url)
      if (image)
        blocks.push(image)
    }
  }
  return blocks
}

function parseArguments(text: string | undefined): Record<string, unknown> {
  try {
    const value = JSON.parse(text || '{}') as unknown
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
  }
  catch {
    return {}
  }
}

/** Joins messages of the same role, as the API wants the roles to take turns. */
function pushMessage(messages: Anthropic.MessageParam[], role: 'user' | 'assistant', blocks: Anthropic.ContentBlockParam[]) {
  if (!blocks.length)
    return
  const last = messages.at(-1)
  if (last?.role === role && Array.isArray(last.content))
    last.content.push(...blocks)
  else
    messages.push({ role, content: blocks })
}

/** Replaces the images of a user message, also inside tool results, with a short note. Only user messages carry images. */
function withoutImages(message: Anthropic.MessageParam): Anthropic.MessageParam {
  if (message.role !== 'user' || typeof message.content === 'string')
    return message
  return {
    role: 'user',
    content: message.content.map((block): Anthropic.ContentBlockParam => {
      if (block.type === 'image')
        return { type: 'text', text: OLD_IMAGE_NOTE }
      if (block.type === 'tool_result' && Array.isArray(block.content))
        return { ...block, content: block.content.map(part => part.type === 'image' ? { type: 'text' as const, text: OLD_IMAGE_NOTE } : part) }
      return block
    }),
  }
}

function toolChoice(choice: ChatToolChoice | undefined, parallel: boolean | undefined): Anthropic.ToolChoice | undefined {
  const disable_parallel_tool_use = parallel === false ? true : undefined
  if (choice === 'none')
    return { type: 'none' }
  if (choice === 'required')
    return { type: 'any', disable_parallel_tool_use }
  if (typeof choice === 'object')
    return { type: 'tool', name: choice.function.name, disable_parallel_tool_use }
  return disable_parallel_tool_use ? { type: 'auto', disable_parallel_tool_use } : undefined
}

/** Turns an OpenAI-style chat request into a native Messages API request with cache breakpoints. */
export function toMessagesRequest(request: ChatRequest): Anthropic.MessageCreateParamsNonStreaming {
  const system: Anthropic.TextBlockParam[] = []
  const messages: Anthropic.MessageParam[] = []
  let stableSystemBlocks = 0

  for (const message of request.messages) {
    if (message.role === 'system' || message.role === 'developer') {
      const text = textOf(message.content)
      if (text.trim())
        system.push({ type: 'text', text })
      if (!messages.length)
        stableSystemBlocks = system.length
      continue
    }
    if (message.role === 'tool') {
      const content = contentBlocks(message.content)
      pushMessage(messages, 'user', [{ type: 'tool_result', tool_use_id: message.tool_call_id ?? '', content: content.length ? content : 'Done.' }])
      continue
    }
    if (message.role === 'assistant') {
      const text = textOf(message.content)
      pushMessage(messages, 'assistant', [
        ...(text.trim() ? [{ type: 'text' as const, text }] : []),
        ...(message.tool_calls ?? []).map(call => ({ type: 'tool_use' as const, id: call.id, name: call.function.name, input: parseArguments(call.function.arguments) })),
      ])
      continue
    }
    pushMessage(messages, 'user', contentBlocks(message.content))
  }

  // The API wants the conversation to start with the owner.
  if (messages[0]?.role === 'assistant')
    messages.unshift({ role: 'user', content: '(The conversation starts.)' })
  for (let index = 0; index < messages.length - KEEP_IMAGES_IN_LAST; index++)
    messages[index] = withoutImages(messages[index])
  if (stableSystemBlocks > 0)
    system[stableSystemBlocks - 1] = { ...system[stableSystemBlocks - 1], cache_control: { type: 'ephemeral', ttl: '1h' } }

  const tools = request.tools?.map(({ function: definition }): Anthropic.Tool => {
    const { $schema: _schema, ...schema } = definition.parameters ?? {}
    return {
      name: definition.name,
      description: definition.description,
      input_schema: { type: 'object', ...schema } as Anthropic.Tool.InputSchema,
    }
  })
  const stop = typeof request.stop === 'string' ? [request.stop] : request.stop
  const choice = tools?.length ? toolChoice(request.tool_choice, request.parallel_tool_calls) : undefined

  return {
    model: request.model,
    max_tokens: request.max_completion_tokens ?? request.max_tokens ?? DEFAULT_MAX_TOKENS,
    // Automatic caching: the end of the conversation becomes a read point for the next message.
    cache_control: { type: 'ephemeral' },
    ...(system.length ? { system } : {}),
    messages,
    ...(tools?.length ? { tools } : {}),
    ...(choice ? { tool_choice: choice } : {}),
    ...(stop?.length ? { stop_sequences: stop } : {}),
    // Haiku 5.5 thinks by default. The compatible endpoint did not, so the answers stay as fast as they were.
    ...(request.model.startsWith('claude-haiku-5-5') ? { thinking: { type: 'disabled' } } : {}),
  }
}

function finishReason(reason: Anthropic.StopReason | null | undefined) {
  if (reason === 'tool_use')
    return 'tool_calls'
  if (reason === 'max_tokens' || reason === 'model_context_window_exceeded')
    return 'length'
  if (reason === 'refusal')
    return 'content_filter'
  return 'stop'
}

/** OpenAI-style usage. The prompt tokens include the cached ones, which `prompt_tokens_details` names. */
/** The token counts of one answer. */
type UsageCounts = Pick<Anthropic.Usage, 'input_tokens' | 'output_tokens' | 'cache_read_input_tokens' | 'cache_creation_input_tokens' | 'cache_creation'>

/** What one native request cost in tokens, for callers that count money, such as a daily limit. */
export interface AnthropicUsageReport {
  /** The `USAGE_TAG_HEADER` value of the request, if it had one. */
  tag?: string
  model: string
  /** Tokens at the full input price. */
  inputTokens: number
  /** Tokens read from the cache, at about a tenth of the input price. */
  cacheReadTokens: number
  /** Tokens written to the five-minute cache, at 1.25 times the input price. */
  cacheWrite5mTokens: number
  /** Tokens written to the one-hour cache, at twice the input price. */
  cacheWrite1hTokens: number
  outputTokens: number
}

const usageListeners = new Set<(report: AnthropicUsageReport) => void>()

/** Calls `listener` after each native request with its token counts. Returns the function that stops it. */
export function onAnthropicUsage(listener: (report: AnthropicUsageReport) => void) {
  usageListeners.add(listener)
  return () => {
    usageListeners.delete(listener)
  }
}

function reportUsage(model: string, tag: string | undefined, usage: UsageCounts) {
  const written = usage.cache_creation_input_tokens ?? 0
  const hour = usage.cache_creation?.ephemeral_1h_input_tokens ?? 0
  const report: AnthropicUsageReport = {
    tag,
    model,
    inputTokens: usage.input_tokens,
    cacheReadTokens: usage.cache_read_input_tokens ?? 0,
    cacheWrite5mTokens: usage.cache_creation ? usage.cache_creation.ephemeral_5m_input_tokens : written,
    cacheWrite1hTokens: hour,
    outputTokens: usage.output_tokens,
  }
  for (const listener of usageListeners)
    listener(report)
}

function chatUsage(usage: UsageCounts) {
  const cached = usage.cache_read_input_tokens ?? 0
  const prompt = usage.input_tokens + cached + (usage.cache_creation_input_tokens ?? 0)
  return {
    prompt_tokens: prompt,
    completion_tokens: usage.output_tokens,
    total_tokens: prompt + usage.output_tokens,
    prompt_tokens_details: { cached_tokens: cached },
    cache_creation_input_tokens: usage.cache_creation_input_tokens ?? 0,
  }
}

/** Streams native events as OpenAI chat completion chunks, ending with `[DONE]`. */
export function chunkStream(events: AsyncIterable<Anthropic.RawMessageStreamEvent>, model: string, onDone?: (usage: UsageCounts) => void): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  return new ReadableStream({
    async start(controller) {
      let id = ''
      const created = Math.floor(Date.now() / 1000)
      let usage: UsageCounts = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, cache_creation: null }
      let stopReason: Anthropic.StopReason | null = null
      /** Which tool call each tool_use block is, by block index. */
      const toolIndex = new Map<number, number>()
      const send = (choices: unknown[], extra: Record<string, unknown> = {}) =>
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model, choices, ...extra })}\n\n`))
      const delta = (value: Record<string, unknown>) => send([{ index: 0, delta: value, finish_reason: null }])

      try {
        for await (const event of events) {
          if (event.type === 'message_start') {
            id = event.message.id
            const { input_tokens, output_tokens, cache_read_input_tokens, cache_creation_input_tokens, cache_creation } = event.message.usage
            usage = { input_tokens, output_tokens, cache_read_input_tokens, cache_creation_input_tokens, cache_creation }
            delta({ role: 'assistant', content: '' })
          }
          else if (event.type === 'content_block_start' && event.content_block.type === 'tool_use') {
            const index = toolIndex.size
            toolIndex.set(event.index, index)
            delta({ tool_calls: [{ index, id: event.content_block.id, type: 'function', function: { name: event.content_block.name, arguments: '' } }] })
          }
          else if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
            delta({ content: event.delta.text })
          }
          else if (event.type === 'content_block_delta' && event.delta.type === 'input_json_delta') {
            delta({ tool_calls: [{ index: toolIndex.get(event.index) ?? 0, function: { arguments: event.delta.partial_json } }] })
          }
          else if (event.type === 'message_delta') {
            stopReason = event.delta.stop_reason
            usage = { ...usage, output_tokens: event.usage.output_tokens }
          }
        }
        send([{ index: 0, delta: {}, finish_reason: finishReason(stopReason) }], { usage: chatUsage(usage) })
        onDone?.(usage)
        controller.enqueue(encoder.encode('data: [DONE]\n\n'))
        controller.close()
      }
      catch (error) {
        controller.error(error)
      }
    },
  })
}

/** A native answer as an OpenAI chat completion. */
export function toChatCompletion(message: Anthropic.Message) {
  const text = message.content.filter(block => block.type === 'text').map(block => block.text).join('')
  const toolCalls = message.content.filter(block => block.type === 'tool_use').map(block => ({ id: block.id, type: 'function', function: { name: block.name, arguments: JSON.stringify(block.input) } }))
  return {
    id: message.id,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: message.model,
    choices: [{ index: 0, message: { role: 'assistant', content: text, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) }, finish_reason: finishReason(message.stop_reason) }],
    usage: chatUsage(message.usage),
  }
}

function headerOf(headers: HeadersInit | undefined, name: string) {
  if (!headers)
    return undefined
  if (headers instanceof Headers)
    return headers.get(name) ?? undefined
  const entries = Array.isArray(headers) ? headers : Object.entries(headers)
  return entries.find(([key]) => key.toLowerCase() === name)?.[1]
}

/** The request options without the usage tag, so the tag never goes out. */
function withoutUsageTag(init: RequestInit | undefined): RequestInit | undefined {
  if (!init?.headers)
    return init
  const headers = new Headers(init.headers)
  headers.delete(USAGE_TAG_HEADER)
  return { ...init, headers }
}

function urlOf(input: RequestInfo | URL) {
  return typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
}

/**
 * A fetch for the xsai chat provider that answers chat completions through the native API, and passes every other
 * request, such as the model list, to `fallback`.
 */
export function createNativeMessagesFetch(options: { apiKey: string, baseURL: string, fallback: typeof fetch }): typeof fetch {
  const client = new Anthropic({
    apiKey: options.apiKey,
    // The provider's base URL ends with /v1/, and the SDK adds /v1/messages itself.
    baseURL: options.baseURL.replace(/\/v1\/?$/, ''),
    // AIRI runs in the owner's own app, with the owner's own key.
    dangerouslyAllowBrowser: true,
  })

  return async (input, init) => {
    if (!urlOf(input).endsWith('chat/completions') || init?.method !== 'POST' || typeof init.body !== 'string')
      return options.fallback(input, withoutUsageTag(init))
    const request = JSON.parse(init.body) as ChatRequest
    if (!usesNativeApi(request.model))
      return options.fallback(input, withoutUsageTag(init))
    const params = toMessagesRequest(request)
    const signal = init.signal ?? undefined
    const tag = headerOf(init.headers, USAGE_TAG_HEADER)
    try {
      if (request.stream) {
        const events = await client.messages.create({ ...params, stream: true }, { signal })
        return new Response(chunkStream(events, request.model, usage => reportUsage(request.model, tag, usage)), { headers: { 'Content-Type': 'text/event-stream' } })
      }
      const message = await client.messages.create(params, { signal })
      reportUsage(request.model, tag, message.usage)
      return Response.json(toChatCompletion(message))
    }
    catch (error) {
      if (error instanceof Anthropic.BadRequestError) {
        console.warn('[anthropic] the native request was rejected, using the compatible endpoint:', errorMessageFrom(error))
        return options.fallback(input, withoutUsageTag(init))
      }
      if (error instanceof Anthropic.APIError)
        return Response.json({ error: { message: error.message } }, { status: error.status ?? 500 })
      throw error
    }
  }
}
