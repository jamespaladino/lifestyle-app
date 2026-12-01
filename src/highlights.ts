// Highlights: saved passages from a book. Stored in Supabase when signed in, otherwise in this browser.
import { supabase } from './store'

export type AnnotationKind = 'highlight' | 'note'

export type Highlight = {
  id: string
  entry_id: string
  text: string
  page: number | null
  kind?: AnnotationKind
  note?: string
  created_at: string
}
export type NewHighlight = Pick<Highlight, 'text' | 'page' | 'kind' | 'note'>

export const highlightLimits = { text: 10000, page: 100000 } as const

export const legacyNoteId = 'book-note'
export type NotebookMatch = { id: string; term: string }

export function containsNotebookText(text: string, term: string) {
  return text.toLowerCase().includes(term.toLowerCase())
}

const searchLimit = 50

export interface HighlightStore {
  search(term: string, signal: AbortSignal): Promise<Highlight[]>
  listAll(): Promise<Highlight[]>
  list(entryId: string, kind?: AnnotationKind | 'all'): Promise<Highlight[]>
  add(entryId: string, highlight: NewHighlight): Promise<Highlight>
  remove(id: string): Promise<void>
}

export function validateHighlight({ text, page, kind, note }: NewHighlight): NewHighlight {
  const trimmed = text.trim()
  if (!trimmed) throw new Error(kind === 'note' ? 'Enter a note.' : 'Enter the passage you want to save.')
  if (trimmed.length > highlightLimits.text) throw new Error('Entries can be up to ' + highlightLimits.text.toLocaleString() + ' characters.')
  if (page !== null && (!Number.isInteger(page) || page < 1 || page > highlightLimits.page)) throw new Error('Enter a page number from 1 to ' + highlightLimits.page.toLocaleString() + '.')
  const comment = note?.trim()
  if (kind === 'note' && comment) throw new Error('Only highlights can have an attached note.')
  if (comment && comment.length > highlightLimits.text) throw new Error('The note is too long.')
  return { text: trimmed, page, ...(kind && { kind }), ...(comment && { note: comment }) }
}

const newestFirst = (a: Highlight, b: Highlight) => b.created_at.localeCompare(a.created_at)

function localStore(account: string, storage: Pick<Storage, 'getItem' | 'setItem'>): HighlightStore {
  const key = 'folio-highlights-v1:' + account
  const read = (): Highlight[] => JSON.parse(storage.getItem(key) ?? '[]')
  const write = (items: Highlight[]) => storage.setItem(key, JSON.stringify(items))
  return {
    async search(term, signal) {
      signal.throwIfAborted()
      if (!term.trim()) return []
      return read().filter(item => containsNotebookText(item.text, term) || containsNotebookText(item.note ?? '', term))
        .sort(newestFirst).slice(0, searchLimit)
    },
    async listAll() { return read().sort(newestFirst) },
    async list(entryId, kind = 'highlight') {
      return read().filter(item => item.entry_id === entryId && (kind === 'all' || (item.kind ?? 'highlight') === kind)).sort(newestFirst)
    },
    async add(entryId, highlight) {
      const item: Highlight = { ...validateHighlight(highlight), id: crypto.randomUUID(), entry_id: entryId, created_at: new Date().toISOString() }
      write([...read(), item])
      return item
    },
    async remove(id) { write(read().filter(item => item.id !== id)) },
  }
}

type Row = Omit<Highlight, 'entry_id' | 'note'> & { user_book_id: string; note: string | null }
const fromRow = ({ user_book_id, note, ...row }: Row): Highlight => ({ ...row, entry_id: user_book_id, note: note ?? undefined })

export function createHighlightStore(userId?: string, storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage): HighlightStore {
  const client = supabase
  if (!client || !userId) return localStore(userId ?? 'demo', storage)
  const columns = 'id,user_book_id,text,page,created_at,kind,note'
  return {
    async search(term, signal) {
      if (!term.trim()) return []
      const pattern = '%' + term.replace(/[\\%_]/g, character => '\\' + character) + '%'
      const searchColumn = (column: 'text' | 'note') => client.from('highlights').select(columns)
        .eq('user_id', userId).ilike(column, pattern).order('created_at', { ascending: false })
        .limit(searchLimit).abortSignal(signal)
      const matches = new Map<string, Highlight>()
      for (const result of await Promise.all([searchColumn('text'), searchColumn('note')])) {
        if (result.error) throw new Error(result.error.message)
        for (const row of result.data as Row[]) matches.set(row.id, fromRow(row))
      }
      return [...matches.values()].sort(newestFirst).slice(0, searchLimit)
    },
    async listAll() {
      const entries: Highlight[] = []
      const pageSize = 500
      for (let offset = 0; ; offset += pageSize) {
        const result = await client.from('highlights').select(columns).eq('user_id', userId)
          .order('created_at', { ascending: false }).order('id').range(offset, offset + pageSize - 1)
        if (result.error) throw new Error(result.error.message)
        const page = (result.data as Row[]).map(fromRow)
        entries.push(...page)
        if (page.length < pageSize) return entries
      }
    },
    async list(entryId, kind = 'highlight') {
      const query = client.from('highlights').select(columns).eq('user_id', userId).eq('user_book_id', entryId)
      const result = await (kind === 'all' ? query : query.eq('kind', kind)).order('created_at', { ascending: false })
      if (result.error) throw new Error(result.error.message)
      return (result.data as Row[]).map(fromRow)
    },
    async add(entryId, highlight) {
      const result = await client.from('highlights').insert({ ...validateHighlight(highlight), user_book_id: entryId }).select(columns).single()
      if (result.error) throw new Error(result.error.message)
      return fromRow(result.data as Row)
    },
    async remove(id) {
      const result = await client.from('highlights').delete().eq('id', id).eq('user_id', userId).select('id').single()
      if (result.error) throw new Error(result.error.message)
    },
  }
}
