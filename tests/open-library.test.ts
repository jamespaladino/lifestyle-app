import { afterEach, expect, it, vi } from 'vitest'
import { blankBook } from '../src/library'
import { fillBookMetadata, matchBookMetadata, searchBooks } from '../src/open-library'

afterEach(() => vi.unstubAllGlobals())

it('looks up an imported title and fills its cover and work details without replacing custom fields', async () => {
  const original = { ...blankBook, title: 'Example of an Imported Book', authors: ['A. Test'], publication_year: 1997 }
  const fetch = vi.fn(async (url: string) => Response.json(url.includes('/search.json')
    ? { docs: [{ key: '/works/OL979W', title: original.title, author_name: ['Alex Test'], cover_i: 42, first_publish_year: 1998 }] }
    : { description: 'A catalog description', subjects: ['Fiction'] }))
  vi.stubGlobal('fetch', fetch)

  const match = await matchBookMetadata(original)
  expect(match.book).toBeDefined()
  expect(fillBookMetadata(original, match.book!)).toMatchObject({
    external_id: 'OL979W', cover_url: expect.stringContaining('/42-L.jpg'),
    description: 'A catalog description', genres: ['Fiction'],
    authors: ['A. Test'], publication_year: 1997,
  })
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('keeps an uncertain match available for review', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({
    docs: [{ key: '/works/OL980W', title: 'Uncertain Imported Book', author_name: ['Another Author'] }],
  })))
  const original = { ...blankBook, title: 'Uncertain Imported Book', authors: ['Alex Test'] }
  expect(await matchBookMetadata(original)).toEqual({ message: 'Review suggested' })
})

it('searches for formatted ISBNs using the ISBN field in the query', async () => {
  const fetch = vi.fn(async (_url: string) => Response.json({
    docs: [{ key: '/works/OL45804W', title: 'Fantastic Mr. Fox' }],
  }))
  vi.stubGlobal('fetch', fetch)
  const [result] = await searchBooks('ISBN-13: 978-0-140-32872-1')
  expect(new URL(fetch.mock.calls[0][0]).searchParams.get('q')).toBe('isbn:9780140328721')
  expect(result.book.isbn).toBe('9780140328721')
})

it('looks up an edition directly if it is missing from the search index', async () => {
  const fetch = vi.fn(async (url: string) => Response.json(url.includes('/search.json') ? { docs: [] }
    : url.includes('/authors/') ? { name: 'Example Author' }
    : { key: '/books/OL123M', title: 'Example Edition', works: [{ key: '/works/OL123W' }],
      authors: [{ key: '/authors/OL123A' }], number_of_pages: 312 }))
  vi.stubGlobal('fetch', fetch)
  expect(await searchBooks('0-8044-2957-x')).toMatchObject([{
    edition: 'OL123M',
    book: { title: 'Example Edition', isbn: '080442957X', external_id: 'OL123W', authors: ['Example Author'], page_count: 312 },
  }])
  expect(fetch.mock.calls[1][0]).toBe('https://openlibrary.org/isbn/080442957X.json')
})
