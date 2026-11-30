import { afterEach, describe, expect, it, vi } from 'vitest'
import { blankBook, blankReading, type Entry } from '../src/library'
import { authorRecordId, classification, createAssessment, matchesWeightBand, normalizeWeights, rebalanceWeights } from '../src/insights/classification'
import { createProfileStore, decodeProfile, emptyProfile, formatRule, parseRules } from '../src/insights/store'
import { libraryDrillFilters } from '../src/insights/library-drill'
import { datesMatch, defaultInsightFilters, readingStatistics } from '../src/insights/statistics'
import { exportJson, exportMarkdown, parseMarkdown } from '../src/markdown'
import { lookupBookAuthor } from '../src/open-library'

const stamp = '2025-01-01T00:00:00Z'
function book(id: string, metadata: Partial<Entry['book']> = {}, reading: Partial<Entry> = {}): Entry {
  return {
    ...blankReading, id, book_id: id, status: 'finished', finished_year: 2025, created_at: stamp, updated_at: stamp,
    ...reading, book: { ...blankBook, id, title: id, authors: ['Example Author'], created_at: stamp, updated_at: stamp, ...metadata },
  }
}

describe('classification', () => {
  it('matches normalized whole phrases from metadata or custom tags and combines mappings', () => {
    const entry = book('Journal', { subjects: ['José and Stoicism', 'poetry'], description: 'A study in martial-arts.' })
    expect(classification(entry, emptyProfile())).toMatchObject({
      archetypes: ['Artist', 'Warrior', 'Philosopher'], source: 'rule-based', matchedRules: expect.arrayContaining(['martial arts', 'poetry', 'stoicism']),
    })
    expect(classification(book('Multipurpose resourcer'), emptyProfile())).toMatchObject({ source: null, classified: false, weights: null, archetypes: [] })
    const profile = { ...emptyProfile(), books: { Journal: { tags: ['Écologie'] } }, rules: parseRules('ecologie = Philosopher') }
    expect(classification(entry, profile)).toMatchObject({ source: 'rule-based', archetypes: ['Philosopher'] })
    expect(() => parseRules('Ecology = Scholar')).toThrow('Rule 1')
  })

  it('keeps manual overrides after changes to metadata and rules, including deliberately empty assignments', () => {
    const entry = book('Journal', { genres: ['Poetry'], subjects: ['Ethics'] })
    const profile = { ...emptyProfile(), books: { Journal: { genres: ['Essays'], assessment: createAssessment(null, 'manual') } }, rules: parseRules('Ethics = Philosopher') }
    expect(classification(entry, profile)).toMatchObject({ genres: ['Essays'], source: 'manual', archetypes: [] })
    expect(classification(book('Journal', { genres: ['Fiction'], subjects: ['History'] }), profile)).toMatchObject({
      genres: ['Essays'], subjects: ['History'], source: 'manual', genresSource: 'manual', archetypes: [],
    })
  })
})

describe('reading statistics', () => {
  const entries = [
    book('a', { subjects: ['Poetry', 'poetry'], genres: ['Fiction'], authors: ['One', 'Two'] }, { rating: 5, finished_at: '2025-06-12' }),
    book('b', { subjects: ['Stoicism'], authors: ['Two', 'Three'] }, { rating: 3 }),
    book('c', { authors: [] }, { finished_year: null }),
    book('d', { genres: ['Psychology'] }, { status: 'reading', started_at: '2026-02-10', finished_year: null }),
    book('e', { genres: ['Adventure'] }, { status: 'want', finished_year: null }),
  ]

  it('aggregates unequal book weights and reports coverage, missing data, and counts', () => {
    const profile = emptyProfile()
    profile.authors[authorRecordId(entries[0], 'One')] = { gender: 'Woman', nationality: 'France' }
    const stats = readingStatistics(entries, profile, defaultInsightFilters, 2025)
    expect(stats.finished).toBe(3)
    expect(stats.finishedThisYear).toBe(2)
    expect(stats.averageRating).toBe(4)
    expect(stats.archetype.classified).toBe(2)
    expect(stats.archetype.weights.map(row => row.share)).toEqual([0.5, 0.125, 0.375])
    expect(stats.subjects.find(row => row.label === 'Poetry')?.ids).toEqual(['a'])
    expect(stats.authors[0]).toMatchObject({ label: 'Two', count: 2, ids: ['a', 'b'] })
    expect(stats.genders).toContainEqual({ label: 'Unknown', count: 2, ids: ['a', 'b'] })
    expect(stats.nationalities).toContainEqual({ label: 'France', count: 1, ids: ['a'] })
    expect(stats.evolution.map(row => [row.year, row.count])).toEqual([[null, 1], [2025, 2]])
    expect(stats.authoredBooks).toBe(2)
    expect(stats.observations).toContain('1 of 3 books in this selection have no assigned archetype.')
  })

  it('filters by date precision, status, and facets and separates mixed-status exposure', () => {
    const year = { from: '2025-01-01', to: '2025-12-31' }
    const week = { from: '2025-06-09', to: '2025-06-15' }
    expect(entries.filter(item => datesMatch(item, week)).map(item => item.id)).toEqual(['a'])
    expect(entries.filter(item => datesMatch(item, year)).map(item => item.id)).toEqual(['a', 'b', 'e'])
    const filter = (overrides: Partial<typeof defaultInsightFilters>) => readingStatistics(entries, emptyProfile(), { ...defaultInsightFilters, ...overrides })
    expect(filter({ ...year, subject: 'stoicism', archetype: 'Warrior' }).selected).toEqual(['b'])
    expect(filter({ ...week, genre: 'fiction' }).selected).toEqual(['a'])
    expect(filter({ status: 'want' }).selected).toEqual(['e'])
    expect(filter({ status: '', from: '2026-01-01' }).selected).toEqual(['d'])
    expect(filter({ status: '' }).exposureByStatus.map(row => [row.status, row.total])).toEqual([['want', 1], ['reading', 1], ['finished', 3]])
  })
})

it('adopts local Phase 1 entries without changing legacy storage and isolates profiles per account', () => {
  const entry = book('Legacy')
  const existing = JSON.stringify({ entries: [entry], preferences: { theme: 'dark' } })
  const database = new Map([['folio-library-v1', existing]])
  const storage = { getItem: (key: string) => database.get(key) ?? null, setItem: (key: string, value: string) => { database.set(key, value) } }
  const store = createProfileStore('demo', storage)
  expect(store.load()).toEqual(emptyProfile())
  database.set(store.key, JSON.stringify({ ...emptyProfile(), books: { Legacy: { tags: ['reviewed'], archetypes: ['Artist'] } } }))
  expect(createProfileStore('demo', storage).load().books.Legacy).toEqual({
    tags: ['reviewed'], assessment: { weights: { Artist: 100, Warrior: 0, Philosopher: 0 }, source: 'manual', updatedAt: null },
  })
  store.update(profile => profile)
  expect(database.get(store.key)).not.toContain('"archetypes"')
  expect(createProfileStore('other', storage).load()).toEqual(emptyProfile())
  expect(database.get('folio-library-v1')).toBe(existing)
  expect(classification(entry, store.load()).source).toBe('manual')
})

it('exports classification and author provenance in JSON and Markdown while preserving display and import behavior', () => {
  const entry = book('A book', { subjects: ['Poetry'], genres: ['Essays'] })
  const profile = emptyProfile()
  profile.books[entry.id] = { tags: ['Favorites'], perspectives: ['Caribbean'], assessment: createAssessment({ Artist: 75, Warrior: 25, Philosopher: 0 }, 'manual', 'Mainly literary craft', stamp) }
  profile.authors[authorRecordId(entry, 'Example Author')] = { nationality: 'Canadian' }
  const json = JSON.parse(exportJson([entry], profile))
  expect(json).toMatchObject({ version: 2, library: [entry], profile: { books: [{
    entryId: entry.id, tags: ['Favorites'], archetypes: ['Artist', 'Warrior'], weights: { Artist: 75, Warrior: 25, Philosopher: 0 }, source: 'manual', updatedAt: stamp, rationale: 'Mainly literary craft',
    authors: [{ nationality: 'Canadian', gender: 'Unknown', source: null }],
  }], statistics: { finished: 1 } } })
  const markdown = exportMarkdown([entry], false, profile)
  expect(markdown).toMatch(/Reading profile[\s\S]*Poetry[\s\S]*Favorites[\s\S]*Artist 75%[\s\S]*Mainly literary craft[\s\S]*Canadian/)
  expect(parseMarkdown(markdown)).toMatchObject([{ title: 'A book', status: 'finished' }])
})

afterEach(() => vi.unstubAllGlobals())
it('matches an explicit linked author record and caches lookup without inferring demographics', async () => {
  const fetch = vi.fn(async (url: string) => Response.json(url.includes('/works/') ? {
    authors: [{ author: { key: '/authors/OL7654321A' } }],
  } : { name: 'Example Author', bio: 'Born in Vancouver. She is a writer.' }))
  vi.stubGlobal('fetch', fetch)
  const linked = book('Linked', { external_source: 'open_library', external_id: 'OL7654321W' }).book
  const result = await lookupBookAuthor(linked, 'Example Author')
  await lookupBookAuthor(linked, 'Example Author')
  expect(result).toMatchObject({ name: 'Example Author', source: 'https://openlibrary.org/authors/OL7654321A', gender: undefined, nationality: undefined })
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('finds unclassified books with or without a manual empty assignment', () => {
  const entries = [book('No match'), book('Manual', { subjects: ['Poetry'] }), book('Automatic', { subjects: ['Ethics'] }),
    book('Queued', {}, { status: 'want' })]
  const profile = emptyProfile()
  profile.books.Manual = { assessment: createAssessment(null, 'manual') }
  const stats = readingStatistics(entries, profile, { ...defaultInsightFilters, archetype: 'unclassified' })
  expect(stats.selected).toEqual(['No match', 'Manual'])
  expect(stats.archetype.unclassifiedIds).toEqual(stats.selected)
  expect(stats.archetype.classified).toBe(0)
})

it('normalizes whole percentages deterministically and validates manual assessments', () => {
  expect(normalizeWeights({ Artist: 1, Warrior: 1, Philosopher: 1 })).toEqual({ Artist: 34, Warrior: 33, Philosopher: 33 })
  expect(normalizeWeights({ Artist: 90, Warrior: 60, Philosopher: 0 })).toEqual({ Artist: 60, Warrior: 40, Philosopher: 0 })
  expect(normalizeWeights({ Artist: 0, Warrior: 0, Philosopher: 0 })).toBeNull()
  expect(() => createAssessment({ Artist: 51, Warrior: 50, Philosopher: 0 }, 'manual')).toThrow(/total 100%/)
  expect(createAssessment({ Artist: 50.5, Warrior: 49.5, Philosopher: 0 }, 'external-ai').weights?.Artist).toBe(50.5)
  const weights = { Artist: 75, Warrior: 25, Philosopher: 0 }
  expect(matchesWeightBand(weights, 'Artist', '75')).toBe(true)
  expect(matchesWeightBand(weights, 'Warrior', '1')).toBe(false)
  expect(matchesWeightBand(weights, 'Philosopher', '0')).toBe(true)
  expect(matchesWeightBand(null, 'Philosopher', '0')).toBe(false)
})

it('combines weighted rules and keeps the classification update date and override provenance', () => {
  const rules = parseRules('Stoicism = Philosopher: 75, Warrior: 25\nEthics = Philosopher: 50')
  expect(parseRules(rules.map(formatRule).join('\n'))).toEqual(rules)
  const entry = book('Stoicism', { subjects: ['Ethics'] })
  const profile = { ...emptyProfile(), rules, rulesUpdatedAt: '2025-03-10T00:00:00Z' }
  expect(classification(entry, profile)).toMatchObject({
    weights: { Artist: 0, Warrior: 17, Philosopher: 83 }, updatedAt: profile.rulesUpdatedAt, source: 'rule-based',
  })
  const assessment = createAssessment({ Artist: 60, Warrior: 40, Philosopher: 0 }, 'manual', 'Explores practice through art', stamp)
  expect(classification(entry, { ...profile, books: { Stoicism: { assessment } } })).toMatchObject(assessment)
})

it('migrates legacy custom rules and empty manual classifications', () => {
  const profile = decodeProfile(JSON.stringify({
    version: 1, books: { blank: { archetypes: [] } }, authors: {},
    rules: [{ keyword: 'Ethics', archetypes: ['Warrior', 'Philosopher'] }],
  }))
  expect(profile.rules).toEqual([{ keyword: 'Ethics', points: { Warrior: 50, Philosopher: 50 } }])
  expect(classification(book('blank', { subjects: ['Ethics'] }), profile)).toMatchObject({ classified: false, source: 'manual' })
})

it('combines checked Insights options within groups and intersects the groups', () => {
  const entries = [
    book('poetry', { genres: ['Poetry'], subjects: ['Poetry'] }),
    book('fiction', { genres: ['Fiction'] }),
    book('philosophy', { genres: ['Philosophy'], subjects: ['Ethics'] }, { status: 'want' }),
    book('essays', { genres: ['Essays'], subjects: ['Ethics'] }, { status: 'reading' }),
  ]
  const result = readingStatistics(entries, emptyProfile(), {
    ...defaultInsightFilters, status: ['finished', 'want'], genre: ['poetry', 'philosophy'],
    archetype: ['Artist', 'Philosopher'],
  })
  expect(result.selected).toEqual(['poetry', 'philosophy'])
  expect(result.exposureByStatus.map(row => row.status)).toEqual(['want', 'finished'])
})

it('maps a standard chart drill-down to Library facets and preserves exact results for unmatched facets', () => {
  const entries = [
    book('poem', { genres: ['Poetry'], subjects: ['Poetry'] }),
    book('fiction', { genres: ['Fiction'] }),
    book('queued', { genres: ['Poetry'] }, { status: 'want' }),
  ]
  const classes = new Map(entries.map(entry => [entry.id, classification(entry, emptyProfile())]))
  const standard = libraryDrillFilters(entries, classes, defaultInsightFilters, 'Poetry', ['poem'], { genre: 'Poetry' })
  expect(standard.basic.status).toEqual(['finished'])
  expect(standard.classification.genre).toEqual(['Poetry'])
  expect(standard.selection).toBeUndefined()
  const country = libraryDrillFilters(entries, classes, defaultInsightFilters, 'Author nationality · Ireland', ['poem'])
  expect(country.selection).toEqual({ label: 'Author nationality · Ireland', ids: new Set(['poem']) })
})

it('keeps the moved archetype and redistributes the other weights in five-point steps', () => {
  expect(rebalanceWeights({ Artist: 50, Warrior: 40, Philosopher: 10 }, 'Artist', 75))
    .toEqual({ Artist: 75, Warrior: 20, Philosopher: 5 })
  expect(rebalanceWeights({ Artist: 100, Warrior: 0, Philosopher: 0 }, 'Artist', 90))
    .toEqual({ Artist: 90, Warrior: 5, Philosopher: 5 })
  expect(rebalanceWeights({ Artist: 50.5, Warrior: 24.5, Philosopher: 25 }, 'Warrior', 100))
    .toEqual({ Artist: 0, Warrior: 100, Philosopher: 0 })
})
