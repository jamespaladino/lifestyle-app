// The Notebook: a book's highlights, notes and AI conversations, newest first.
// The author's words are set in serif with a rule; the reader's own words in the body face.
import { BookOpen, Copy, Highlighter, MessagesSquare, MoreHorizontal, NotebookPen, Pencil, Search, Trash2, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import type { Entry } from '@/library'
import type { NotebookMatch } from '@/highlights'
import type { NotebookRepository } from '@/notebook'
import { deriveTitle, matchesTerm } from '@/notebook/repository'
import { type EntryType, type NotebookEntry, type Passage } from '@/notebook/types'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardHeader } from '@/components/ui/card'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import { Spinner } from '@/components/ui/spinner'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { EntryDialog } from './capture'
import { ConversationView, type ConversationStart } from './conversation-loader'
import { BlankState, ConfirmDelete, Menu } from './common'

const errorText = (cause: unknown, fallback: string) => cause instanceof Error ? cause.message : fallback
const filters = { all: 'All', conversation: 'Conversations', highlight: 'Highlights', note: 'Notes' } as const
type Filter = keyof typeof filters
const entryLabels: Record<EntryType, { label: string; Icon: typeof Highlighter }> = {
  conversation: { label: 'Conversation', Icon: MessagesSquare },
  highlight: { label: 'Highlight', Icon: Highlighter },
  note: { label: 'Note', Icon: NotebookPen },
}

export function NotebookText({ text, term }: { text: string; term?: string }) {
  if (!term) return text
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return text.split(new RegExp('(' + escaped + ')', 'iu')).map((part, index) =>
    index % 2 ? <mark key={index} data-notebook-match="" className="rounded-sm bg-primary/25 text-foreground">{part}</mark> : part)
}

// A title Folio generated from the entry's own text adds nothing on the card, so only a title set elsewhere is shown.
function isDerivedTitle(item: NotebookEntry, passage?: Passage) {
  return item.title === deriveTitle(passage ? passage.correctedText : item.content)
}

export function reference({ pageNumber, chapter }: { pageNumber?: number; chapter?: string }) {
  return [chapter, pageNumber && 'p. ' + pageNumber].filter(Boolean).join(' · ')
}

export function passageQuote(passage: Passage, title?: string) {
  const ref = reference(passage)
  return passage.correctedText + (title || ref ? '\n— ' + [title, ref].filter(Boolean).join(', ') : '')
}

export function NotebookView({ notebook, entry, library, match, revision = 0, children }: {
  notebook: NotebookRepository; match?: NotebookMatch; revision?: number; children?: ReactNode
} & ({ entry: Entry; library?: never } | { library: Entry[]; entry?: never })) {
  const bookId = entry?.id
  const books = useMemo(() => new Map(library?.map(item => [item.id, item.book.title])), [library])
  const legacyNotes = library?.filter(item => item.notes.trim()) ?? []
  const panel = useRef<HTMLDivElement>(null)
  const [items, setItems] = useState<NotebookEntry[] | null>(null)
  const [passages, setPassages] = useState(new Map<string, Passage>())
  const [loadError, setLoadError] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<NotebookEntry | null>(null)
  const [deleting, setDeleting] = useState<NotebookEntry | null>(null)
  const [busy, setBusy] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [talking, setTalking] = useState<{ book: Entry; conversationId?: string; start?: ConversationStart } | null>(null)
  const bookFor = (id: string) => entry ?? library?.find(item => item.id === id)

  function talk(item: NotebookEntry) {
    const book = bookFor(item.bookId)
    if (!book) return
    if (item.type === 'conversation') setTalking({ book, conversationId: item.conversationId })
    // A highlight brings its passage and the reader's note on it; a note brings itself.
    else setTalking({ book, start: { passageIds: item.passageIds, contextEntryIds: item.content.trim() ? [item.id] : [] } })
  }

  function added(next: NotebookEntry, passage?: Passage) {
    if (passage) setPassages(current => new Map(current).set(passage.id, passage))
    setItems(current => current && [next, ...current])
    setFilter('all')
    setQuery('')
  }

  async function load() {
    setLoadError('')
    try {
      const entries = await (bookId ? notebook.listEntries(bookId) : notebook.listAllEntries())
      const found = await notebook.getPassages([...new Set(entries.flatMap(item => item.passageIds))])
      setPassages(new Map(found.map(passage => [passage.id, passage])))
      setItems(entries)
    } catch (cause) { setLoadError(errorText(cause, 'Could not load the Notebook.')) }
  }
  useEffect(() => { setItems(null); void load() }, [bookId, notebook, revision])

  useEffect(() => {
    if (!match) return
    const frame = requestAnimationFrame(() => panel.current?.querySelector('[data-notebook-match]')?.scrollIntoView({ block: 'center' }))
    return () => cancelAnimationFrame(frame)
  }, [match, items])

  function replace(next: NotebookEntry, passage?: Passage) {
    setItems(current => current?.map(item => item.id === next.id ? next : item) ?? null)
    if (passage) setPassages(current => new Map(current).set(passage.id, passage))
  }

  async function remove() {
    if (!deleting) return
    setBusy(true); setDeleteError('')
    try {
      await notebook.deleteEntry(deleting.id)
      setItems(current => current?.filter(item => item.id !== deleting.id) ?? null)
      setDeleting(null)
    } catch (cause) { setDeleteError(errorText(cause, 'Could not delete the entry.')) }
    finally { setBusy(false) }
  }

  const term = query.trim()
  const visible = items?.filter(item => (!library || books.has(item.bookId)) && (filter === 'all' || item.type === filter)
    && (!term || matchesTerm(item, passages, term)))
  const showLegacy = filter === 'all' || filter === 'note'
  const legacyVisible = showLegacy ? legacyNotes.filter(item => !term || item.notes.toLowerCase().includes(term.toLowerCase())) : []
  const deletingLabel = deleting ? entryLabels[deleting.type].label.toLowerCase() : ''
  const highlightTerm = term || undefined

  return <div ref={panel} className="flex flex-1 flex-col gap-4">
    <div className="flex flex-wrap items-center gap-2">
      <ToggleGroup type="single" variant="outline" size="sm" spacing={0} aria-label="Show entries" value={filter}
        className="max-w-full overflow-x-auto" onValueChange={value => { if (value) setFilter(value as Filter) }}>
        {(Object.entries(filters) as [Filter, string][]).map(([value, label]) => <ToggleGroupItem key={value} value={value}>{label}</ToggleGroupItem>)}
      </ToggleGroup>
      <InputGroup className="h-8 min-w-40 flex-1 sm:max-w-64">
        <InputGroupAddon><Search /></InputGroupAddon>
        <InputGroupInput aria-label="Search the Notebook" placeholder="Search" value={query} onChange={event => setQuery(event.target.value)} />
        {query && <InputGroupAddon align="inline-end">
          <InputGroupButton size="icon-xs" aria-label="Clear search" onClick={() => setQuery('')}><X /></InputGroupButton>
        </InputGroupAddon>}
      </InputGroup>
    </div>
    {children}
    {loadError ? <BlankState role="alert" title="Couldn't load the Notebook" description={loadError}>
      <Button variant="outline" onClick={() => void load()}>Retry</Button>
    </BlankState> : !visible ? <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner /> Loading Notebook…</p>
    : visible.length || legacyVisible.length ? <ul className="grid gap-3" aria-label={entry ? 'Notebook for ' + entry.book.title : 'Notebook entries'}>
      {visible.map(item => <EntryCard key={item.id} item={item} passages={passages} bookTitle={books.get(item.bookId)}
        term={match?.id === item.id ? match.term : highlightTerm}
        edit={() => setEditing(item)} remove={() => { setDeleteError(''); setDeleting(item) }}
        open={item.type === 'conversation' && item.conversationId ? () => talk(item) : undefined}
        ask={item.type !== 'conversation' ? () => talk(item) : undefined} />)}
      {legacyVisible.map(item => <li key={'legacy:' + item.id}><Card className="py-4"><CardContent className="grid gap-2">
        <BookLink id={item.id} title={item.book.title} />
        <EntryLabel type="note" />
        <p className="preserve-lines text-sm"><NotebookText text={item.notes} term={highlightTerm} /></p>
      </CardContent></Card></li>)}
    </ul> : term || filter !== 'all' ? <BlankState icon={<Search />} title="No matching entries" />
    : !children && <BlankState icon={<BookOpen />} title="Nothing in the Notebook yet"
      description="Save passages as highlights, write notes, and keep conversations about what you read." />}

    {editing && <EntryDialog notebook={notebook} entries={library ?? (entry ? [entry] : [])} editing={editing}
      passage={editing.passageIds[0] ? passages.get(editing.passageIds[0]) : undefined}
      close={() => setEditing(null)} saved={replace} />}
    {talking && <ConversationView notebook={notebook} book={talking.book} conversationId={talking.conversationId} start={talking.start}
      close={() => setTalking(null)} changed={() => void load()} />}
    {deleting && <ConfirmDelete title={`Delete ${deletingLabel}?`}
      description={deleting.type === 'conversation' ? 'This conversation and its messages will be deleted. Passages saved elsewhere in the Notebook are kept.'
        : `This ${deletingLabel} will be deleted from the Notebook.`}
      action={`Delete ${deletingLabel}`} busy={busy} error={deleteError} close={() => setDeleting(null)} confirm={() => void remove()} />}
  </div>
}

function BookLink({ id, title }: { id: string; title: string }) {
  return <a className="inline-block font-medium wrap-anywhere hover:underline" href={'#book/' + id}>{title}</a>
}

function EntryLabel({ type, children }: { type: EntryType; children?: ReactNode }) {
  const { label, Icon } = entryLabels[type]
  // The icon alone says the type; screen readers still hear its name.
  return <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><Icon className="size-3.5" aria-hidden="true" /><span className="sr-only">{label}</span>{children}</span>
}

function EntryCard({ item, passages, bookTitle, term, edit, remove, open, ask }: {
  item: NotebookEntry; passages: Map<string, Passage>; bookTitle?: string; term?: string
  edit: () => void; remove: () => void; open?: () => void; ask?: () => void
}) {
  const date = new Date(item.createdAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
  const passage = item.type === 'highlight' ? passages.get(item.passageIds[0]) : undefined
  const ref = reference(passage ?? item)
  const label = entryLabels[item.type].label.toLowerCase()
  const showTitle = item.type === 'conversation' || !isDerivedTitle(item, passage)

  async function copy() {
    const text = passage ? passageQuote(passage, bookTitle) + (item.content ? '\n\n' + item.content : '') : item.content || item.title
    try { await navigator.clipboard.writeText(text); toast.success('Copied') }
    catch { toast.error('Could not copy to the clipboard.') }
  }

  return <li><Card className="gap-2">
    <CardHeader className="items-center">
      <div className="flex min-w-0 items-center gap-2">
        <EntryLabel type={item.type} />
        {bookTitle && <BookLink id={item.bookId} title={bookTitle} />}
      </div>
      <CardAction>
        <Menu label={entryLabels[item.type].label + ' actions'} trigger={<MoreHorizontal />} triggerClassName="size-7 text-muted-foreground">
          {ask && <DropdownMenuItem onSelect={ask}><MessagesSquare /> Ask about this</DropdownMenuItem>}
          {item.type !== 'conversation' && <DropdownMenuItem onSelect={edit}><Pencil /> Edit</DropdownMenuItem>}
          {item.type !== 'conversation' && <DropdownMenuItem onSelect={() => void copy()}><Copy /> Copy</DropdownMenuItem>}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={remove}><Trash2 /> Delete {label}</DropdownMenuItem>
        </Menu>
      </CardAction>
    </CardHeader>
    <CardContent className="grid gap-2">
      {showTitle && (open
        ? <button type="button" className="justify-self-start text-left font-serif text-lg leading-snug hover:underline" onClick={open}>
          <NotebookText text={item.title} term={term} /></button>
        : <h3 className="font-serif text-lg leading-snug wrap-anywhere"><NotebookText text={item.title} term={term} /></h3>)}
      {passage && <blockquote className="preserve-lines min-w-0 font-serif text-[1.05rem] leading-relaxed">
        <NotebookText text={passage.correctedText} term={term} />
      </blockquote>}
      {item.content && <p className="preserve-lines text-sm"><NotebookText text={item.content} term={term} /></p>}
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {ref && <><span>{ref}</span><span aria-hidden="true">·</span></>}
        <time dateTime={item.createdAt}>{date}</time>
        {open && <Button variant="outline" size="sm" className="ml-auto" onClick={open}>Continue</Button>}
      </div>
    </CardContent>
  </Card></li>
}

