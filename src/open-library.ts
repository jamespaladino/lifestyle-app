import { blankBook, duplicate, normalize, type Metadata } from './library'

type Document = {
  key: string; title: string; subtitle?: string; author_name?: string[]; first_publish_year?: number
  cover_i?: number; isbn?: string[]; edition_key?: string[]; number_of_pages_median?: number
}
type Work = { description?: string | { value?: string }; subjects?: string[]; covers?: number[] }
type Edition = {
  key?: string; title?: string; subtitle?: string; number_of_pages?: number; isbn_13?: string[]; isbn_10?: string[]
  works?: { key: string }[]; authors?: { key: string }[]; covers?: number[]; publish_date?: string
}
export type Result = { book: Metadata; edition?: string }

const origin = 'https://openlibrary.org'
const fields = 'key,title,subtitle,author_name,first_publish_year,cover_i,isbn,edition_key,number_of_pages_median'
const searches = new Map<string, Result[]>()
const details = new Map<string, Metadata>()

function cache<T>(map: Map<string, T>, key: string, value: T) {
  if (map.size >= 150) map.delete(map.keys().next().value!)
  map.set(key, value)
  return value
}

async function get<T>(path: string, signal?: AbortSignal): Promise<T>
async function get<T>(path: string, signal: AbortSignal | undefined, allowMissing: true): Promise<T | null>
async function get<T>(path: string, signal?: AbortSignal, allowMissing = false): Promise<T | null> {
  const timeout = AbortSignal.timeout(12000)
  const abort = signal ? AbortSignal.any([signal, timeout]) : timeout
  const response = await fetch(origin + path, { signal: abort })
  if (allowMissing && response.status === 404) return null
  if (!response.ok) throw new Error('Open Library is temporarily unavailable. Try again in a moment.')
  return response.json() as Promise<T>
}

export async function searchBooks(query: string, signal?: AbortSignal): Promise<Result[]> {
  const input = query.trim().replace(/\s+/g, ' ')
  const isbnInput = input.replace(/^ISBN(?:-1[03])?\s*:?\s*/i, '').replace(/[\s-]/g, '').toUpperCase()
  const isbn = /^(?:\d{9}[\dX]|\d{13})$/.test(isbnInput) ? isbnInput : null
  const key = isbn ?? input.toLowerCase()
  const existing = searches.get(key)
  if (existing) return existing
  const params = new URLSearchParams({ fields, limit: '12', q: isbn ? 'isbn:' + isbn : input })
  const data = await get<{ docs: Document[] }>('/search.json?' + params, signal)
  const results: Result[] = (data.docs ?? []).filter(doc => doc.key && doc.title).map(doc => ({
    book: { ...blankBook, external_source: 'open_library', external_id: doc.key.split('/').at(-1) ?? null,
      title: doc.title, subtitle: doc.subtitle ?? null, authors: doc.author_name ?? [], publication_year: doc.first_publish_year ?? null,
      isbn: isbn ?? doc.isbn?.[0] ?? null, page_count: doc.number_of_pages_median ?? null,
      cover_url: doc.cover_i ? cover(doc.cover_i) : null },
    edition: isbn ? undefined : doc.edition_key?.[0],
  }))
  if (isbn && !results.length) {
    const result = await lookupIsbn(isbn, signal)
    if (result) results.push(result)
  }
  return results.length ? cache(searches, key, results) : results
}

async function lookupIsbn(isbn: string, signal?: AbortSignal): Promise<Result | undefined> {
  const edition = await get<Edition>('/isbn/' + isbn + '.json', signal, true)
  if (!edition?.title) return
  const authors = await Promise.allSettled((edition.authors ?? [])
    .filter(({ key }) => /^\/authors\/OL\d+A$/.test(key))
    .map(({ key }) => get<AuthorRecord>(key + '.json', signal)))
  signal?.throwIfAborted()
  const coverId = edition.covers?.find(id => id > 0)
  const year = edition.publish_date?.match(/\b\d{4}\b/)?.[0]
  return {
    edition: edition.key?.split('/').at(-1),
    book: {
      ...blankBook, external_source: 'open_library', external_id: edition.works?.[0]?.key.split('/').at(-1) ?? null,
      title: edition.title, subtitle: edition.subtitle ?? null, isbn, page_count: edition.number_of_pages ?? null,
      authors: authors.flatMap(author => author.status === 'fulfilled' && author.value.name ? [author.value.name] : []),
      publication_year: year ? Number(year) : null, cover_url: coverId ? cover(coverId) : null,
    },
  }
}

function cover(id: number) {
  return 'https://covers.openlibrary.org/b/id/' + id + '-L.jpg?default=false'
}

export async function bookDetails(result: Result, signal?: AbortSignal): Promise<Metadata> {
  const { book, edition } = result
  if (!book.external_id) return book
  const key = [book.external_id, edition, book.isbn].join(':')
  const existing = details.get(key)
  if (existing) return existing
  const [workResponse, editionResponse] = await Promise.allSettled([
    get<Work>('/works/' + encodeURIComponent(book.external_id) + '.json', signal),
    edition ? get<Edition>('/books/' + encodeURIComponent(edition) + '.json', signal) : Promise.resolve(undefined),
  ])
  if (workResponse.status === 'rejected') throw workResponse.reason
  const work = workResponse.value
  const editionData = editionResponse.status === 'fulfilled' ? editionResponse.value : undefined
  const subjects = [...new Set(work.subjects ?? [])]
  const genres = subjects.filter(subject => /^(?:fiction|history|biography|poetry|philosophy|fantasy|science fiction|psychology|memoir|drama|mystery|romance|essays|travel|science|classics|literature)$/i.test(subject))
  const coverId = work.covers?.find(id => id > 0)
  return cache(details, key, { ...book, description: typeof work.description === 'string' ? work.description : work.description?.value ?? null,
    subjects, genres, cover_url: book.cover_url ?? (coverId ? cover(coverId) : null),
    page_count: editionData?.number_of_pages || book.page_count,
    isbn: editionData?.isbn_13?.[0] ?? editionData?.isbn_10?.[0] ?? book.isbn })
}

export function confidentMatch(book: Metadata, results: Result[]) {
  const matches = results.filter(result => book.authors.length && result.book.authors.length &&
    normalize(book.title) === normalize(result.book.title) && duplicate(book, result.book))
  if (matches.length === 1) return matches[0]
  const first = matches[0]
  if (first?.book.external_id && matches.every(match => match.book.external_id === first.book.external_id)) return first
  return undefined
}

export async function matchBookMetadata(book: Metadata, signal?: AbortSignal, onDetails?: () => void) {
  if (book.external_source === 'open_library' && book.external_id) {
    onDetails?.()
    return { book: await bookDetails({ book }, signal), message: 'Matched' }
  }
  const query = [book.title, book.authors[0]].filter(Boolean).join(' ')
  let results = await searchBooks(query, signal)
  let match = confidentMatch(book, results)
  if (!match && book.authors.length) {
    const titleResults = await searchBooks(book.title, signal)
    match = confidentMatch(book, titleResults)
    results = results.length ? results : titleResults
  }
  if (!match) return { message: results.length ? 'Review suggested' : 'No match found' }
  onDetails?.()
  const details = await bookDetails(match, signal).catch(() => match.book)
  signal?.throwIfAborted()
  return { book: details, message: 'Matched' }
}

export function needsBookMetadata(book: Metadata) {
  return !book.cover_url || !book.description || !book.external_id
}

export function fillBookMetadata(original: Metadata, found: Metadata): Metadata {
  return {
    title: original.title,
    authors: original.authors.length ? original.authors : found.authors,
    external_source: original.external_source ?? found.external_source,
    external_id: original.external_id ?? found.external_id,
    subtitle: original.subtitle ?? found.subtitle,
    description: original.description ?? found.description,
    cover_url: original.cover_url ?? found.cover_url,
    publication_year: original.publication_year ?? found.publication_year,
    isbn: original.isbn ?? found.isbn,
    page_count: original.page_count ?? found.page_count,
    genres: original.genres.length ? original.genres : found.genres,
    subjects: original.subjects.length ? original.subjects : found.subjects,
  }
}

type AuthorRecord = { name?: string; alternate_names?: string[]; gender?: string; nationality?: string }
const authorDetails = new Map<string, AuthorRecord>()
const workAuthors = new Map<string, string[]>()

export async function lookupBookAuthor(book: Metadata, name: string) {
  if (book.external_source !== 'open_library' || !book.external_id)
    throw new Error('Link this book to Open Library using Sync book details first.')
  const work = book.external_id
  let ids = workAuthors.get(work)
  if (!ids) {
    const result = await get<{ authors?: { author?: { key?: string } }[] }>('/works/' + encodeURIComponent(work) + '.json')
    ids = cache(workAuthors, work, [...new Set((result.authors ?? []).flatMap(({ author }) => {
      const id = author?.key
      return id && /^\/authors\/OL\d+A$/.test(id) ? [id] : []
    }))])
  }
  if (ids.length > 12) throw new Error('This work has too many contributors for a reliable match. Enter the author details manually.')
  const matches: { name: string; source: string; gender?: string; nationality?: string }[] = []
  for (const id of ids) {
    const author = authorDetails.get(id) ?? cache(authorDetails, id, await get<AuthorRecord>(id + '.json'))
    if (![author.name, ...(author.alternate_names ?? [])].some(value => value && normalize(value) === normalize(name))) continue
    const explicit = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : undefined
    matches.push({ name: author.name ?? name, source: origin + id, gender: explicit(author.gender), nationality: explicit(author.nationality) })
  }
  if (matches.length !== 1) throw new Error('Open Library did not return a unique author for this book. You can enter details manually.')
  return matches[0]
}
