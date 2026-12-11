// Highlights and notes as the original Notebook UI sees them, backed by the Notebook repository.
import type { NotebookEntry } from './notebook/types'
import type { NotebookRepository } from './notebook/repository'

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

// Presents the Notebook's highlights and notes in the shape the current Notebook UI expects.
// Replaced by the Notebook views in src/components/notebook.tsx as they land.
export function highlightStoreFrom(notebook: NotebookRepository): HighlightStore {
  async function toHighlights(entries: NotebookEntry[]) {
    const marginalia = entries.filter(entry => entry.type !== 'conversation')
    const passages = new Map((await notebook.getPassages(marginalia.flatMap(entry => entry.passageIds))).map(passage => [passage.id, passage]))
    return marginalia.flatMap((entry): Highlight[] => {
      const base = { id: entry.id, entry_id: entry.bookId, created_at: entry.createdAt }
      if (entry.type === 'note') return [{ ...base, kind: 'note', text: entry.content, page: entry.pageNumber ?? null }]
      const passage = passages.get(entry.passageIds[0])
      if (!passage) return []
      return [{ ...base, kind: 'highlight', text: passage.correctedText, page: passage.pageNumber ?? null, ...(entry.content && { note: entry.content }) }]
    })
  }
  return {
    async search(term, signal) {
      if (!term.trim()) return []
      return (await toHighlights(await notebook.searchEntries(term, signal))).slice(0, searchLimit)
    },
    async listAll() { return toHighlights(await notebook.listAllEntries()) },
    async list(entryId, kind = 'highlight') {
      const items = await toHighlights(await notebook.listEntries(entryId))
      return kind === 'all' ? items : items.filter(item => (item.kind ?? 'highlight') === kind)
    },
    async add(entryId, highlight) {
      const { text, page, kind = 'highlight', note } = validateHighlight(highlight)
      const pageNumber = page ?? undefined
      if (kind === 'note') {
        const entry = await notebook.createEntry({ bookId: entryId, type: 'note', content: text, pageNumber })
        return { id: entry.id, entry_id: entryId, text, page, kind, created_at: entry.createdAt }
      }
      const passage = await notebook.createPassage({ bookId: entryId, correctedText: text, captureMethod: 'manual', pageNumber })
      const entry = await notebook.createEntry({ bookId: entryId, type: 'highlight', content: note ?? '', passageIds: [passage.id] })
      return { id: entry.id, entry_id: entryId, text, page, kind, ...(note && { note }), created_at: entry.createdAt }
    },
    remove: id => notebook.deleteEntry(id),
  }
}
