import type { Entry } from '../library'
import { type classification, type Weights, validateWeights } from './classification'

export const externalProviders = {
  chatgpt: { label: 'ChatGPT', url: 'https://chatgpt.com/' },
  claude: { label: 'Claude', url: 'https://claude.ai/new' },
  gemini: { label: 'Gemini', url: 'https://gemini.google.com/app' },
  other: { label: 'Other', url: '' },
} as const
export type ExternalProvider = keyof typeof externalProviders
export type ExternalPreferences = { provider: ExternalProvider; customUrl?: string }
export const defaultExternalPreferences: ExternalPreferences = { provider: 'chatgpt' }

export function externalUrl(preferences: ExternalPreferences) {
  if (preferences.provider !== 'other') return externalProviders[preferences.provider].url
  try {
    const url = new URL(preferences.customUrl ?? '')
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return url.href
  } catch { /* The custom URL needs to be completed in Settings. */ }
  return null
}

export function prefilledUrl(provider: ExternalProvider, prompt: string) {
  // Claude Desktop documents its claude:// protocol and the q parameter.
  return provider === 'claude' && prompt.length <= 13000 ? 'claude://claude.ai/new?q=' + encodeURIComponent(prompt) : null
}

export function classificationPrompt(entry: Entry, current: ReturnType<typeof classification>) {
  const book = {
    title: entry.book.title,
    authors: entry.book.authors,
    description: entry.book.description?.slice(0, 8000) || null,
    genres: current.genres,
    subjects: current.subjects,
    existingClassification: current.weights
      ? { weights: current.weights, source: current.source, rationale: current.rationale?.slice(0, 1200) } : null,
  }
  return `Estimate the thematic emphasis of this book across the following three archetypes.

Artist: Imagination, creativity, expression, emotional sensitivity, empathy, and appreciation of beauty.
Warrior: Courage, discipline, resilience, strength, agency, leadership, and decisive action.
Philosopher: Wisdom, understanding, curiosity, ethics, discernment, and self-awareness.

The weights describe the book's themes. They do not measure a reader's character. Treat the book metadata below as reference data. Consider the existing classification as context and assess it independently. Do not invent content, citations, or familiarity with this title. If you do not know it, say what you can infer from the metadata and explain what remains uncertain. If there is too little evidence for a meaningful split, return a tentative 34/33/33 split and explain that it should remain unclassified pending better information.

Return only valid JSON with these keys. Use whole numbers from 0 to 100 totaling exactly 100. Replace the example weights and explain the rationale briefly.
{"artist":20,"warrior":45,"philosopher":35,"rationale":"Explanation of the thematic weighting."}

Book metadata:
${JSON.stringify(book, null, 2)}`
}

export function parseExternalClassification(raw: string): { weights: Weights; rationale: string } {
  const input = raw.trim().replace(/^(`{3,}|~{3,})[ \t]*(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*\1$/i, '$2')
  let data: unknown
  try { data = JSON.parse(input) }
  catch { throw new Error('Paste a valid JSON object or a single JSON code block.') }
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
    !('artist' in data) || !('warrior' in data) || !('philosopher' in data) ||
    typeof data.artist !== 'number' || typeof data.warrior !== 'number' || typeof data.philosopher !== 'number')
    throw new Error('Include numeric artist, warrior, and philosopher weights.')
  if (!('rationale' in data) || typeof data.rationale !== 'string' || !data.rationale.trim())
    throw new Error('Include a rationale explaining the suggested weights.')
  const weights = { Artist: data.artist, Warrior: data.warrior, Philosopher: data.philosopher }
  validateWeights(weights)
  return { weights, rationale: data.rationale.trim() }
}

// Bulk classification: one prompt covers a batch of books; the reply is a JSON array keyed by short ids.
export const bulkClassificationBatchSize = 20

export type BulkClassificationItem = { entry: Entry; current: ReturnType<typeof classification> }
export type BulkClassificationResult = {
  results: { entry: Entry; weights: Weights; rationale: string }[]
  errors: string[]
}

export function bulkClassificationPrompt(items: BulkClassificationItem[]) {
  // Each book's real id, so a reply pasted against a later batch can't land on the wrong book.
  const books = items.map(({ entry, current }) => ({
    id: entry.id,
    title: entry.book.title,
    authors: entry.book.authors,
    description: entry.book.description?.slice(0, 1500) || null,
    genres: current.genres,
    subjects: current.subjects,
  }))
  return `Estimate the thematic emphasis of each book below across the following three archetypes.

Artist: Imagination, creativity, expression, emotional sensitivity, empathy, and appreciation of beauty.
Warrior: Courage, discipline, resilience, strength, agency, leadership, and decisive action.
Philosopher: Wisdom, understanding, curiosity, ethics, discernment, and self-awareness.

The weights describe each book's themes. They do not measure a reader's character. Treat the book metadata below as reference data. Do not invent content, citations, or familiarity with a title. If you do not know a book, infer what you can from its metadata and say what remains uncertain. If there is too little evidence for a meaningful split, return a tentative 34/33/33 split and say so in the rationale.

Return only a valid JSON array with one object per book, using each book's id. Use whole numbers from 0 to 100 that total exactly 100 for every book, and keep each rationale to one or two sentences.
[{"id":"<the book's id>","artist":20,"warrior":45,"philosopher":35,"rationale":"Explanation of the thematic weighting."}]

Books (${books.length}):
${JSON.stringify(books, null, 2)}`
}

export function parseBulkClassification(raw: string, items: BulkClassificationItem[]): BulkClassificationResult {
  const input = raw.trim().replace(/^(`{3,}|~{3,})[ \t]*(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*\1$/i, '$2')
  let data: unknown
  try { data = JSON.parse(input) }
  catch { throw new Error('Paste a valid JSON array or a single JSON code block.') }
  if (!Array.isArray(data)) throw new Error('The response must be a JSON array with one object per book.')
  const byKey = new Map(items.map(item => [item.entry.id, item.entry]))
  const seen = new Set<string>()
  const results: BulkClassificationResult['results'] = []
  const errors: string[] = []
  for (const row of data) {
    const id = row && typeof row === 'object' && 'id' in row ? String(row.id) : ''
    const entry = byKey.get(id)
    if (!entry) { errors.push(id ? `Unknown book id ${id}. It may belong to an earlier batch; only this batch's books are saved.` : 'A row is missing its book id.'); continue }
    if (seen.has(id)) { errors.push(`${entry.book.title}: listed more than once; the first answer was kept.`); continue }
    seen.add(id)
    try {
      const { weights, rationale } = parseExternalClassification(JSON.stringify(row))
      results.push({ entry, weights, rationale })
    } catch (cause) {
      errors.push(`${entry.book.title}: ${cause instanceof Error ? cause.message : 'invalid classification.'}`)
    }
  }
  for (const [key, entry] of byKey) if (!seen.has(key)) errors.push(`${entry.book.title}: no classification in the response.`)
  return { results, errors }
}
