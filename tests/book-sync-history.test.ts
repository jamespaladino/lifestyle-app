import { afterEach, expect, it, vi } from 'vitest'
import { demoEntries } from '../src/demo'
import { createSyncHistory, needsSyncReview } from '../src/book-sync-history'

afterEach(() => vi.unstubAllGlobals())

it('restores book sync results across runs for the same account and rechecks changed identities', () => {
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  })
  const [first, second, third] = demoEntries()
  const book = { ...first.book, external_id: 'OL123W', external_source: 'open_library' }
  const history = createSyncHistory('account-a')
  history.record(first, 'updated', book)
  history.record(second, 'review')

  const reopened = createSyncHistory('account-a')
  expect(reopened.load([{ ...first, book }, second, third]).map(item => item.result)).toEqual(['updated', 'review'])
  expect(reopened.load([{ ...second, book: { ...second.book, title: 'Corrected title' } }])).toEqual([])
  expect(createSyncHistory('account-b').load([{ ...first, book }, second])).toEqual([])
  expect(reopened.load([{ ...first, book }, second]).filter(item => needsSyncReview(item.result)).map(item => item.entry.id)).toEqual([second.id])
  reopened.record(second, 'updated')
  expect(reopened.load([second]).filter(item => needsSyncReview(item.result))).toEqual([])
})
