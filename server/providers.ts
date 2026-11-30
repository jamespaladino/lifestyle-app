import { createOpenAI } from '@ai-sdk/openai'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenRouter } from '@openrouter/ai-sdk-provider'
import type { LanguageModel, ToolSet } from 'ai'
import type { Model, Provider } from '../src/ai/types'

type CatalogItem = {
  id?: string; name?: string; display_name?: string; displayName?: string
  supportedGenerationMethods?: string[]; supported_parameters?: string[]
  architecture?: { output_modalities?: string[] }
}
type Adapter = {
  env: string
  catalog: (key: string, signal: AbortSignal) => Promise<CatalogItem[]>
  model: (key: string, id: string) => LanguageModel
  search?: (key: string) => ToolSet
  describe: (item: CatalogItem) => Model | undefined
}

export class ProviderError extends Error {
  readonly status: number
  readonly code: string
  constructor(status: number, code = '') {
    super('Provider request failed')
    this.status = status
    this.code = code
  }
}

async function catalog(url: string, headers: Record<string, string>, signal: AbortSignal) {
  const response = await fetch(url, { headers, signal, redirect: 'error' })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new ProviderError(response.status, String(body?.error?.code ?? body?.error?.type ?? ''))
  }
  return response.json()
}

const bearer = (key: string) => ({ Authorization: 'Bearer ' + key })
const anthropicHeaders = (key: string) => ({ 'x-api-key': key, 'anthropic-version': '2023-06-01' })

export function supportsSearch(provider: Provider, id: string) {
  if (provider === 'openai') return /^(gpt-[45]|o[34])/.test(id) && !/nano|audio|realtime|deep-research|search-preview|codex|pro/.test(id)
  if (provider === 'anthropic') return /^claude-(?:[4-9]|(?:haiku|sonnet|opus)-[4-9]|3-[57]-sonnet)/.test(id)
  if (provider === 'google') return /^gemini-(?:2\.5|[3-9])/.test(id)
  return false
}

export const adapters: Record<Provider, Adapter> = {
  openai: {
    env: 'FOLIO_OPENAI_API_KEY',
    catalog: async (key, signal) => (await catalog('https://api.openai.com/v1/models', bearer(key), signal)).data,
    model: (apiKey, id) => createOpenAI({ apiKey }).responses(id),
    search: apiKey => ({ web_search: createOpenAI({ apiKey }).tools.webSearch({}) }),
    describe: ({ id }) => id && /^(gpt-[4-9]|o[1-9])/.test(id) &&
      !/audio|realtime|transcribe|tts|embedding|image|instruct|deep-research|search|codex/.test(id)
      ? { id, label: id, tools: true, search: supportsSearch('openai', id) } : undefined,
  },
  anthropic: {
    env: 'FOLIO_ANTHROPIC_API_KEY',
    catalog: async (key, signal) => {
      const items: CatalogItem[] = []
      let after = ''
      do {
        const url = new URL('https://api.anthropic.com/v1/models')
        if (after) url.searchParams.set('after_id', after)
        const page = await catalog(url.href, anthropicHeaders(key), signal)
        items.push(...page.data)
        after = page.has_more ? page.last_id : ''
      } while (after && items.length < 500)
      return items
    },
    model: (apiKey, id) => createAnthropic({ apiKey })(id),
    search: apiKey => ({ web_search: createAnthropic({ apiKey }).tools.webSearch_20250305({ maxUses: 3 }) }),
    describe: ({ id, display_name }) => id ? { id, label: display_name || id, tools: true, search: supportsSearch('anthropic', id) } : undefined,
  },
  google: {
    env: 'FOLIO_GOOGLE_API_KEY',
    catalog: async (key, signal) => {
      const items: CatalogItem[] = []
      let token = ''
      do {
        const url = new URL('https://generativelanguage.googleapis.com/v1beta/models')
        url.searchParams.set('pageSize', '100')
        if (token) url.searchParams.set('pageToken', token)
        const page = await catalog(url.href, { 'x-goog-api-key': key }, signal)
        items.push(...page.models)
        token = page.nextPageToken || ''
      } while (token && items.length < 500)
      return items
    },
    model: (apiKey, id) => createGoogleGenerativeAI({ apiKey })(id),
    search: apiKey => ({ google_search: createGoogleGenerativeAI({ apiKey }).tools.googleSearch({}) }),
    describe: ({ name, displayName, supportedGenerationMethods }) => {
      const id = name?.replace(/^models\//, '')
      return id && /^gemini-/.test(id) && !/image|tts|robotics|live|audio|computer-use/.test(id) &&
        supportedGenerationMethods?.includes('generateContent')
        ? { id, label: displayName || id, tools: true, search: supportsSearch('google', id) } : undefined
    },
  },
  openrouter: {
    env: 'FOLIO_OPENROUTER_API_KEY',
    catalog: async (key, signal) => {
      await catalog('https://openrouter.ai/api/v1/key', bearer(key), signal)
      return (await catalog('https://openrouter.ai/api/v1/models/user', bearer(key), signal)).data
    },
    model: (apiKey, id) => createOpenRouter({ apiKey }).chat(id),
    describe: ({ id, name, supported_parameters, architecture }) => id && architecture?.output_modalities?.includes('text')
      ? { id, label: name || id, tools: supported_parameters?.includes('tools') ?? false, search: false } : undefined,
  },
}

export function providerMessage(error: unknown) {
  const detail = error as { statusCode?: number; status?: number; code?: string; message?: string; cause?: unknown; data?: { error?: { code?: string; status?: string } } } | undefined
  const status = detail?.statusCode ?? detail?.status
  const description = [detail?.code, detail?.message, detail?.data?.error?.code, detail?.data?.error?.status].join(' ')
  if (/context.length|context window|too many tokens|maximum context|input length|prompt is too long/i.test(description) || status === 413)
    return 'This request exceeds the model’s context limit. Disable library context, start a new conversation, or choose a model with a larger context window.'
  if (status === 402 || /insufficient.quota|credit.balance|billing|insufficient.funds/i.test(description))
    return 'Your provider reported insufficient credits or a billing limit. Check billing or choose another provider.'
  if (status === 401 || status === 403 || /api.key.invalid|invalid api key|unauthenticated/i.test(description)) return 'The provider rejected access. Check your API key and model permissions in Settings.'
  if (status === 404 || /model.not.found|unsupported model/i.test(description)) return 'That model is unavailable. Refresh the model list in Settings and choose another model.'
  if (status === 429) return 'The provider rate limit was reached. Wait briefly or choose another model, then retry.'
  if (status === 400 || status === 422) return 'The provider rejected this request. Try without web search or choose a different model.'
  if (detail?.cause && !status && detail.cause !== error) return providerMessage(detail.cause)
  return 'Could not reach the AI provider or complete the response. Check your connection and retry.'
}
