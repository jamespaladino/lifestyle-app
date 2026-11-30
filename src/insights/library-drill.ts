import { selectLibrary, emptyFilters, type Entry, type Status } from '../library'
import { classification, matchesArchetype, words, type ArchetypeFilter } from './classification'
import { datesMatch, filterValues, type DateRange, type InsightFilters } from './statistics'

export type LibraryClassFilters = { genre: string[]; subject: string[]; archetype: string[] }
export const emptyClassFilters: LibraryClassFilters = { genre: [], subject: [], archetype: [] }
export type DrillFacets = { status?: Status; year?: string; author?: string; genre?: string; subject?: string; archetype?: ArchetypeFilter }
export type InsightDrill = (label: string, ids: string[], facets?: DrillFacets) => void

export function matchesClassFilters(book: ReturnType<typeof classification>, filters: LibraryClassFilters) {
  return (!filters.genre.length || filters.genre.some(option => book.genres.some(value => words(value) === words(option))))
    && (!filters.subject.length || filters.subject.some(option => book.subjects.some(value => words(value) === words(option))))
    && (!filters.archetype.length || filters.archetype.some(option => matchesArchetype(book.archetypes, option as ArchetypeFilter)))
}

export function libraryDrillFilters(
  entries: Entry[], classes: ReadonlyMap<string, ReturnType<typeof classification>>,
  active: InsightFilters, label: string, ids: string[], clicked: DrillFacets = {},
) {
  const basic = {
    ...emptyFilters,
    status: clicked.status ? [clicked.status] : [...filterValues<Status>(active.status)],
    author: clicked.author ? [clicked.author] : [],
    year: clicked.year ? [clicked.year] : [],
    rating: [] as string[],
  }
  const classification: LibraryClassFilters = {
    genre: clicked.genre ? [clicked.genre] : [...filterValues(active.genre)],
    subject: clicked.subject ? [clicked.subject] : [...filterValues(active.subject)],
    archetype: clicked.archetype ? [clicked.archetype] : [...filterValues(active.archetype)],
  }
  const period: DateRange = { from: active.from, to: active.to }
  const exact = new Set(ids)
  const relevant = entries.filter(entry => exact.has(entry.id))
  // A chart's completion year can differ from older Library records, and
  // linked author records can group several names. Avoid excluding those books.
  for (const key of ['status', 'author', 'year'] as const) {
    if (selectLibrary(relevant, { ...emptyFilters, [key]: basic[key] }).length !== relevant.length) basic[key].length = 0
  }
  for (const key of ['genre', 'subject', 'archetype'] as const) {
    if (relevant.some(entry => {
      const book = classes.get(entry.id)
      return book && !matchesClassFilters(book, { ...emptyClassFilters, [key]: classification[key] })
    })) classification[key] = []
  }
  const matching = selectLibrary(entries.filter(entry => {
    const book = classes.get(entry.id)
    return book && datesMatch(entry, period) && matchesClassFilters(book, classification)
  }), basic)
  const needsSelection = !Object.keys(clicked).length || matching.length !== exact.size || matching.some(entry => !exact.has(entry.id))
  return { basic, classification, period, selection: needsSelection ? { label, ids: exact } : undefined }
}
