// AI providers behind one small interface, so another provider can be added later without touching the endpoint.
import Anthropic from '@anthropic-ai/sdk'
import type { ChatTurn } from '../src/ai/types.ts'
import type { TierConfig } from './pricing.ts'

export type ProviderRequest = TierConfig & { system: string; messages: ChatTurn[]; signal: AbortSignal }
export type ProviderResult = {
  model: string
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  reasoningTokens: number
  warning?: string
}
export type ImageRequest = TierConfig & { system: string; image: string; mediaType: 'image/jpeg' | 'image/png' | 'image/webp'; signal: AbortSignal }
export type ChatProvider = {
  name: string
  // Model used in place of the configured one, as the mock does.
  model?: string
  stream(request: ProviderRequest, onText: (text: string) => void): Promise<ProviderResult>
  readImage(request: ImageRequest): Promise<ProviderResult & { text: string }>
}

// An error whose message is safe and useful to show the reader.
export class ProviderError extends Error {
  constructor(message: string, readonly status = 502) { super(message) }
}

export function anthropicProvider(apiKey: string): ChatProvider {
  const client = new Anthropic({ apiKey, maxRetries: 1 })
  return {
    name: 'anthropic',
    async stream(request, onText) {
      try {
        const stream = client.messages.stream({
          model: request.model,
          max_tokens: request.maxOutputTokens,
          output_config: { effort: request.effort },
          system: request.system,
          messages: request.messages,
        }, { signal: request.signal })
        stream.on('text', onText)
        const message = await stream.finalMessage()
        if (message.stop_reason === 'refusal') throw new ProviderError('The model declined to answer this question.', 422)
        const usage = message.usage
        return {
          model: message.model,
          inputTokens: usage.input_tokens,
          outputTokens: usage.output_tokens,
          cacheReadTokens: usage.cache_read_input_tokens ?? 0,
          cacheWriteTokens: usage.cache_creation_input_tokens ?? 0,
          reasoningTokens: usage.output_tokens_details?.thinking_tokens ?? 0,
          warning: message.stop_reason === 'max_tokens' ? 'The answer reached the length limit and was cut off.' : undefined,
        }
      } catch (error) {
        throw providerError(error)
      }
    },
    async readImage(request) {
      try {
        const message = await client.messages.create({
          model: request.model,
          max_tokens: request.maxOutputTokens,
          output_config: { effort: request.effort },
          system: request.system,
          messages: [{ role: 'user', content: [
            { type: 'image', source: { type: 'base64', media_type: request.mediaType, data: request.image } },
            { type: 'text', text: 'Transcribe the book text in this photo.' },
          ] }],
        }, { signal: request.signal })
        if (message.stop_reason === 'refusal') throw new ProviderError('The model declined to read this photo.', 422)
        const usage = message.usage
        return {
          text: message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('').trim(),
          model: message.model,
          inputTokens: usage.input_tokens,
          outputTokens: usage.output_tokens,
          cacheReadTokens: usage.cache_read_input_tokens ?? 0,
          cacheWriteTokens: usage.cache_creation_input_tokens ?? 0,
          reasoningTokens: usage.output_tokens_details?.thinking_tokens ?? 0,
          warning: message.stop_reason === 'max_tokens' ? 'The page was too long to read in full.' : undefined,
        }
      } catch (error) {
        throw providerError(error)
      }
    },
  }
}

function providerError(error: unknown) {
  if (error instanceof ProviderError || error instanceof Anthropic.APIUserAbortError) return error
  if (error instanceof Anthropic.APIError) {
    const status = error.status ?? 502
    if (status === 401 || status === 403) return new ProviderError('The server\'s Anthropic API key was rejected. Check ANTHROPIC_API_KEY.', 502)
    if (status === 429) return new ProviderError('Anthropic is rate limiting requests. Try again in a minute.', 429)
    if (status === 400) return new ProviderError('Anthropic rejected the request: ' + error.message, 502)
    if (status >= 500) return new ProviderError('Anthropic is having trouble right now. Try again shortly.', 503)
    return new ProviderError('The AI request failed (' + status + ').', 502)
  }
  if (error instanceof Anthropic.APIConnectionError) return new ProviderError('Could not reach Anthropic. Check the server\'s internet connection.', 503)
  return error
}

// A free, offline stand-in for development and tests. It echoes the question so the whole flow can be checked.
export function mockProvider({ delayMs = 15 }: { delayMs?: number } = {}): ChatProvider {
  return {
    name: 'mock',
    model: 'mock',
    async stream(request, onText) {
      const question = request.messages.at(-1)?.content ?? ''
      const answer = `**Mock answer** (no AI was called).\n\nYou asked: "${question.slice(0, 200)}"\n\n- The reading context had ${request.system.length} characters.\n- ${request.messages.length} turn${request.messages.length === 1 ? '' : 's'} were sent.`
      const pieces = answer.match(/\S+\s*/g) ?? []
      for (const piece of pieces) {
        if (request.signal.aborted) throw new Anthropic.APIUserAbortError()
        if (delayMs) await new Promise(resolve => setTimeout(resolve, delayMs))
        onText(piece)
      }
      const input = request.system.length + request.messages.reduce((sum, turn) => sum + turn.content.length, 0)
      return { model: 'mock', inputTokens: Math.ceil(input / 4), outputTokens: Math.ceil(answer.length / 4), cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 }
    },
    async readImage(request) {
      const kb = Math.round(request.image.length * 3 / 4 / 1024)
      const text = `Mock reading (no AI was called). The photo was about ${kb} KB.\n\nA second paragraph, to show paragraph breaks.`
      return { text, model: 'mock', inputTokens: 1600, outputTokens: Math.ceil(text.length / 4), cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 }
    },
  }
}
