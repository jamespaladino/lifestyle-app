import { describe, expect, it } from 'vitest'
import { buildReadingContext, recentMessages } from '../src/ai/context'
import type { Message } from '../src/ai/types'
import { blankBook, blankReading, type Entry } from '../src/library'
import { adapters, providerMessage, ProviderError } from '../server/providers'

function entry(title: string, overrides: Partial<Entry> = {}): Entry {
  const dates = { created_at: '2026-01-01', updated_at: '2026-01-01' }
  return {
    ...blankReading, ...dates, id: title, book_id: title, status: 'finished',
    rating: 4, finished_year: 2025, notes: 'Personal observation',
    book: { ...blankBook, ...dates, id: title, title, authors: ['Example Author'],
      genres: ['Fiction'], description: 'Full description' },
    ...overrides,
  }
}

describe('Discover context', () => {
  it('includes library status and history while excluding notes and descriptions by default', () => {
    const data = [entry('Silent Fiction'), entry('Early Days', { status: 'reading', finished_year: null })]
    const context = buildReadingContext(data, { library: true, notes: false }, 'Silent Fiction')
    expect(context).toContain('"finishedByYear":{"2025":1}')
    expect(context).toContain('["Silent Fiction",["Example Author"],"Finished",2025,4,["Fiction"]]')
    expect(context).toContain('Currently Reading')
    expect(context).not.toMatch(/Personal observation|Full description/)
    expect(buildReadingContext(data, { library: false, notes: true }, '')).toBe('')
  })

  it('uses the latest attached record and only shares personal notes with library permission', () => {
    const original = entry('Old title')
    const updated = entry('Current title', { id: original.id, status: 'reading' })
    const attachment = { book: original.book, entryId: original.id }
    const context = buildReadingContext([updated], { library: false, notes: true, attachment }, '')
    expect(context).toMatch(/Current title.*Full description/)
    expect(context).not.toMatch(/Old title|Personal observation|Currently Reading/)
    expect(buildReadingContext([updated], { library: true, notes: true, attachment }, '')).toContain('Personal observation')
  })

  it('prioritizes relevant books within a bounded context and includes only relevant notes', () => {
    const books = Array.from({ length: 500 }, (_, index) => entry('Unrelated book ' + index))
    books.push(entry('Relevant Philosophy'))
    const context = buildReadingContext(books, { library: true, notes: true }, 'Compare Relevant Philosophy')
    expect(context.length).toBeLessThan(18_200)
    expect(context).toContain('of 501 books')
    expect(context.match(/Personal observation/g)).toHaveLength(1)
    expect(context.indexOf('Relevant Philosophy')).toBeLessThan(context.indexOf('Unrelated book'))
  })

  it('keeps the current question and omits failed assistant turns and oversized history', () => {
    const message = (role: Message['role'], content: string): Message =>
      ({ id: content.slice(0, 10), createdAt: '2026-01-01', role, content })
    const messages = [message('user', 'x'.repeat(25_000)), message('assistant', 'y'.repeat(2000)),
      message('user', 'Earlier question'), { ...message('assistant', 'Partial failure'), error: 'Rate limit' },
      message('user', 'Current question')]
    expect(recentMessages(messages)).toEqual([
      { role: 'user', content: 'Earlier question' }, { role: 'user', content: 'Current question' },
    ])
  })
})

describe('Discover provider adapters', () => {
  it('exposes web search and book tools only for supported catalog entries', () => {
    expect(adapters.openai.describe({ id: 'gpt-4.1-mini' })).toMatchObject({ tools: true, search: true })
    expect(adapters.openai.describe({ id: 'gpt-4o-realtime-preview' })).toBeUndefined()
    expect(adapters.google.describe({ name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }))
      .toMatchObject({ id: 'gemini-2.5-flash', search: true })
    expect(adapters.openrouter.describe({ id: 'example/chat', architecture: { output_modalities: ['text'] } }))
      .toMatchObject({ tools: false, search: false })
  })

  it('provides actionable errors without returning raw diagnostic content', () => {
    expect(providerMessage(new ProviderError(429, 'insufficient_quota'))).toMatch(/credits or a billing limit/)
    expect(providerMessage(new ProviderError(413))).toMatch(/context limit/)
    expect(providerMessage(new ProviderError(401))).toMatch(/Check your API key/)
    expect(providerMessage(new Error('secret test diagnostic'))).not.toContain('secret test diagnostic')
  })
})
