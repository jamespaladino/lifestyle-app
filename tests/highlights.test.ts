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

  it('preserves existing highlights and stores page notes and highlight comments', async () => {
    const storage = memoryStorage()
    const factory = new IDBFactory()
    const store = createHighlightStore(undefined, storage, factory)
    await store.add('book-a', { text: 'Existing passage', page: null })

    const highlight = await store.add('book-a', { kind: 'highlight', text: 'New passage', page: 18, note: '  My comment  ' })
    const note = await store.add('book-a', { kind: 'note', text: 'My page note', page: 21 })

    const reloaded = createHighlightStore(undefined, storage, factory)
    expect(await reloaded.list('book-a')).toEqual(expect.arrayContaining([
      expect.objectContaining({ text: 'Existing passage' }),
      expect.objectContaining({ id: highlight.id, page: 18, note: 'My comment' }),
    ]))
    expect(await reloaded.list('book-a')).toHaveLength(2)
    expect(await reloaded.list('book-a', 'note')).toEqual([expect.objectContaining({ id: note.id, page: 21 })])
    const marginalia = await reloaded.list('book-a', 'all')
    expect(marginalia).toHaveLength(3)
    expect(marginalia).toEqual(expect.arrayContaining([
      expect.objectContaining({ text: 'Existing passage' }),
      expect.objectContaining({ id: highlight.id, kind: 'highlight' }),
      expect.objectContaining({ id: note.id, kind: 'note' }),
    ]))
  })

  it('searches notes, passages, and attached comments across the library', async () => {
    const store = createHighlightStore(undefined, memoryStorage())
    const passage = await store.add('book-a', { text: 'A SEA of stars', page: 4 })
    const note = await store.add('book-b', { kind: 'note', text: 'A sea of questions', page: null })
    const comment = await store.add('book-c', { text: 'The horizon', note: 'a sea of possibilities', page: 9 })
    await store.add('book-a', { text: 'Unrelated passage', page: null })
    const signal = new AbortController().signal
    expect((await store.search('sea of', signal)).map(item => item.id).sort())
      .toEqual([passage.id, note.id, comment.id].sort())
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
