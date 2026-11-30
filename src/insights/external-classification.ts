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
