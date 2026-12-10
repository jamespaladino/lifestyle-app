// The Notebook: a book's highlights, notes and AI conversations, newest first.
// The author's words are set in serif with a rule; the reader's own words in the body face.
import { BookOpen, Camera, ChevronDown, Copy, ImageUp, Plus, Highlighter, MessagesSquare, MoreHorizontal, NotebookPen, Paperclip, Pencil, Search, TextCursorInput, Trash2, X } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { toast } from 'sonner'
import type { Entry } from '@/library'
import type { NotebookMatch } from '@/highlights'
import type { NotebookRepository } from '@/notebook'
import { deriveTitle, matchesTerm } from '@/notebook/repository'
import { notebookLimits, type EntryType, type NotebookEntry, type Passage } from '@/notebook/types'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Command, CommandEmpty, CommandInput } from '@/components/ui/command'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { decode, fullCrop, renderForOcr } from '@/capture/image'
import { recognize } from '@/capture/ocr'
import { CaptureDialog, PhotoInputs, type PhotoSource } from './capture'
import { CommandResults, CommandRow } from './command'
import { BlankState, ConfirmDelete, Cover, FormField, Menu, Modal } from './common'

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

// A title Folio generated from the entry's own text adds nothing on the card, so it is shown only once renamed.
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

// Loads a photo from the Notebook and shows it; the object URL is released when it unmounts.
export function PassagePhoto({ notebook, assetId, className }: { notebook: NotebookRepository; assetId: string; className?: string }) {
  const [url, setUrl] = useState<string>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    let created: string | undefined
    setUrl(undefined); setFailed(false)
    notebook.getAssetBlob(assetId).then(blob => {
      if (!active) return
      if (!blob) { setFailed(true); return }
      created = URL.createObjectURL(blob)
      setUrl(created)
    }, () => { if (active) setFailed(true) })
    return () => { active = false; if (created) URL.revokeObjectURL(created) }
  }, [notebook, assetId])
  if (failed) return null
  return url ? <img src={url} alt="Photo of the passage" className={className} />
    : <span className={'flex items-center justify-center bg-muted ' + (className ?? '')} role="status" aria-label="Loading photo"><Spinner /></span>
}

export function NotebookView({ notebook, entry, library, match, revision = 0, openConversation, askAbout, children }: {
  notebook: NotebookRepository; match?: NotebookMatch; revision?: number; children?: ReactNode
  openConversation?: (entry: NotebookEntry) => void; askAbout?: (entry: NotebookEntry) => void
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
  const [renaming, setRenaming] = useState<NotebookEntry | null>(null)
  const [deleting, setDeleting] = useState<NotebookEntry | null>(null)
  const [busy, setBusy] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [capturing, setCapturing] = useState<{ source?: PhotoSource } | null>(null)
  const [writing, setWriting] = useState(false)
  const cameraRef = useRef<HTMLInputElement>(null)
  const uploadRef = useRef<HTMLInputElement>(null)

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
      {entry && <div className="ml-auto flex items-center gap-2">
        <PhotoInputs cameraRef={cameraRef} uploadRef={uploadRef} choose={source => setCapturing({ source })} />
        <Menu label="Capture a passage" primary trigger={<><Camera /> Capture</>} triggerClassName="h-8">
          <DropdownMenuItem onSelect={() => cameraRef.current?.click()}><Camera /> Take a photo</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => uploadRef.current?.click()}><ImageUp /> Choose a photo</DropdownMenuItem>
        </Menu>
        <Menu label="Add to Notebook" textTrigger trigger={<><Plus /> Add</>} triggerClassName="h-8">
          <DropdownMenuItem onSelect={() => setCapturing({})}><Highlighter /> Paste or type a passage</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setWriting(true)}><NotebookPen /> Write a note</DropdownMenuItem>
        </Menu>
      </div>}
    </div>
    {children}
    {loadError ? <BlankState role="alert" title="Couldn't load the Notebook" description={loadError}>
      <Button variant="outline" onClick={() => void load()}>Retry</Button>
    </BlankState> : !visible ? <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner /> Loading Notebook…</p>
    : visible.length || legacyVisible.length ? <ul className="grid gap-3" aria-label={entry ? 'Notebook for ' + entry.book.title : 'Notebook entries'}>
      {visible.map(item => <EntryCard key={item.id} notebook={notebook} item={item} passages={passages} bookTitle={books.get(item.bookId)}
        term={match?.id === item.id ? match.term : highlightTerm}
        edit={() => setEditing(item)} rename={() => setRenaming(item)} remove={() => { setDeleteError(''); setDeleting(item) }}
        open={openConversation && item.type === 'conversation' ? () => openConversation(item) : undefined}
        ask={askAbout && item.type !== 'conversation' ? () => askAbout(item) : undefined} />)}
      {legacyVisible.map(item => <li key={'legacy:' + item.id}><Card className="py-4"><CardContent className="grid gap-2">
        <BookLink id={item.id} title={item.book.title} />
        <EntryLabel type="note" />
        <p className="preserve-lines text-sm"><NotebookText text={item.notes} term={highlightTerm} /></p>
      </CardContent></Card></li>)}
    </ul> : term || filter !== 'all' ? <BlankState icon={<Search />} title="No matching entries" />
    : !children && <BlankState icon={<BookOpen />} title="Nothing in the Notebook yet"
      description="Save passages as highlights, write notes, and keep conversations about what you read." />}

    {editing && <EntryEditor notebook={notebook} entries={[]} editing={editing}
      passage={editing.passageIds[0] ? passages.get(editing.passageIds[0]) : undefined}
      close={() => setEditing(null)} saved={replace} />}
    {entry && capturing && <CaptureDialog notebook={notebook} book={entry} initial={capturing.source}
      close={() => setCapturing(null)} saved={(next, passage) => { added(next, passage); toast.success('Highlight saved') }} />}
    {entry && writing && <EntryEditor notebook={notebook} entries={[entry]} initialType="note"
      close={() => setWriting(false)} saved={(next, passage) => { added(next, passage); toast.success('Note saved') }} />}
    {renaming && <RenameEntry notebook={notebook} item={renaming} close={() => setRenaming(null)} saved={replace} />}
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
  return <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><Icon className="size-3.5" /> {label}{children}</span>
}

function EntryCard({ notebook, item, passages, bookTitle, term, edit, rename, remove, open, ask }: {
  notebook: NotebookRepository; item: NotebookEntry; passages: Map<string, Passage>; bookTitle?: string; term?: string
  edit: () => void; rename: () => void; remove: () => void; open?: () => void; ask?: () => void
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

  return <li><Card className="relative py-4">
    <CardContent className="grid gap-2 pr-12">
      {bookTitle && <BookLink id={item.bookId} title={bookTitle} />}
      <EntryLabel type={item.type} />
      {showTitle && (open
        ? <button type="button" className="justify-self-start text-left font-serif text-lg leading-snug hover:underline" onClick={open}>
          <NotebookText text={item.title} term={term} /></button>
        : <h3 className="font-serif text-lg leading-snug wrap-anywhere"><NotebookText text={item.title} term={term} /></h3>)}
      {passage && <div className="flex gap-3">
        {passage.assetId && <PassagePhoto notebook={notebook} assetId={passage.assetId} className="h-20 w-16 shrink-0 rounded-md object-cover" />}
        <blockquote className="preserve-lines min-w-0 border-l-2 border-primary/40 pl-3 font-serif text-[1.05rem] leading-relaxed">
          <NotebookText text={passage.correctedText} term={term} />
        </blockquote>
      </div>}
      {item.content && <p className="preserve-lines text-sm"><NotebookText text={item.content} term={term} /></p>}
      {item.type === 'conversation' && item.passageIds.length > 0 && <p className="text-sm text-muted-foreground">
        {item.passageIds.length === 1 ? '1 passage' : item.passageIds.length + ' passages'}
      </p>}
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {ref && <><span>{ref}</span><span aria-hidden="true">·</span></>}
        <time dateTime={item.createdAt}>{date}</time>
        {open && <Button variant="outline" size="sm" className="ml-auto" onClick={open}>Continue</Button>}
      </div>
      <div className="absolute top-2 right-2">
        <Menu label={entryLabels[item.type].label + ' actions'} trigger={<MoreHorizontal />}>
          {ask && <DropdownMenuItem onSelect={ask}><MessagesSquare /> Ask about this</DropdownMenuItem>}
          {item.type !== 'conversation' && <DropdownMenuItem onSelect={edit}><Pencil /> Edit</DropdownMenuItem>}
          <DropdownMenuItem onSelect={rename}><TextCursorInput /> Rename</DropdownMenuItem>
          {item.type !== 'conversation' && <DropdownMenuItem onSelect={() => void copy()}><Copy /> Copy</DropdownMenuItem>}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={remove}><Trash2 /> Delete {label}</DropdownMenuItem>
        </Menu>
      </div>
    </CardContent>
  </Card></li>
}

function RenameEntry({ notebook, item, close, saved }: {
  notebook: NotebookRepository; item: NotebookEntry; close: () => void; saved: (entry: NotebookEntry) => void
}) {
  const formId = useId()
  const [title, setTitle] = useState(item.title)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true); setError('')
    try { saved(await notebook.updateEntry(item.id, { title })); close() }
    catch (cause) { setError(errorText(cause, 'Could not rename the entry.')); setBusy(false) }
  }
  return <Modal title="Rename" close={() => { if (!busy) close() }} footer={<>
    <Button variant="outline" disabled={busy} onClick={close}>Cancel</Button>
    <Button type="submit" form={formId} disabled={busy || !title.trim()}>Save</Button>
  </>}>
    <form id={formId} className="grid gap-4" onSubmit={event => void submit(event)}>
      <FormField label="Title">{id => <Input id={id} autoFocus value={title} maxLength={notebookLimits.title} onChange={event => setTitle(event.target.value)} />}</FormField>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </form>
  </Modal>
}

function BookPicker({ entries, value, disabled, change }: { entries: Entry[]; value: string; disabled: boolean; change: (id: string) => void }) {
  const [open, setOpen] = useState(false)
  const entry = entries.find(item => item.id === value)
  return <FormField label="Book">{id => <Popover modal open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      <Button id={id} variant="outline" disabled={disabled} className="h-auto min-h-20 w-full justify-start gap-3 rounded-xl px-3 py-2 text-left">
        <span className="w-10 shrink-0" aria-hidden="true">
          {entry ? <Cover key={entry.id} book={entry.book} className="[&_.cover-art_small]:hidden [&_.cover-art_span]:hidden" />
            : <span className="flex aspect-[2/3] items-center justify-center rounded-sm bg-muted text-muted-foreground"><BookOpen /></span>}
        </span>
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="truncate font-medium">{entry?.book.title ?? 'Choose a book'}</span>
          {entry && entry.book.authors.length > 0 && <span className="truncate text-xs font-normal text-muted-foreground">{entry.book.authors.join(', ')}</span>}
        </span>
        <ChevronDown className="ml-auto size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </Button>
    </PopoverTrigger>
    <PopoverContent align="start" aria-label="Choose a book" className="w-(--radix-popover-trigger-width) p-0">
      <Command label="Book search">
        <CommandInput placeholder="Search by title or author…" />
        <CommandResults className="max-h-[min(18rem,calc(var(--radix-popover-content-available-height)-3rem))]">
          <CommandEmpty>No matching books</CommandEmpty>
          {entries.map(item => <CommandRow key={item.id} value={item.id} keywords={[item.book.title, ...item.book.authors]}
            data-checked={item.id === value} onSelect={() => { change(item.id); setOpen(false) }}>
            <BookOpen aria-hidden="true" />
            <span className="grid min-w-0">
              <span className="truncate font-medium">{item.book.title}</span>
              {item.book.authors.length > 0 && <small className="truncate text-xs text-muted-foreground">{item.book.authors.join(', ')}</small>}
            </span>
          </CommandRow>)}
        </CommandResults>
      </Command>
    </PopoverContent>
  </Popover>}</FormField>
}

// Creates or edits a highlight or note. With `chooseBook`, the reader picks which book it belongs to.
export function EntryEditor({ notebook, entries, chooseBook = false, initialBookId, initialType = 'highlight', editing, passage, close, saved }: {
  notebook: NotebookRepository; entries: Entry[]; chooseBook?: boolean; initialBookId?: string; initialType?: 'highlight' | 'note'
  editing?: NotebookEntry; passage?: Passage; close: () => void; saved: (entry: NotebookEntry, passage?: Passage) => void
}) {
  const formId = useId()
  const [bookId, setBookId] = useState(() => editing?.bookId ?? initialBookId
    ?? (chooseBook ? entries.find(entry => entry.status === 'reading')?.id : entries[0]?.id) ?? '')
  const [type, setType] = useState<'highlight' | 'note'>(editing?.type === 'note' ? 'note' : editing ? 'highlight' : initialType)
  const isHighlight = type === 'highlight'
  const [passageText, setPassageText] = useState(passage?.correctedText ?? '')
  const [noteText, setNoteText] = useState(editing?.type === 'note' ? editing.content : '')
  const [annotation, setAnnotation] = useState(editing?.type === 'highlight' ? editing.content : '')
  const [title, setTitle] = useState(editing && !isDerivedTitle(editing, passage) ? editing.title : '')
  const located = isHighlight ? passage : editing
  const [page, setPage] = useState(located?.pageNumber ? String(located.pageNumber) : '')
  const [chapter, setChapter] = useState(located?.chapter ?? '')
  const [busy, setBusy] = useState(false)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState('')
  const [removingPhoto, setRemovingPhoto] = useState(false)
  const photo = useRef<HTMLInputElement>(null)
  const text = isHighlight ? passageText : noteText
  const book = entries.find(item => item.id === bookId)

  async function usePhoto(file: File | undefined) {
    if (!file) return
    setReading(true); setError('')
    try {
      const bitmap = await decode(file)
      let found: string
      try { found = (await recognize((await renderForOcr(bitmap, 0, fullCrop)).blob)).text }
      finally { bitmap.close() }
      if (!found) setError("Couldn't find any text in that photo. Try a sharper, well-lit photo of the page.")
      else setPassageText(current => current.trim() ? current.trimEnd() + '\n\n' + found : found)
    } catch (cause) { setError(errorText(cause, 'Could not read the photo.')) }
    finally { setReading(false); if (photo.current) photo.current.value = '' }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || reading || !bookId) return
    setError('')
    const pageNumber = page.trim() ? Number(page) : undefined
    const place = { pageNumber, chapter: chapter.trim() || undefined }
    setBusy(true)
    try {
      if (editing) {
        if (isHighlight && passage) {
          const nextPassage = await notebook.updatePassage(passage.id, { correctedText: passageText, ...place, ...(removingPhoto && { assetId: undefined }) })
          const next = await notebook.updateEntry(editing.id, { content: annotation, title: title.trim() || deriveTitle(passageText) })
          saved(next, nextPassage)
        } else {
          saved(await notebook.updateEntry(editing.id, { content: noteText, ...place, title: title.trim() || deriveTitle(noteText) }))
        }
      } else if (isHighlight) {
        const created = await notebook.createPassage({ bookId, correctedText: passageText, captureMethod: 'manual', ...place })
        saved(await notebook.createEntry({ bookId, type: 'highlight', content: annotation, passageIds: [created.id], title: title.trim() || undefined }), created)
      } else {
        saved(await notebook.createEntry({ bookId, type: 'note', content: noteText, title: title.trim() || undefined, ...place }))
      }
      close()
    } catch (cause) {
      setError(errorText(cause, `Could not save the ${type}.`))
      setBusy(false)
    }
  }

  const locked = busy || reading
  return <Modal title={editing ? 'Edit ' + type : 'Add to Notebook'} description={chooseBook ? 'Choose a book from your library.' : book?.book.title}
    close={() => { if (!locked) close() }}
    footer={<div className="flex w-full items-center gap-2">
      {isHighlight && !editing && <Button variant="ghost" size="icon" aria-label="Read text from a photo" title="Read text from a photo"
        disabled={locked} onClick={() => photo.current?.click()}>{reading ? <Spinner /> : <Paperclip />}</Button>}
      <span role="status" className="sr-only">{reading ? 'Reading text from photo…' : ''}</span>
      <Button variant="outline" className="ml-auto" disabled={locked} onClick={close}>Cancel</Button>
      <Button type="submit" form={formId} disabled={locked || !bookId || !text.trim()} aria-busy={busy}>Save</Button>
    </div>}>
    <form id={formId} className="grid gap-5" onSubmit={event => void submit(event)}>
      {!editing && <ToggleGroup type="single" aria-label="Entry type" variant="outline" spacing={0} value={type} disabled={locked}
        onValueChange={value => { if (value === 'highlight' || value === 'note') { setType(value); setError('') } }}>
        <ToggleGroupItem value="highlight"><Highlighter /> Highlight</ToggleGroupItem>
        <ToggleGroupItem value="note"><NotebookPen /> Note</ToggleGroupItem>
      </ToggleGroup>}
      {chooseBook && !editing && <BookPicker entries={entries} value={bookId} disabled={locked} change={setBookId} />}
      {isHighlight && passage?.assetId && <div className="flex items-end gap-3">
        {removingPhoto ? <p className="text-sm text-muted-foreground">The photo will be deleted when you save. The passage text is kept.</p>
          : <PassagePhoto notebook={notebook} assetId={passage.assetId} className="max-h-48 max-w-full rounded-md object-contain" />}
        <Button variant="outline" size="sm" className="shrink-0" disabled={locked} onClick={() => setRemovingPhoto(value => !value)}>
          {removingPhoto ? 'Keep photo' : <><Trash2 /> Remove photo</>}
        </Button>
      </div>}
      {isHighlight ? <>
        <FormField label="Passage">{id => <Textarea id={id} rows={7} className="max-h-80 min-h-36 font-serif" value={passageText} disabled={reading}
          maxLength={notebookLimits.text} placeholder="Type or paste the author's words" onChange={event => setPassageText(event.target.value)} />}</FormField>
        <input ref={photo} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} aria-hidden="true"
          onChange={event => void usePhoto(event.target.files?.[0])} />
        <FormField label="Your note">{id => <Textarea id={id} rows={3} value={annotation} maxLength={notebookLimits.text}
          placeholder="Optional" onChange={event => setAnnotation(event.target.value)} />}</FormField>
      </> : <FormField label="Note">{id => <Textarea id={id} rows={6} value={noteText} maxLength={notebookLimits.text}
        placeholder="A reflection, question or idea" onChange={event => setNoteText(event.target.value)} />}</FormField>}
      <div className="grid grid-cols-[6rem_1fr] gap-3">
        <FormField label="Page">{id => <Input id={id} type="number" inputMode="numeric" min={1} max={notebookLimits.page} placeholder="—"
          className="tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          value={page} onChange={event => setPage(event.target.value)} />}</FormField>
        <FormField label="Chapter">{id => <Input id={id} value={chapter} maxLength={notebookLimits.chapter} placeholder="Optional"
          onChange={event => setChapter(event.target.value)} />}</FormField>
      </div>
      <FormField label="Title">{id => <Input id={id} value={title} maxLength={notebookLimits.title}
        placeholder="Optional — taken from the first words" onChange={event => setTitle(event.target.value)} />}</FormField>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </form>
  </Modal>
}
