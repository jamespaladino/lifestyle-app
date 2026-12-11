// What the browser and the companion server exchange. Shared by both, so keep it free of browser- or Node-only code.

export type ModelTier = 'standard'

// The reading context for one request. The server turns it into the prompt; nothing else about the reader is sent.
export type ContextItem = {
  // A passage is the author's words; a note is the reader's own.
  kind: 'passage' | 'note'
  text: string
  pageNumber?: number
  chapter?: string
}
export type BookContext = {
  title: string
  authors: string[]
  publicationYear?: number
  description?: string
}
// Another book in the reader's library, sent only when they turn on library context.
export type LibraryBook = { title: string; authors: string[]; status: 'read' | 'reading'; rating?: number }
export type ChatTurn = { role: 'user' | 'assistant'; content: string }

export type ChatRequest = {
  tier: ModelTier
  feature: 'conversation'
  bookId?: string
  conversationId?: string
  book: BookContext
  context: ContextItem[]
  // The reader's own instruction for this book, when they have one and it is turned on for this conversation.
  angle?: string
  // Other books the reader has read or is reading, when library context is turned on.
  library?: LibraryBook[]
  // The most recent turns only; the full thread stays in the Notebook. The last turn is the reader's question.
  messages: ChatTurn[]
}

export type ChatUsage = {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  // Already counted in outputTokens; reported separately for information only.
  reasoningTokens: number
  costUsd: number
  durationMs: number
}

export type ChatEvent =
  | { type: 'text'; text: string }
  | { type: 'done'; provider: string; model: string; tier: ModelTier; usage: ChatUsage; warning?: string }
  | { type: 'error'; message: string }

// A photo the reader chose to have the AI read, when on-device reading falls short. Sent only on an explicit tap.
export type ImageReadRequest = { image: string; mediaType: 'image/jpeg' | 'image/png' | 'image/webp'; bookId?: string }
export type ImageReadResult = { text: string; model: string; usage: ChatUsage }

// Spending as the server's ledger records it: Folio's estimates, not the provider's invoice.
export type UsageSummary = {
  limitUsd: number
  todayUsd: number
  monthUsd: number
  totalUsd: number
  requests: number
  conversations: number
  perConversationUsd: number
  byModel: { name: string; costUsd: number; requests: number }[]
  byFeature: { name: string; costUsd: number; requests: number }[]
  // Only the computer running Folio can change the budget.
  canEditBudget: boolean
}

// The companion server's state, for the conversation screen.
export type CompanionStatus = {
  // False when no AI provider is configured on the server.
  available: boolean
  // True when this device must enter the access code first.
  locked: boolean
  provider: string
  budget: { limitUsd: number; spentUsd: number }
  message?: string
}
