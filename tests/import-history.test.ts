import { describe, expect, it } from 'vitest'
import { createImportHistory } from '../src/import-history'

function memoryStorage() {
  const values = new Map<string, string>()
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) } }
}

describe('import history', () => {
  it('keeps finished imports per account, newest first', () => {
    const storage = memoryStorage()
    const history = createImportHistory('a', storage)
    expect(history.load()).toEqual([])
    history.add({ at: '2026-12-01T10:00:00Z', imported: 3, failed: 0 })
    history.add({ at: '2026-12-02T10:00:00Z', imported: 5, failed: 1 })
    expect(history.load().map(record => record.imported)).toEqual([5, 3])
    expect(createImportHistory('b', storage).load()).toEqual([])
  })

  it('ignores unreadable data', () => {
    const storage = memoryStorage()
    storage.setItem('folio-import-history-v1:a', 'not json')
    expect(createImportHistory('a', storage).load()).toEqual([])
  })
})
