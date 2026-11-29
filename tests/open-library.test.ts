import { afterEach, expect, it, vi } from 'vitest'
import { blankBook } from '../src/library'
import { fillBookMetadata, matchBookMetadata } from '../src/open-library'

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
