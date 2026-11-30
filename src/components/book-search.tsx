import { Command } from 'cmdk'
import { BookOpen, Search } from 'lucide-react'
import { useDeferredValue, useMemo, useState } from 'react'
import { words } from '../insights/classification'
import type { Entry } from '../library'
import { Modal, Spinner } from './ui'

export default function BookSearch({ entries, loading, openBook, close }: {
  entries: Entry[]; loading: boolean; openBook: (id: string) => void; close: () => void
}) {
  const [query, setQuery] = useState('')
  const index = useMemo(() => [...entries]
    .sort((a, b) => a.book.title.localeCompare(b.book.title))
    .map(entry => ({ entry, title: words(entry.book.title) })), [entries])
  const deferredQuery = useDeferredValue(query)
  const pending = loading || deferredQuery !== query
  const results = useMemo(() => {
    const term = words(deferredQuery)
    const terms = term.split(' ').filter(Boolean)
    const matches = index.filter(book => terms.every(part => book.title.includes(part)))
    if (!term) return matches
    return [...matches.filter(book => book.title.startsWith(term)), ...matches.filter(book => !book.title.startsWith(term))]
  }, [deferredQuery, index])

  return <Modal title="Search books" description="Find a book in your library by title." close={close} className="book-search-dialog">
    <Command label="Search book titles" shouldFilter={false} loop vimBindings={false} className="book-search-command" data-slot="command">
      <div className="book-search-input">
        <Search size={18} aria-hidden="true" />
        <Command.Input placeholder="Search book titles…" value={query} onValueChange={setQuery}
          autoFocus data-slot="command-input" />
      </div>
      <Command.List label="Matching book titles" className="book-search-list" data-slot="command-list">
        {pending ? <div role="status" className="muted book-search-empty search-loading"><Spinner />Searching books…</div> : <>
          <Command.Empty className="muted book-search-empty">{entries.length ? 'No matching book titles.' : 'Your library is empty.'}</Command.Empty>
          {results.slice(0, 50).map(({ entry }) => <Command.Item key={entry.id} value={entry.id} onSelect={() => openBook(entry.id)}
            className="book-search-item" data-slot="command-item">
            <BookOpen size={16} aria-hidden="true" />
            <span><strong>{entry.book.title}</strong>{entry.book.authors.length > 0 && <small>{entry.book.authors.join(', ')}</small>}</span>
          </Command.Item>)}
        </>}
      </Command.List>
    </Command>
  </Modal>
}
