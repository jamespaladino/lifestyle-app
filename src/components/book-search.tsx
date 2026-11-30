import { BookOpen } from 'lucide-react'
import { useDeferredValue, useMemo, useState } from 'react'
import { words } from '../insights/classification'
import type { Entry } from '../library'
import { Command, CommandDialog, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Spinner } from '@/components/ui/spinner'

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

  return <CommandDialog open onOpenChange={open => { if (!open) close() }} title="Search books"
    description="Find a book in your library by title." className="sm:max-w-xl">
    <Command label="Search book titles" shouldFilter={false} loop vimBindings={false}>
      <CommandInput placeholder="Search book titles…" value={query} onValueChange={setQuery} autoFocus />
      <CommandList label="Matching book titles" className="max-h-[min(24rem,60dvh)]">
        {pending ? <div role="status" className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground"><Spinner />Searching books…</div> : <>
          <CommandEmpty>{entries.length ? 'No matching book titles.' : 'Your library is empty.'}</CommandEmpty>
          {results.slice(0, 50).map(({ entry }) => <CommandItem key={entry.id} value={entry.id} onSelect={() => openBook(entry.id)}>
            <BookOpen aria-hidden="true" />
            <span className="grid min-w-0"><span className="truncate font-medium">{entry.book.title}</span>
              {entry.book.authors.length > 0 && <small className="truncate text-xs text-muted-foreground">{entry.book.authors.join(', ')}</small>}</span>
          </CommandItem>)}
        </>}
      </CommandList>
    </Command>
  </CommandDialog>
}
