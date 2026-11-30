// Highlights: saved passages from a book. Stored in Supabase when signed in, otherwise in this browser.
import { supabase } from './store'

export type Highlight = {
  id: string
  entry_id: string
  text: string
  page: number | null
  created_at: string
}
export type NewHighlight = Pick<Highlight, 'text' | 'page'>

export const highlightLimits = { text: 10000, page: 100000 } as const

export interface HighlightStore {
  list(entryId: string): Promise<Highlight[]>
  add(entryId: string, highlight: NewHighlight): Promise<Highlight>
  remove(id: string): Promise<void>
}

export function validateHighlight({ text, page }: NewHighlight): NewHighlight {
  const trimmed = text.trim()
  if (!trimmed) throw new Error('Enter the passage you want to save.')
  if (trimmed.length > highlightLimits.text) throw new Error('Highlights can be up to ' + highlightLimits.text.toLocaleString() + ' characters.')
  if (page !== null && (!Number.isInteger(page) || page < 1 || page > highlightLimits.page)) throw new Error('Enter a page number from 1 to ' + highlightLimits.page.toLocaleString() + '.')
  return { text: trimmed, page }
}

const newestFirst = (a: Highlight, b: Highlight) => b.created_at.localeCompare(a.created_at)

function localStore(account: string, storage: Pick<Storage, 'getItem' | 'setItem'>): HighlightStore {
  const key = 'folio-highlights-v1:' + account
  const read = (): Highlight[] => JSON.parse(storage.getItem(key) ?? '[]')
  const write = (items: Highlight[]) => storage.setItem(key, JSON.stringify(items))
  return {
    async list(entryId) { return read().filter(item => item.entry_id === entryId).sort(newestFirst) },
    async add(entryId, highlight) {
      const item: Highlight = { ...validateHighlight(highlight), id: crypto.randomUUID(), entry_id: entryId, created_at: new Date().toISOString() }
      write([...read(), item])
      return item
    },
    async remove(id) { write(read().filter(item => item.id !== id)) },
  }
}

type Row = { id: string; user_book_id: string; text: string; page: number | null; created_at: string }
const fromRow = ({ user_book_id, ...row }: Row): Highlight => ({ ...row, entry_id: user_book_id })

export function createHighlightStore(userId?: string, storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage): HighlightStore {
  const client = supabase
  if (!client || !userId) return localStore(userId ?? 'demo', storage)
  const columns = 'id,user_book_id,text,page,created_at'
  return {
    async list(entryId) {
      const result = await client.from('highlights').select(columns).eq('user_id', userId).eq('user_book_id', entryId).order('created_at', { ascending: false })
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
