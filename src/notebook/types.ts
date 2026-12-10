// Notebook data model: a reader's engagement with one book, stored on this device in IndexedDB.
// `bookId` is the library entry id (Entry.id), the same key highlights have always used.

export type Asset = {
  id: string
  mimeType: string
  blob: Blob
  width: number
  height: number
  sizeBytes: number
  createdAt: string
}

export type CaptureMethod = 'camera' | 'upload' | 'drop' | 'paste-image' | 'paste-text' | 'manual' | 'imported'

export type Passage = {
  id: string
  bookId: string
  assetId?: string
  originalOcrText?: string
  correctedText: string
  pageNumber?: number
  chapter?: string
  captureMethod: CaptureMethod
  // How the text was read, when it came from a photo. AI recognition is recorded so it isn't repeated.
  recognition?: { engine: 'tesseract' | 'ai'; language: string; confidence?: number; durationMs?: number }
  createdAt: string
  updatedAt: string
}

export type EntryType = 'conversation' | 'highlight' | 'note'

// Highlights are shown as one kind of entry: 'highlight' quotes a passage, 'note' is the reader's words alone.
export const highlightColors = ['yellow', 'green', 'blue', 'pink', 'purple'] as const
export type HighlightColor = typeof highlightColors[number]

export type NotebookEntry = {
  id: string
  bookId: string
  type: EntryType
  title: string
  // Highlight: the reader's annotation. Note: the note itself. Conversation: unused.
  content: string
  passageIds: string[]
  conversationId?: string
  // Notes can point at a page without quoting a passage.
  pageNumber?: number
  chapter?: string
  // Highlights only; unset shows as yellow.
  color?: HighlightColor
  createdAt: string
  updatedAt: string
}

export type ModelTier = 'standard' | 'deep'

export type Conversation = {
  id: string
  bookId: string
  title: string
  passageIds: string[]
  // Highlights and notes the reader chose to include as context.
  contextEntryIds: string[]
  readingAngleEnabled: boolean
  libraryContextEnabled: boolean
  createdAt: string
  updatedAt: string
}

export type Usage = {
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  reasoningTokens?: number
  costUsd?: number
  durationMs?: number
}

export type Message = {
  id: string
  conversationId: string
  role: 'user' | 'assistant'
  content: string
  attachedPassageIds: string[]
  provider?: string
  model?: string
  modelTier?: ModelTier
  // An assistant reply that was regenerated points at the reply it replaced.
  replaces?: string
  error?: string
  stopped?: boolean
  createdAt: string
  usage?: Usage
}

export type ReadingAngle = { bookId: string; text: string; enabled: boolean; updatedAt: string }

export type UsageRecord = Usage & {
  id: string
  createdAt: string
  provider: string
  model: string
  tier: ModelTier
  feature: string
  bookId?: string
  conversationId?: string
}

export const notebookLimits = { text: 20000, title: 200, page: 100000, chapter: 200, angle: 600 } as const
