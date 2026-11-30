import { describe, expect, it } from 'vitest'
import { demoEntries } from '../src/demo'
import { classification, createAssessment, isProcessed } from '../src/insights/classification'
import {
  bulkClassificationPrompt, classificationPrompt, externalUrl, parseBulkClassification, parseExternalClassification, prefilledUrl,
} from '../src/insights/external-classification'
import { emptyProfile } from '../src/insights/store'
import { exportProfile, profileMarkdown } from '../src/insights/export'

const valid = '{"artist":20,"warrior":45,"philosopher":35,"rationale":"Themes of resilience."}'

describe('external classification', () => {
  it.each([valid, '```JSON\n' + valid + '\n```', '~~~json\n' + valid + '\n~~~'])('reads valid JSON and Markdown fences', input => {
    expect(parseExternalClassification(input)).toEqual({
      weights: { Artist: 20, Warrior: 45, Philosopher: 35 }, rationale: 'Themes of resilience.',
    })
  })

  it.each([
    'bad', '[]', valid.replace('20', '"20"'), valid.replace('20', '-20'), valid.replace('20', '120'),
    valid.replace('45', '46'), valid.replace('Themes of resilience.', ''),
  ])('rejects invalid weights, fields, or rationale', input => {
    expect(() => parseExternalClassification(input)).toThrow()
  })

  it('builds a book-only prompt and uses the documented Claude Desktop link', () => {
    const [entry] = demoEntries()
    const book = { ...entry, notes: 'Private reading journal entry' }
    const prompt = classificationPrompt(book, classification(book, emptyProfile()))
    for (const value of [book.book.title, book.book.authors[0], book.book.genres[0], 'existingClassification', 'uncertain', '"rationale"'])
      expect(prompt).toContain(value)
    expect(prompt).not.toContain(book.notes)
    const uri = new URL(prefilledUrl('claude', prompt)!)
    expect(uri.protocol).toBe('claude:')
    expect(uri.searchParams.get('q')).toBe(prompt)
    expect(prefilledUrl('chatgpt', prompt)).toBeNull()
    expect(prefilledUrl('gemini', prompt)).toBeNull()
  })

  it('validates custom URLs and exports imported provider provenance', () => {
    expect(externalUrl({ provider: 'other', customUrl: 'javascript:alert(1)' })).toBeNull()
    expect(externalUrl({ provider: 'other', customUrl: 'https://user:password@example.com/' })).toBeNull()
    expect(externalUrl({ provider: 'other', customUrl: 'https://example.com' })).toBe('https://example.com/')
    const [entry] = demoEntries()
    const profile = emptyProfile()
    const { weights, rationale } = parseExternalClassification(valid)
    profile.books[entry.id] = {
      assessment: { ...createAssessment(weights, 'external-ai', rationale, '2026-01-01'), provider: { id: 'gemini', model: 'Example model' } },
    }
    expect(exportProfile([entry], profile).books[0]).toMatchObject({
      weights, rationale, source: 'external-ai', provider: { id: 'gemini', model: 'Example model' }, updatedAt: '2026-01-01',
    })
    expect(profileMarkdown([entry], profile)).toContain('external-ai · Gemini · Example model')
  })

  it('builds a bulk prompt with short ids and reads per-book answers', () => {
    const items = demoEntries().slice(0, 3).map(entry => ({ entry, current: classification(entry, emptyProfile()) }))
    const prompt = bulkClassificationPrompt(items)
    const [first, second, third] = items.map(item => item.entry.id)
    expect(prompt).toContain(`"id": "${first}"`)
    expect(prompt).toContain(`"id": "${third}"`)
    expect(prompt).toContain(items[2].entry.book.title)
    const reply = '```json\n' + JSON.stringify([
      { id: first, artist: 20, warrior: 45, philosopher: 35, rationale: 'Resilience.' },
      { id: second, artist: 50, warrior: 50, philosopher: 10, rationale: 'Bad total.' },
      { id: first, artist: 10, warrior: 10, philosopher: 80, rationale: 'Duplicate.' },
      { id: 'from-an-earlier-batch', artist: 10, warrior: 10, philosopher: 80, rationale: 'Unknown.' },
    ]) + '\n```'
    const { results, errors } = parseBulkClassification(reply, items)
    expect(results).toEqual([{ entry: items[0].entry, weights: { Artist: 20, Warrior: 45, Philosopher: 35 }, rationale: 'Resilience.' }])
    expect(errors).toHaveLength(4)
    expect(errors.join(' ')).toContain(items[2].entry.book.title + ': no classification')
    expect(() => parseBulkClassification(`{"id":"${first}"}`, items)).toThrow('JSON array')
  })

  it('treats stored assessments as processed, including ones marked unclassified', () => {
    const [entry] = demoEntries()
    const profile = emptyProfile()
    expect(isProcessed(classification(entry, profile))).toBe(false)
    profile.books[entry.id] = { assessment: createAssessment(null, 'manual') }
    expect(isProcessed(classification(entry, profile))).toBe(true)
    profile.books[entry.id] = { assessment: createAssessment({ Artist: 50, Warrior: 25, Philosopher: 25 }, 'external-ai', 'Why.') }
    expect(isProcessed(classification(entry, profile))).toBe(true)
  })
})
