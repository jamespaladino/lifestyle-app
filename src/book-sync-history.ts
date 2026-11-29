import type { Entry, Metadata } from './library'

export type SyncResult = 'updated' | 'no-details' | 'review' | 'unmatched'
export function needsSyncReview(result: SyncResult) {
  return result === 'review' || result === 'unmatched'
}

type Checkpoint = { identity: string; result: SyncResult }
type History = Record<string, Checkpoint>

function identity(book: Metadata) {
  return JSON.stringify([book.title, book.authors, book.isbn, book.external_source, book.external_id])
}

export function createSyncHistory(account: string) {
  const key = 'folio-book-sync-v1:' + account

  function read(): History {
    try {
      const stored = localStorage.getItem(key)
      return stored ? JSON.parse(stored) : {}
    } catch { return {} }
  }

  return {
    load(entries: Entry[]) {
      const history = read()
      return entries.flatMap(entry => {
        const checkpoint = history[entry.id]
        return checkpoint?.identity === identity(entry.book) ? [{ entry, result: checkpoint.result }] : []
      })
    },
    record(entry: Entry, result: SyncResult, book: Metadata = entry.book) {
      try {
        const history = read()
        history[entry.id] = { identity: identity(book), result }
        localStorage.setItem(key, JSON.stringify(history))
      } catch {
        // The current run can still proceed when browser storage is unavailable.
      }
    },
  }
}
