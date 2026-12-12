import { describe, expect, it } from 'vitest'
import { createRecentBooks } from '../src/recent-books'

function memoryStorage() {
  const values = new Map<string, string>()
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) } }
}

describe('recent books', () => {
  it('keeps the five most recently opened books per account, newest first and without repeats', () => {
    const storage = memoryStorage()
    const recent = createRecentBooks('a', storage)
    expect(recent.load()).toEqual([])
    for (const id of ['1', '2', '3', '4', '5', '6']) recent.add(id)
    recent.add('3')
    expect(recent.load()).toEqual(['3', '6', '5', '4', '2'])
    expect(createRecentBooks('b', storage).load()).toEqual([])
  })

  it('ignores unreadable data', () => {
    const storage = memoryStorage()
    storage.setItem('folio-recent-books-v1:a', 'not json')
    expect(createRecentBooks('a', storage).load()).toEqual([])
  })
})
