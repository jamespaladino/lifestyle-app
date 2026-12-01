import { BookOpen, Highlighter, NotebookPen } from 'lucide-react'
import { useDeferredValue, useEffect, useMemo, useState } from 'react'
import { words } from '../insights/classification'
import type { Entry, Metadata } from '../library'
import { containsNotebookText, legacyNoteId, type Highlight, type HighlightStore, type NotebookMatch } from '../highlights'
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Spinner } from '@/components/ui/spinner'

function excerpt(text: string, term: string) {
  const start = Math.max(0, text.toLowerCase().indexOf(term.toLowerCase()) - 24)
  const end = start + 120
  return (start ? '…' : '') + text.slice(start, end).trim() + (end < text.length ? '…' : '')
}

export default function BookSearch({ entries, classifications, store, loading, openBook, close }: {
  entries: Entry[]; classifications: ReadonlyMap<string, Pick<Metadata, 'genres' | 'subjects'>>; store: HighlightStore; loading: boolean
  openBook: (id: string, match?: NotebookMatch) => void; close: () => void
}) {
  const [query, setQuery] = useState('')
  const [reply, setReply] = useState<{ term: string; items: Highlight[]; failed?: boolean }>()
  const index = useMemo(() => [...entries]
    .sort((a, b) => a.book.title.localeCompare(b.book.title))
    .map(entry => {
      const { title, subtitle, authors, description, publication_year, isbn, page_count } = entry.book
      const { genres, subjects } = classifications.get(entry.id) ?? entry.book
      const isbnDigits = isbn?.replace(/[\s-]/g, '').toLowerCase() ?? ''
      const details = [
        subtitle,
        authors.join(', '),
        publication_year && (publication_year < 0 ? Math.abs(publication_year) + ' BCE' : String(publication_year)),
        isbn && 'ISBN ' + isbn,
        page_count && page_count + ' pages',
        genres.join(', '),
        subjects.join(', '),
        description,
      ].filter((value): value is string => Boolean(value))
      return {
        entry, title: words(title), isbnDigits, details,
        searchable: words([title, ...details, isbnDigits].join(' ')),
      }
    }), [entries, classifications])
  const booksById = useMemo(() => new Map(entries.map(entry => [entry.id, entry])), [entries])
  const deferredQuery = useDeferredValue(query)
  const term = deferredQuery.trim()
  const pending = loading || deferredQuery !== query
  const notebookPending = Boolean(term && reply?.term !== term)

  useEffect(() => {
    if (!term) {
      setReply(undefined)
      return
    }
    const controller = new AbortController()
    const timeout = setTimeout(() => {
      void store.search(term, controller.signal).then(items => {
        if (!controller.signal.aborted) setReply({ term, items })
      }).catch(() => {
        if (!controller.signal.aborted) setReply({ term, items: [], failed: true })
      })
    }, 200)
    return () => { clearTimeout(timeout); controller.abort() }
  }, [store, term])

  const results = useMemo(() => {
    const normalized = words(deferredQuery)
    const terms = normalized.split(' ').filter(Boolean)
    const isbnQuery = deferredQuery.trim().replace(/^ISBN(?:-1[03])?\s*:?\s*/i, '').replace(/[\s-]/g, '').toLowerCase()
    const isIsbn = /^(?:\d{9}[\dx]|\d{13})$/.test(isbnQuery)
    return index.filter(book => isIsbn ? book.isbnDigits === isbnQuery : terms.every(part => book.searchable.includes(part)))
      .map(book => {
        const titleMatch = terms.every(part => book.title.includes(part))
        const detail = isIsbn ? 'ISBN ' + book.entry.book.isbn
          : !titleMatch ? book.details.find(field => terms.every(part => words(field).includes(part))) : undefined
        return {
          entry: book.entry,
          context: detail ? excerpt(detail, deferredQuery.trim()) : book.entry.book.authors.join(', '),
          rank: book.title.startsWith(normalized) ? 0 : titleMatch ? 1 : 2,
        }
      }).sort((a, b) => a.rank - b.rank)
  }, [deferredQuery, index])
  const notebook = term && reply?.term === term ? reply.items : []
  const legacy = term ? entries.filter(entry => containsNotebookText(entry.notes, term)) : []

  return <CommandDialog open onOpenChange={open => { if (!open) close() }} title="Search library"
    description="Search book details, notes, and highlights in your library." className="sm:max-w-xl">
    <Command label="Search library" shouldFilter={false} loop vimBindings={false}>
      <CommandInput placeholder="Search books, notes, and highlights…" value={query} onValueChange={setQuery} autoFocus />
      <CommandList label="Library search results" className="max-h-[min(24rem,60dvh)] px-1 pt-2">
        {pending ? <div role="status" className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground"><Spinner />Searching…</div> : <>
          {!notebookPending && !reply?.failed && <CommandEmpty>{entries.length ? 'No matches found.' : 'Your library is empty.'}</CommandEmpty>}
          {results.length > 0 && <CommandGroup heading="Books">
            {results.slice(0, 50).map(({ entry, context }) => <CommandItem key={entry.id} value={'book:' + entry.id} onSelect={() => openBook(entry.id)}>
              <BookOpen aria-hidden="true" />
              <span className="grid min-w-0"><span className="truncate font-medium">{entry.book.title}</span>
                {context && <small className="truncate text-xs text-muted-foreground">{context}</small>}</span>
            </CommandItem>)}
          </CommandGroup>}
          {(['note', 'highlight'] as const).map(kind => {
            const items = notebook.filter(item => (item.kind ?? 'highlight') === kind && booksById.has(item.entry_id))
            const Icon = kind === 'note' ? NotebookPen : Highlighter
            if (!items.length && (kind !== 'note' || !legacy.length)) return null
            return <CommandGroup key={kind} heading={kind === 'note' ? 'Notes' : 'Highlights'}>
              {items.map(item => {
                const text = containsNotebookText(item.text, term) ? item.text : item.note ?? item.text
                const book = booksById.get(item.entry_id)!
                return <CommandItem key={item.id} value={'annotation:' + item.id} onSelect={() => openBook(book.id, { id: item.id, term })}>
                  <Icon aria-hidden="true" />
                  <span className="grid min-w-0">
                    <span className="truncate font-medium">{book.book.title}</span>
                    <small className="truncate text-xs text-muted-foreground">
                      {item.page ? 'Page ' + item.page + ' · ' : ''}{excerpt(text, term)}
                    </small>
                  </span>
                </CommandItem>
              })}
              {kind === 'note' && legacy.slice(0, 50).map(entry => <CommandItem key={entry.id} value={'legacy:' + entry.id}
                onSelect={() => openBook(entry.id, { id: legacyNoteId, term })}>
                <NotebookPen aria-hidden="true" />
                <span className="grid min-w-0"><span className="truncate font-medium">{entry.book.title}</span>
                  <small className="truncate text-xs text-muted-foreground">{excerpt(entry.notes, term)}</small></span>
              </CommandItem>)}
            </CommandGroup>
          })}
          {notebookPending && <p role="status" className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground"><Spinner /> Searching notes and highlights…</p>}
          {term && reply?.term === term && reply.failed && <p role="alert" className="px-3 py-2 text-xs text-destructive">Couldn’t search saved notes and highlights.</p>}
        </>}
      </CommandList>
    </Command>
  </CommandDialog>
}
