// The Notebook: a book's highlights, notes and AI conversations, newest first.
// The author's words are set in serif with a rule; the reader's own words in the body face.
import { BookOpen, Copy, File, Highlighter, MessageCircle, MoreHorizontal, Pencil, Trash2 } from 'lucide-react'
import { conversationMarkdown, fileName, saveFile } from '@/notebook/backup'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import type { Entry } from '@/library'
import type { NotebookMatch } from '@/highlights'
import type { NotebookRepository } from '@/notebook'
import { deriveTitle } from '@/notebook/repository'
import { type EntryType, type NotebookEntry, type Passage } from '@/notebook/types'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { Spinner } from '@/components/ui/spinner'
import { EntryDialog } from './capture'
import { ConversationView, type ConversationStart } from './conversation-loader'
import { BlankState, ConfirmDelete, Menu } from './common'

const errorText = (cause: unknown, fallback: string) => cause instanceof Error ? cause.message : fallback
const entryLabels: Record<EntryType, { label: string; Icon: typeof Highlighter }> = {
  conversation: { label: 'Conversation', Icon: MessageCircle },
  highlight: { label: 'Highlight', Icon: Highlighter },
  // A note is a highlight without a passage.
  note: { label: 'Highlight', Icon: Highlighter },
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
  const [editing, setEditing] = useState<NotebookEntry | null>(null)
  const [deleting, setDeleting] = useState<NotebookEntry | null>(null)
  const [busy, setBusy] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [talking, setTalking] = useState<{ book: Entry; conversationId?: string; start?: ConversationStart } | null>(null)
  const bookFor = (id: string) => entry ?? library?.find(item => item.id === id)

  // Saves one conversation as Markdown: its passages quoted, then each question and answer.
  async function exportConversation(item: NotebookEntry) {
    try {
      const conversation = await notebook.getConversation(item.conversationId!)
      if (!conversation) throw new Error('missing')
      const [messages, passages] = await Promise.all([notebook.listMessages(conversation.id), notebook.getPassages(conversation.passageIds)])
      saveFile(fileName(conversation.title) + '.md', conversationMarkdown(conversation, messages, passages, '#'), 'text/markdown;charset=utf-8')
    } catch { toast.error('Could not export this conversation.') }
  }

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

  const visible = items?.filter(item => !library || books.has(item.bookId))
  const deletingLabel = deleting ? entryLabels[deleting.type].label.toLowerCase() : ''

  return <div ref={panel} className="flex flex-1 flex-col gap-4">
    {children}
    {loadError ? <BlankState role="alert" title="Couldn't load the Notebook" description={loadError}>
      <Button variant="outline" onClick={() => void load()}>Retry</Button>
    </BlankState> : !visible ? <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner /> Loading Notebook…</p>
    : visible.length || legacyNotes.length ? <ul className="grid gap-3" aria-label={entry ? 'Notebook for ' + entry.book.title : 'Notebook entries'}>
      {visible.map(item => <EntryCard key={item.id} item={item} passages={passages} bookTitle={books.get(item.bookId)}
        term={match?.id === item.id ? match.term : undefined}
        edit={() => setEditing(item)} remove={() => { setDeleteError(''); setDeleting(item) }}
        open={item.type === 'conversation' && item.conversationId ? () => talk(item) : undefined}
        ask={item.type !== 'conversation' ? () => talk(item) : undefined}
        exportItem={item.type === 'conversation' && item.conversationId ? () => void exportConversation(item) : undefined} />)}
      {legacyNotes.map(item => <li key={'legacy:' + item.id}><Card className={cardClass}><CardContent className="grid gap-2">
        <p className="preserve-lines text-sm"><NotebookText text={item.notes} /></p>
        <EntryMeta type="note" bookId={item.id} bookTitle={item.book.title} />
      </CardContent></Card></li>)}
    </ul> : !children && <BlankState icon={<BookOpen />} title="Nothing in the Notebook yet"
      description="Save passages and your thoughts as highlights, and keep conversations about what you read." />}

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

function EntryCard({ item, passages, bookTitle, term, edit, remove, open, ask, exportItem }: {
  item: NotebookEntry; passages: Map<string, Passage>; bookTitle?: string; term?: string
  edit: () => void; remove: () => void; open?: () => void; ask?: () => void; exportItem?: () => void
}) {
  const passage = item.type === 'highlight' ? passages.get(item.passageIds[0]) : undefined
  const showTitle = item.type === 'conversation' || !isDerivedTitle(item, passage)

  async function copy() {
    const text = passage ? passageQuote(passage, bookTitle) + (item.content ? '\n\n' + item.content : '') : item.content || item.title
    try { await navigator.clipboard.writeText(text); toast.success('Copied') }
    catch { toast.error('Could not copy to the clipboard.') }
  }

  return <li><Card className={cardClass}>
    <CardContent className="grid gap-2">
      {showTitle && (open
        ? <button type="button" className="justify-self-start text-left font-serif text-lg leading-snug hover:underline" onClick={open}>
          <NotebookText text={item.title} term={term} /></button>
        : <h3 className="font-serif text-lg leading-snug wrap-anywhere"><NotebookText text={item.title} term={term} /></h3>)}
      {passage && <blockquote className="preserve-lines min-w-0 font-serif text-[1.05rem] leading-relaxed">
        <NotebookText text={passage.correctedText} term={term} />
      </blockquote>}
      {item.content && <p className="preserve-lines text-sm"><NotebookText text={item.content} term={term} /></p>}
      <EntryMeta type={item.type} bookId={item.bookId} bookTitle={bookTitle} createdAt={item.createdAt}>
        <Menu label={entryLabels[item.type].label + ' actions'} trigger={<MoreHorizontal />}>
          {ask && <DropdownMenuItem onSelect={ask}><MessageCircle /> Ask about this</DropdownMenuItem>}
          {item.type !== 'conversation' && <DropdownMenuItem onSelect={edit}><Pencil /> Edit</DropdownMenuItem>}
          {item.type !== 'conversation' && <DropdownMenuItem onSelect={() => void copy()}><Copy /> Copy</DropdownMenuItem>}
          {exportItem && <DropdownMenuItem onSelect={exportItem}><File /> Export</DropdownMenuItem>}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={remove}><Trash2 /> Delete</DropdownMenuItem>
        </Menu>
      </EntryMeta>
    </CardContent>
  </Card></li>
}

