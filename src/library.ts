export const statuses = { want: 'To Read', reading: 'Reading', finished: 'Read', dnf: 'Did Not Finish' } as const
export const sorts = { added: 'Recently added', finished: 'Recently read', title: 'Title', author: 'Author', rating: 'Rating', publication: 'Publication year' } as const
export type Status = keyof typeof statuses
export type Sort = keyof typeof sorts
export type Preferences = {
  theme: 'light' | 'dark' | 'system'
  preferred_library_view: 'grid' | 'list'
  preferred_sort_order: Sort
}
export const defaults: Preferences = { theme: 'system', preferred_library_view: 'grid', preferred_sort_order: 'added' }

export interface Metadata {
  external_source: string | null
  external_id: string | null
  title: string
  subtitle: string | null
  authors: string[]
  description: string | null
  cover_url: string | null
  publication_year: number | null
  isbn: string | null
  page_count: number | null
  genres: string[]
  subjects: string[]
}
export interface Reading {
  status: Status
  rating: number | null
  notes: string
  started_at: string | null
  finished_at: string | null
  finished_year: number | null
}
export type Book = Metadata & { id: string; created_at: string; updated_at: string }
export type Entry = Reading & { id: string; book_id: string; created_at: string; updated_at: string; book: Book }

export const blankBook: Metadata = {
  external_source: null, external_id: null, title: '', subtitle: null, authors: [],
  description: null, cover_url: null, publication_year: null, isbn: null, page_count: null, genres: [], subjects: [],
}
export const blankReading: Reading = {
  status: 'want', rating: null, notes: '', started_at: null, finished_at: null, finished_year: null,
}

export function localToday() {
  const date = new Date()
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('-')
}

export function changeStatus(entry: Reading, status: Status): Reading {
  if (status === entry.status) return entry
  const date = status === 'finished' ? localToday() : null
  return { ...entry, status, finished_at: date, finished_year: date ? Number(date.slice(0, 4)) : null }
}

export function readingFields(entry: Reading): Reading {
  const { status, rating, notes, started_at, finished_at, finished_year } = entry
  return { status, rating, notes, started_at, finished_at, finished_year }
}

export function normalize(value: string) {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
}

function isbnIdentity(isbn: string | null) {
  const digits = (isbn ?? '').replace(/[^0-9xX]/g, '').toUpperCase()
  if (digits.length === 10) {
    const body = '978' + digits.slice(0, 9)
    const sum = [...body].reduce((total, n, i) => total + Number(n) * (i % 2 ? 3 : 1), 0)
    return body + ((10 - sum % 10) % 10)
  }
  return digits
}

function authorMatches(a: string, b: string) {
  if (normalize(a) === normalize(b)) return true
  const parts = (value: string) => value.trim().split(/\s+/).map(normalize).filter(Boolean)
  const left = parts(a)
  const right = parts(b)
  return left.length > 1 && right.length > 1 && left.at(-1) === right.at(-1) && left[0][0] === right[0][0]
}

export function duplicate(a: Metadata, b: Metadata) {
  if (a.external_id && a.external_source === b.external_source && a.external_id === b.external_id) return true
  const isbn = isbnIdentity(a.isbn)
  if (isbn && isbn === isbnIdentity(b.isbn)) return true
  return !!normalize(a.title) && normalize(a.title) === normalize(b.title) &&
    (!a.authors.length || !b.authors.length || a.authors.some(author => b.authors.some(other => authorMatches(author, other))))
}

export interface Filters {
  query: string
  status: Status | ''
  author: string
  genre: string
  year: string
  rating: string
  needsReview: boolean
}
export const emptyFilters: Filters = { query: '', status: '', author: '', genre: '', year: '', rating: '', needsReview: false }

type Facets = Pick<Filters, 'status' | 'author' | 'genre' | 'year' | 'rating'>
export type LibraryFilters = Omit<Filters, keyof Facets> & {
  [Key in keyof Facets]: Facets[Key] | readonly Facets[Key][]
}

function matchesFacet<T extends string>(values: T | readonly T[], test: (option: T) => boolean) {
  return typeof values === 'string' ? !values || test(values) : !values.length || values.some(test)
}

export function selectLibrary(entries: Entry[], filters: LibraryFilters = emptyFilters, sort: Sort = 'added') {
  const words = filters.query.trim().toLowerCase().split(/\s+/).map(normalize).filter(Boolean)
  const result = entries.filter(({ book, ...entry }) => {
    const haystack = normalize([book.title, book.subtitle, ...book.authors, book.isbn].join(' '))
    return words.every(word => haystack.includes(word)) &&
      matchesFacet(filters.status, status => entry.status === status) &&
      matchesFacet(filters.author, author => book.authors.includes(author)) &&
      matchesFacet(filters.genre, genre => book.genres.includes(genre)) &&
      matchesFacet(filters.year, year => year === 'unknown' ? entry.status === 'finished' && !entry.finished_year : String(entry.finished_year) === year) &&
      matchesFacet(filters.rating, rating => String(entry.rating) === rating)
  })
  const completion = (entry: Entry) => entry.finished_at ?? (entry.finished_year ? String(entry.finished_year).padStart(4, '0') : '')
  const compare: Record<Sort, (a: Entry, b: Entry) => number> = {
    added: (a, b) => b.created_at.localeCompare(a.created_at),
    finished: (a, b) => completion(b).localeCompare(completion(a)),
    title: (a, b) => a.book.title.localeCompare(b.book.title),
    author: (a, b) => (a.book.authors[0] ?? '\uffff').localeCompare(b.book.authors[0] ?? '\uffff'),
    rating: (a, b) => (b.rating ?? 0) - (a.rating ?? 0),
    publication: (a, b) => (b.book.publication_year ?? -Infinity) - (a.book.publication_year ?? -Infinity),
  }
  return result.sort((a, b) => compare[sort](a, b) || a.book.title.localeCompare(b.book.title))
}
