import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'
import { highlightStoreFrom, validateHighlight } from '../src/highlights'
import { createLocalNotebook } from '../src/notebook/local'

const memoryStorage = () => ({ getItem: () => null })
// Each call opens a fresh, empty database; passing the same factory reopens the same one.
const createHighlightStore = (_user?: string, storage = memoryStorage(), factory = new IDBFactory()) =>
  highlightStoreFrom(createLocalNotebook('test', { factory, storage }))

describe('highlights', () => {
  it('trims text and validates page numbers', () => {
    expect(validateHighlight({ text: '  A passage.  ', page: 12 })).toEqual({ text: 'A passage.', page: 12 })
    expect(() => validateHighlight({ text: '   ', page: null })).toThrow('passage')
    expect(() => validateHighlight({ text: 'x', page: 0 })).toThrow('page')
    expect(() => validateHighlight({ text: 'x', page: 1.5 })).toThrow('page')
    expect(() => validateHighlight({ text: 'x'.repeat(10001), page: null })).toThrow('characters')
  })

  it('keeps highlights across reloads', async () => {
    const storage = memoryStorage()
    const factory = new IDBFactory()
    const store = createHighlightStore(undefined, storage, factory)
    await store.add('book-a', { text: 'Existing passage', page: null })
    const highlight = await store.add('book-a', { text: 'New passage', page: 18 })

    const reloaded = createHighlightStore(undefined, storage, factory)
    expect(await reloaded.list('book-a')).toEqual(expect.arrayContaining([
      expect.objectContaining({ text: 'Existing passage', page: null }),
      expect.objectContaining({ id: highlight.id, text: 'New passage', page: 18 }),
    ]))
    expect(await reloaded.list('book-a')).toHaveLength(2)
  })

  it('searches passages across the library', async () => {
    const store = createHighlightStore(undefined, memoryStorage())
    const first = await store.add('book-a', { text: 'A SEA of stars', page: 4 })
    const second = await store.add('book-b', { text: 'A sea of questions', page: null })
    await store.add('book-a', { text: 'Unrelated passage', page: null })
    const signal = new AbortController().signal
    expect((await store.search('sea of', signal)).map(item => item.id).sort()).toEqual([first.id, second.id].sort())
    expect(await store.search('%', signal)).toEqual([])
    expect(await store.search('', signal)).toEqual([])
  })

  it('stores highlights per book, newest first, and removes them', async () => {
    const store = createHighlightStore(undefined, memoryStorage())
    const first = await store.add('book-a', { text: 'First', page: null })
    await new Promise(resolve => setTimeout(resolve, 2))
    const second = await store.add('book-a', { text: 'Second', page: 4 })
    const other = await store.add('book-b', { text: 'Other book', page: null })
    expect((await store.listAll()).map(item => item.id).sort()).toEqual([first.id, second.id, other.id].sort())
    expect((await store.list('book-a')).map(item => item.text)).toEqual(['Second', 'First'])
    expect(second).toMatchObject({ entry_id: 'book-a', page: 4 })
    await store.remove(first.id)
    expect((await store.list('book-a')).map(item => item.id)).toEqual([second.id])
    expect(await store.list('book-b')).toHaveLength(1)
  })
})
