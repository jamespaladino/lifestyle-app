// A small promise wrapper around IndexedDB. One database per account, so the demo library and a
// signed-in library on the same browser never share a Notebook.

export const storeNames = ['assets', 'passages', 'entries', 'conversations', 'messages', 'angles', 'usage', 'meta'] as const
export type StoreName = typeof storeNames[number]

// 2: notes were removed. Note entries are deleted, and the note fields dropped from highlights and conversations.
const version = 2

export class StorageFullError extends Error {
  constructor() {
    super('This device is out of storage space for the Notebook. Delete photos you no longer need, or export a backup and remove old entries.')
  }
}

function friendly(error: unknown) {
  return error instanceof DOMException && error.name === 'QuotaExceededError' ? new StorageFullError() : error
}

export function request<T>(req: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(friendly(req.error))
  })
}

export function openDatabase(name: string, factory: IDBFactory = indexedDB) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const open = factory.open(name, version)
    open.onupgradeneeded = event => {
      const db = open.result
      if (event.oldVersion >= 1) return removeNotes(open.transaction!)
      db.createObjectStore('assets', { keyPath: 'id' })
      db.createObjectStore('passages', { keyPath: 'id' }).createIndex('bookId', 'bookId')
      db.createObjectStore('entries', { keyPath: 'id' }).createIndex('bookId', 'bookId')
      db.createObjectStore('conversations', { keyPath: 'id' }).createIndex('bookId', 'bookId')
      db.createObjectStore('messages', { keyPath: 'id' }).createIndex('conversationId', 'conversationId')
      db.createObjectStore('angles', { keyPath: 'bookId' })
      db.createObjectStore('usage', { keyPath: 'id' }).createIndex('createdAt', 'createdAt')
      db.createObjectStore('meta', { keyPath: 'key' })
    }
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
    open.onblocked = () => reject(new Error('Close other Folio tabs to finish updating the Notebook.'))
  })
}

// Deletes note entries and strips the note text, note page and chapter, and included notes from the rest.
function removeNotes(tx: IDBTransaction) {
  const strip = (name: StoreName, fields: string[], drop?: (value: Record<string, unknown>) => boolean) => {
    tx.objectStore(name).openCursor().onsuccess = event => {
      const cursor = (event.target as IDBRequest<IDBCursorWithValue | null>).result
      if (!cursor) return
      const value = cursor.value as Record<string, unknown>
      if (drop?.(value)) cursor.delete()
      else if (fields.some(field => field in value)) cursor.update(Object.fromEntries(Object.entries(value).filter(([key]) => !fields.includes(key))))
      cursor.continue()
    }
  }
  strip('entries', ['content', 'pageNumber', 'chapter'], value => value.type === 'note')
  strip('conversations', ['contextEntryIds'])
}

// Runs `work` in one transaction and resolves once it commits, so a failed write never half-applies.
export async function transact<T>(db: IDBDatabase, names: StoreName | StoreName[], mode: IDBTransactionMode,
  work: (stores: Record<StoreName, IDBObjectStore>) => Promise<T> | T) {
  const tx = db.transaction(names, mode)
  const stores = Object.fromEntries((Array.isArray(names) ? names : [names]).map(name => [name, tx.objectStore(name)])) as Record<StoreName, IDBObjectStore>
  const done = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(friendly(tx.error))
    tx.onabort = () => reject(friendly(tx.error) ?? new Error('The Notebook change was cancelled.'))
  })
  try {
    const result = await work(stores)
    await done
    return result
  } catch (error) {
    try { tx.abort() } catch { /* already finished */ }
    await done.catch(() => undefined)
    throw friendly(error)
  }
}
