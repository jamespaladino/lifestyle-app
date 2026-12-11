// The Notebook: a book's highlights and notes, newest first. A book's AI conversation opens from Ask instead.
// The author's words are set in serif with a rule; the reader's own words in the body face.
import { BookOpen, Copy, Highlighter, MessageCircle, MoreHorizontal, Pencil, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import type { Entry } from '@/library'
import type { NotebookMatch } from '@/highlights'
import type { NotebookRepository } from '@/notebook'
import { type EntryType, type NotebookEntry, type Passage } from '@/notebook/types'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { Spinner } from '@/components/ui/spinner'
import { EntryDialog, isDerivedTitle } from './capture'
import { BlankState, ConfirmDelete, Menu } from './common'

const errorText = (cause: unknown, fallback: string) => cause instanceof Error ? cause.message : fallback
const entryLabels: Record<EntryType, { label: string; Icon: typeof Highlighter }> = {
  conversation: { label: 'Conversation', Icon: MessageCircle },
  highlight: { label: 'Highlight', Icon: Highlighter },
}

function NotebookText({ text, term }: { text: string; term?: string }) {
  if (!term) return text
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return text.split(new RegExp('(' + escaped + ')', 'iu')).map((part, index) =>
    index % 2 ? <mark key={index} data-notebook-match="" className="rounded-sm bg-primary/25 text-foreground">{part}</mark> : part)
}

export function reference({ pageNumber, chapter }: { pageNumber?: number; chapter?: string }) {
  return [chapter, pageNumber && 'p. ' + pageNumber].filter(Boolean).join(' · ')
}

export function passageQuote(passage: Passage, title?: string) {
  const ref = reference(passage)
  return passage.correctedText + (title || ref ? '\n— ' + [title, ref].filter(Boolean).join(', ') : '')
}

export function NotebookView({ notebook, entry, library, match, revision = 0 }: {
  notebook: NotebookRepository; match?: NotebookMatch; revision?: number
} & ({ entry: Entry; library?: never } | { library: Entry[]; entry?: never })) {
  const bookId = entry?.id
  const books = useMemo(() => new Map(library?.map(item => [item.id, item.book.title])), [library])
  const panel = useRef<HTMLDivElement>(null)
  const [items, setItems] = useState<NotebookEntry[] | null>(null)
  const [passages, setPassages] = useState(new Map<string, Passage>())
  const [loadError, setLoadError] = useState('')
  const [editing, setEditing] = useState<NotebookEntry | null>(null)
  const [deleting, setDeleting] = useState<NotebookEntry | null>(null)
  const [busy, setBusy] = useState(false)
  const [deleteError, setDeleteError] = useState('')

  function added(next: NotebookEntry, passage?: Passage) {
    if (passage) setPassages(current => new Map(current).set(passage.id, passage))
    setItems(current => current && [next, ...current])
  }

  async function load() {
    setLoadError('')
    try {
      // A book's conversation keeps a Notebook entry, but the Notebook doesn't list it.
      const entries = (await (bookId ? notebook.listEntries(bookId) : notebook.listAllEntries())).filter(item => item.type !== 'conversation')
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

  const visible = items?.filter(item => !library || books.has(item.bookId))
  const deletingLabel = deleting ? entryLabels[deleting.type].label.toLowerCase() : ''

  return <div ref={panel} className="flex flex-1 flex-col gap-4">
    {loadError ? <BlankState role="alert" title="Couldn't load the Notebook" description={loadError}>
      <Button variant="outline" onClick={() => void load()}>Retry</Button>
    </BlankState> : !visible ? <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner /> Loading Notebook…</p>
    : visible.length ? <ul className="grid gap-3" aria-label={entry ? 'Notebook for ' + entry.book.title : 'Notebook entries'}>
      {visible.map(item => <EntryCard key={item.id} item={item} passages={passages} bookTitle={books.get(item.bookId)}
        term={match?.id === item.id ? match.term : undefined}
        edit={() => setEditing(item)} remove={() => { setDeleteError(''); setDeleting(item) }} />)}
    </ul> : <BlankState icon={<BookOpen />} title="Nothing in the Notebook yet"
      description="Save passages and your thoughts as highlights." />}

    {editing && <EntryDialog notebook={notebook} entries={library ?? (entry ? [entry] : [])} editing={editing}
      passage={editing.passageIds[0] ? passages.get(editing.passageIds[0]) : undefined}
      close={() => setEditing(null)} saved={replace} />}
    {deleting && <ConfirmDelete title={`Delete ${deletingLabel}?`}
      description={`This ${deletingLabel} will be deleted from the Notebook.`}
      action={`Delete ${deletingLabel}`} busy={busy} error={deleteError} close={() => setDeleting(null)} confirm={() => void remove()} />}
  </div>
}

// Notebook cards sit on the page with an outline; their sides are a little wider on larger screens.
const cardClass = 'bg-transparent sm:[--card-spacing:--spacing(5)]'

// The line under an entry's text: its type, the book (on pages that show more than one), the date, and any actions.
function EntryMeta({ type, bookId, bookTitle, createdAt, children }: {
  type: EntryType; bookId: string; bookTitle?: string; createdAt?: string; children?: ReactNode
}) {
  const date = createdAt && new Date(createdAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
  return <div className="mt-1.5 flex h-5 items-center gap-2 text-xs text-muted-foreground">
    <EntryLabel type={type} />
    {bookTitle && <a className="min-w-0 truncate hover:underline" href={'#book/' + bookId}>{bookTitle}</a>}
    {bookTitle && date && <span aria-hidden="true">·</span>}
    {date && <time dateTime={createdAt} className="shrink-0">{date}</time>}
    {/* The icon button keeps its size but doesn't make the line taller, and its icon lines up with the text's right edge. */}
    {children && <div className="-my-1.5 -mr-2 ml-auto shrink-0">{children}</div>}
  </div>
}

function EntryLabel({ type, children }: { type: EntryType; children?: ReactNode }) {
  const { label, Icon } = entryLabels[type]
  // The icon alone says the type; screen readers still hear its name.
  return <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><Icon className="size-3.5" aria-hidden="true" /><span className="sr-only">{label}</span>{children}</span>
}

function EntryCard({ item, passages, bookTitle, term, edit, remove }: {
  item: NotebookEntry; passages: Map<string, Passage>; bookTitle?: string; term?: string
  edit: () => void; remove: () => void
}) {
  const passage = item.type === 'highlight' ? passages.get(item.passageIds[0]) : undefined
  const showTitle = !isDerivedTitle(item, passage)

  async function copy() {
    const text = passage ? passageQuote(passage, bookTitle) : item.title
    try { await navigator.clipboard.writeText(text); toast.success('Copied') }
    catch { toast.error('Could not copy to the clipboard.') }
  }

  return <li><Card className={cardClass}>
    <CardContent className="grid gap-2">
      {showTitle && <h3 className="font-serif text-lg leading-snug wrap-anywhere"><NotebookText text={item.title} term={term} /></h3>}
      {passage && <blockquote className="preserve-lines min-w-0 font-serif text-[1.05rem] leading-relaxed">
        <NotebookText text={passage.correctedText} term={term} />
      </blockquote>}
      <EntryMeta type={item.type} bookId={item.bookId} bookTitle={bookTitle} createdAt={item.createdAt}>
        <Menu label={entryLabels[item.type].label + ' actions'} trigger={<MoreHorizontal />}>
          <DropdownMenuItem onSelect={edit}><Pencil /> Edit</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void copy()}><Copy /> Copy</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={remove}><Trash2 /> Delete</DropdownMenuItem>
        </Menu>
      </EntryMeta>
    </CardContent>
  </Card></li>
}

