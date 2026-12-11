import { createClient } from '@supabase/supabase-js'
import { defaults, duplicate, type Entry, type Metadata, type Preferences, type Reading, type Status } from './library'
import { demoEntries } from './demo'
import { newId } from './lib/id'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
export const supabase = url && key ? createClient(url, key) : null
const storageKey = 'folio-library-v1'

interface Snapshot { entries: Entry[]; preferences: Preferences }
export interface LibraryStore {
  load(): Promise<Snapshot>
  add(book: Metadata, reading: Reading): Promise<Entry>
  updateBook(id: string, book: Metadata): Promise<void>
  updateReading(id: string, reading: Partial<Reading>): Promise<void>
  remove(entry: Entry): Promise<void>
  updateReadingMany(ids: string[], reading: Partial<Reading>): Promise<void>
  removeMany(entries: Entry[]): Promise<void>
  clear(): Promise<void>
  preferences(preferences: Partial<Preferences>): Promise<void>
}

// Older records may still carry book notes, which were removed.
type StoredEntry = Omit<Entry, 'status'> & { status: Status | 'dnf'; notes?: string }

function readEntry(entry: StoredEntry): Entry {
  const { status, notes: _, ...rest } = entry
  return { ...rest, status: status === 'dnf' ? 'want' : status }
}

function readLocal(): Snapshot {
  const stored = localStorage.getItem(storageKey)
  return stored ? JSON.parse(stored) : { entries: demoEntries(), preferences: defaults }
}

function writeLocal(update: (snapshot: Snapshot) => void) {
  const snapshot = readLocal()
  update(snapshot)
  localStorage.setItem(storageKey, JSON.stringify(snapshot))
}

function checkDuplicate(entries: Entry[], book: Metadata, except?: string) {
  if (entries.some(entry => entry.book_id !== except && duplicate(entry.book, book))) {
    throw new Error('This book is already in your library.')
  }
}

const local: LibraryStore = {
  async load() {
    const snapshot = readLocal()
    return { ...snapshot, entries: snapshot.entries.map(readEntry) }
  },
  async add(book, reading) {
    const id = newId()
    const bookId = newId()
    const now = new Date().toISOString()
    const entry: Entry = { ...reading, id, book_id: bookId, created_at: now, updated_at: now,
      book: { ...book, id: bookId, created_at: now, updated_at: now } }
    writeLocal(snapshot => {
      checkDuplicate(snapshot.entries, book)
      snapshot.entries.unshift(entry)
    })
    return entry
  },
  async updateBook(id, book) {
    writeLocal(snapshot => {
      checkDuplicate(snapshot.entries, book, id)
      const entry = snapshot.entries.find(item => item.book_id === id)
      if (!entry) throw new Error('Book could not be found.')
      entry.book = { ...entry.book, ...book, updated_at: new Date().toISOString() }
    })
  },
  async updateReading(id, reading) {
    writeLocal(snapshot => {
      const entry = snapshot.entries.find(item => item.id === id)
      if (!entry) throw new Error('Book could not be found.')
      Object.assign(entry, reading, { updated_at: new Date().toISOString() })
    })
  },
  async remove(entry) {
    writeLocal(snapshot => { snapshot.entries = snapshot.entries.filter(item => item.id !== entry.id) })
  },
  async updateReadingMany(ids, reading) {
    const selected = new Set(ids)
    const updated_at = new Date().toISOString()
    writeLocal(snapshot => {
      for (const entry of snapshot.entries) {
        if (selected.has(entry.id)) Object.assign(entry, reading, { updated_at })
      }
    })
  },
  async removeMany(entries) {
    const selected = new Set(entries.map(entry => entry.id))
    writeLocal(snapshot => { snapshot.entries = snapshot.entries.filter(entry => !selected.has(entry.id)) })
  },
  async clear() {
    writeLocal(snapshot => { snapshot.entries = [] })
  },
  async preferences(prefs) {
    writeLocal(snapshot => { snapshot.preferences = { ...snapshot.preferences, ...prefs } })
  },
}

export function createStore(userId?: string): LibraryStore {
  const client = supabase
  if (!client) return local
  if (!userId) throw new Error('Sign in to open your library.')
  const verify = (result: { error: { message: string } | null }) => {
    if (result.error) throw new Error(result.error.message)
  }
  async function getEntries() {
    const entries: Entry[] = []
    const size = 500
    for (let offset = 0; ; offset += size) {
      const result = await client!.from('user_books').select('*, book:books(*)').eq('user_id', userId).order('id').range(offset, offset + size - 1)
      verify(result)
      const page = (result.data ?? []) as StoredEntry[]
      entries.push(...page.map(readEntry))
      if (page.length < size) return entries
    }
  }
  return {
    async load() {
      const [entries, prefs] = await Promise.all([
        getEntries(),
        client.from('user_preferences').select('theme,preferred_library_view,preferred_sort_order').eq('user_id', userId).maybeSingle(),
      ])
      verify(prefs)
      return { entries, preferences: (prefs.data as Preferences | null) ?? defaults }
    },
    async add(book, reading) {
      const result = await client.rpc('add_library_book', { metadata: book, reading })
      verify(result)
      return result.data as Entry
    },
    async updateBook(id, book) {
      checkDuplicate(await getEntries(), book, id)
      verify(await client.from('books').update(book).eq('id', id).eq('owner_id', userId).select('id').single())
    },
    async updateReading(id, reading) {
      verify(await client.from('user_books').update(reading).eq('id', id).eq('user_id', userId).select('id').single())
    },
    async remove(entry) {
      verify(await client.from('books').delete().eq('id', entry.book_id).eq('owner_id', userId).select('id').single())
    },
    async updateReadingMany(ids, reading) {
      for (let offset = 0; offset < ids.length; offset += 100) {
        verify(await client.from('user_books').update(reading).eq('user_id', userId).in('id', ids.slice(offset, offset + 100)))
      }
    },
    async removeMany(entries) {
      const ids = entries.map(entry => entry.book_id)
      for (let offset = 0; offset < ids.length; offset += 100) {
        verify(await client.from('books').delete().eq('owner_id', userId).in('id', ids.slice(offset, offset + 100)))
      }
    },
    async clear() {
      verify(await client.from('books').delete().eq('owner_id', userId))
    },
    async preferences(prefs) {
      verify(await client.from('user_preferences').upsert({ ...prefs, user_id: userId }))
    },
  }
}
