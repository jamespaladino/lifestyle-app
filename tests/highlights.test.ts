import { describe, expect, it } from 'vitest'
import { createHighlightStore, validateHighlight } from '../src/highlights'

function memoryStorage() {
  const data = new Map<string, string>()
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value) } }
}

describe('highlights', () => {
  it('trims text and validates page numbers', () => {
    expect(validateHighlight({ text: '  A passage.  ', page: 12 })).toEqual({ text: 'A passage.', page: 12 })
    expect(() => validateHighlight({ text: '   ', page: null })).toThrow('passage')
    expect(() => validateHighlight({ text: 'x', page: 0 })).toThrow('page')
    expect(() => validateHighlight({ text: 'x', page: 1.5 })).toThrow('page')
    expect(() => validateHighlight({ text: 'x'.repeat(10001), page: null })).toThrow('characters')
  })

  it('stores highlights per book, newest first, and removes them', async () => {
    const store = createHighlightStore(undefined, memoryStorage())
    const first = await store.add('book-a', { text: 'First', page: null })
    await new Promise(resolve => setTimeout(resolve, 2))
    const second = await store.add('book-a', { text: 'Second', page: 4 })
    await store.add('book-b', { text: 'Other book', page: null })
    expect((await store.list('book-a')).map(item => item.text)).toEqual(['Second', 'First'])
    expect(second).toMatchObject({ entry_id: 'book-a', page: 4 })
    await store.remove(first.id)
    expect((await store.list('book-a')).map(item => item.id)).toEqual([second.id])
    expect(await store.list('book-b')).toHaveLength(1)
  })
})
