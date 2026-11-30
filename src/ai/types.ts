import type { Metadata } from '../library'

export const providers = {
  openai: 'OpenAI', anthropic: 'Anthropic', google: 'Google Gemini', openrouter: 'OpenRouter',
} as const

export type Provider = keyof typeof providers
export type Model = { id: string; label: string; tools: boolean; search: boolean }
export type Recommendation = {
  title: string; authors: string[]; rationale: string; themes: string[]; connections: string[]
  publicationYear?: number | null; isbn?: string | null
}
export type Source = { title: string; url: string }
export type Usage = { inputTokens?: number; outputTokens?: number }

export type Message = {
  id: string; role: 'user' | 'assistant'; content: string; createdAt: string
  provider?: Provider; model?: string; recommendations?: Recommendation[]
  sources?: Source[]; searched?: boolean; usage?: Usage; error?: string; stopped?: boolean
}
export type Attachment = { entryId?: string; book: Metadata }
export type ContextOptions = { library: boolean; notes: boolean; attachment?: Attachment }
export type Conversation = ContextOptions & {
  id: string; title: string; createdAt: string; updatedAt: string
  provider: Provider; model: string; search: boolean; messages: Message[]
}
export type ExternalAI = 'ChatGPT' | 'Claude' | 'Gemini' | 'Clipboard only'
export type Preferences = {
  provider: Provider; models: Partial<Record<Provider, string>>
  library: boolean; notes: boolean; external: ExternalAI; instructions: string
}

export type ChatRequest = {
  provider: Provider; model: string; search: boolean; context: string; instructions: string
  messages: Pick<Message, 'role' | 'content'>[]
}

export type ChatEvent =
  | { type: 'text'; text: string }
  | { type: 'books'; books: Recommendation[] }
  | { type: 'source'; source: Source }
  | { type: 'searched' }
  | { type: 'done'; usage: Usage; warning?: string }
  | { type: 'error'; message: string }

export const externalApps = {
  ChatGPT: 'https://chatgpt.com/', Claude: 'https://claude.ai/', Gemini: 'https://gemini.google.com/',
  'Clipboard only': '',
} as const
