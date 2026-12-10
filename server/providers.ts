// AI providers behind one small interface, so another provider can be added later without touching the endpoint.
import Anthropic from '@anthropic-ai/sdk'
import type { ChatTurn } from '../src/ai/types.ts'
import type { TierConfig, TokenCounts } from './pricing.ts'

export type ProviderRequest = TierConfig & { system: string; messages: ChatTurn[]; signal: AbortSignal }
export type ProviderResult = {
  model: string
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  reasoningTokens: number
  // Each model's share when more than one ran (a declined attempt and the fallback that answered), for pricing.
  parts?: Array<TokenCounts & { model: string }>
  warning?: string
}
export type ChatProvider = {
  name: string
  // Model used in place of the configured one, as the mock does.
  model?: string
  stream(request: ProviderRequest, onText: (text: string) => void): Promise<ProviderResult>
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
        // With a fallback, a request the model declines on safety grounds is answered by the fallback model instead
        // (a beta feature, so it goes through the beta endpoint).
        const params = {
          model: request.model,
          max_tokens: request.maxOutputTokens,
          output_config: { effort: request.effort },
          system: request.system,
          messages: request.messages,
        }
        let message: Anthropic.Message | Anthropic.Beta.BetaMessage
        if (request.fallback) {
          const stream = client.beta.messages.stream({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: [{ model: request.fallback }] }, { signal: request.signal })
          stream.on('text', onText)
          message = await stream.finalMessage()
        } else {
          const stream = client.messages.stream(params, { signal: request.signal })
          stream.on('text', onText)
          message = await stream.finalMessage()
        }
        if (message.stop_reason === 'refusal') throw new ProviderError('The model declined to answer this question.', 422)
        const usage = message.usage
        return {
          model: message.model,
          inputTokens: usage.input_tokens,
          outputTokens: usage.output_tokens,
          cacheReadTokens: usage.cache_read_input_tokens ?? 0,
          cacheWriteTokens: usage.cache_creation_input_tokens ?? 0,
          reasoningTokens: usage.output_tokens_details?.thinking_tokens ?? 0,
          parts: fallbackParts(message, request.model),
          warning: message.stop_reason === 'max_tokens' ? 'The answer reached the length limit and was cut off.' : undefined,
        }
      } catch (error) {
        throw providerError(error)
      }
    },
  }
}

// When a fallback model answered, the usage lists each attempt: the declined ones on the requested model, then the
// fallback's. Otherwise there is nothing to split.
function fallbackParts(message: Anthropic.Message | Anthropic.Beta.BetaMessage, requested: string) {
  const iterations = 'iterations' in message.usage ? message.usage.iterations : null
  if (!iterations?.some(item => item.type === 'fallback_message')) return undefined
  return iterations.flatMap(item => item.type === 'message' || item.type === 'fallback_message' ? [{
    model: item.type === 'fallback_message' ? item.model : requested,
    inputTokens: item.input_tokens, outputTokens: item.output_tokens,
    cacheReadTokens: item.cache_read_input_tokens, cacheWriteTokens: item.cache_creation_input_tokens,
  }] : [])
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
  }
}
