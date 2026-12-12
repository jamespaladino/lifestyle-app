// The books each account opened most recently, newest first, shown first in Search library before anything is typed.
// Kept on this device only.
const keep = 5

export function createRecentBooks(account: string, storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage) {
  const key = 'folio-recent-books-v1:' + account
  function load(): string[] {
    try {
      const stored = JSON.parse(storage.getItem(key) ?? '[]') as unknown
      return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : []
    } catch {
      return []
    }
  }
  return {
    load,
    // Moves the book to the front, once.
    add(id: string) {
      const next = [id, ...load().filter(other => other !== id)].slice(0, keep)
      storage.setItem(key, JSON.stringify(next))
      return next
    },
  }
}
