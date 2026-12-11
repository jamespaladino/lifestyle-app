// A short record of finished imports for each account, shown under Import in Settings. Kept on this device only.
export type ImportRecord = { at: string; imported: number; failed: number }

const keep = 20

export function createImportHistory(account: string, storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage) {
  const key = 'folio-import-history-v1:' + account
  function load(): ImportRecord[] {
    try {
      const stored = JSON.parse(storage.getItem(key) ?? '[]') as unknown
      return Array.isArray(stored) ? stored.filter((item): item is ImportRecord =>
        typeof item?.at === 'string' && typeof item.imported === 'number' && typeof item.failed === 'number') : []
    } catch {
      return []
    }
  }
  return {
    key, load,
    // Newest first.
    add(record: ImportRecord) {
      const next = [record, ...load()].slice(0, keep)
      storage.setItem(key, JSON.stringify(next))
      return next
    },
  }
}
