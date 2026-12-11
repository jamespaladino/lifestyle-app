// Highlights as the original Notebook UI sees them, backed by the Notebook repository.
import type { NotebookEntry } from './notebook/types'
import type { NotebookRepository } from './notebook/repository'

export type Highlight = {
  id: string
  entry_id: string
  text: string
  page: number | null
  created_at: string
}
export type NewHighlight = Pick<Highlight, 'text' | 'page'>

export const highlightLimits = { text: 10000, page: 100000 } as const

export type NotebookMatch = { id: string; term: string }

const searchLimit = 50

export interface HighlightStore {
  search(term: string, signal: AbortSignal): Promise<Highlight[]>
  listAll(): Promise<Highlight[]>
  list(entryId: string): Promise<Highlight[]>
  add(entryId: string, highlight: NewHighlight): Promise<Highlight>
  remove(id: string): Promise<void>
}

export function validateHighlight({ text, page }: NewHighlight): NewHighlight {
  const trimmed = text.trim()
  if (!trimmed) throw new Error('Enter the passage you want to save.')
  if (trimmed.length > highlightLimits.text) throw new Error('Entries can be up to ' + highlightLimits.text.toLocaleString() + ' characters.')
  if (page !== null && (!Number.isInteger(page) || page < 1 || page > highlightLimits.page)) throw new Error('Enter a page number from 1 to ' + highlightLimits.page.toLocaleString() + '.')
  return { text: trimmed, page }
}

// Presents the Notebook's highlights in the shape the current Notebook UI expects.
// Replaced by the Notebook views in src/components/notebook.tsx as they land.
export function highlightStoreFrom(notebook: NotebookRepository): HighlightStore {
  async function toHighlights(entries: NotebookEntry[]) {
    const highlights = entries.filter(entry => entry.type === 'highlight')
    const passages = new Map((await notebook.getPassages(highlights.flatMap(entry => entry.passageIds))).map(passage => [passage.id, passage]))
    return highlights.flatMap((entry): Highlight[] => {
      const passage = passages.get(entry.passageIds[0])
      return passage ? [{ id: entry.id, entry_id: entry.bookId, created_at: entry.createdAt, text: passage.correctedText, page: passage.pageNumber ?? null }] : []
    })
  }
  return {
    async search(term, signal) {
      if (!term.trim()) return []
      return (await toHighlights(await notebook.searchEntries(term, signal))).slice(0, searchLimit)
    },
    async listAll() { return toHighlights(await notebook.listAllEntries()) },
    async list(entryId) { return toHighlights(await notebook.listEntries(entryId)) },
    async add(entryId, highlight) {
      const { text, page } = validateHighlight(highlight)
      const passage = await notebook.createPassage({ bookId: entryId, correctedText: text, captureMethod: 'manual', pageNumber: page ?? undefined })
      const entry = await notebook.createEntry({ bookId: entryId, passageIds: [passage.id] })
      return { id: entry.id, entry_id: entryId, text, page, created_at: entry.createdAt }
    },
    remove: id => notebook.deleteEntry(id),
  }
}
