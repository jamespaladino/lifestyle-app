// Shared book annotation list and capture dialog.
import { BookOpen, ChevronDown, Highlighter, MoreHorizontal, NotebookPen, Paperclip, Trash2, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { Entry } from '@/library'
import { highlightLimits, validateHighlight, type AnnotationKind, type Highlight, type HighlightStore, type NotebookMatch } from '@/highlights'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandInput } from '@/components/ui/command'
import { CommandResults, CommandRow } from '@/components/command'
import { DialogClose } from '@/components/ui/dialog'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Card, CardContent } from '@/components/ui/card'
import { Textarea } from '@/components/ui/textarea'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Spinner } from '@/components/ui/spinner'
import { BlankState, ConfirmDelete, Cover, FormField, Menu, Modal } from './common'

const errorText = (cause: unknown, fallback: string) => cause instanceof Error ? cause.message : fallback

export function NotebookPanel({ entry, library, store, match, children }: {
  store: HighlightStore; match?: NotebookMatch; children?: ReactNode
} & ({ entry: Entry; library?: never } | { library: Entry[]; entry?: never })) {
  const entryId = entry?.id
  const books = new Map(library?.map(item => [item.id, item.book.title]))
  const legacyNotes = library?.filter(item => item.notes.trim()) ?? []
  const panel = useRef<HTMLDivElement>(null)
  const [items, setItems] = useState<Highlight[] | null>(null)
  const [loadError, setLoadError] = useState('')
  const [deleting, setDeleting] = useState<Highlight | null>(null)
  const kind = deleting?.kind ?? 'highlight'
  const [busy, setBusy] = useState(false)
  const [deleteError, setDeleteError] = useState('')

  async function load() {
    setLoadError('')
    try { setItems(await (entryId ? store.list(entryId, 'all') : store.listAll())) }
    catch (cause) { setLoadError(errorText(cause, 'Could not load the notebook.')) }
  }
  useEffect(() => { setItems(null); void load() }, [entryId, store])

  useEffect(() => {
    if (!match) return
    const frame = requestAnimationFrame(() => {
      panel.current?.querySelector('[data-notebook-match]')?.scrollIntoView({ block: 'center' })
    })
    return () => cancelAnimationFrame(frame)
  }, [match, items])

  async function remove() {
    if (!deleting) return
    setBusy(true); setDeleteError('')
    try {
      await store.remove(deleting.id)
      setItems(current => current?.filter(item => item.id !== deleting.id) ?? null)
      setDeleting(null)
    } catch (cause) { setDeleteError(errorText(cause, `Could not delete the ${kind}.`)) }
    finally { setBusy(false) }
  }

  const visibleItems = items?.filter(item => !library || books.has(item.entry_id))
  return <div ref={panel} className="flex flex-1 flex-col gap-4">
    {children}
    {loadError ? <BlankState role="alert" title="Couldn't load notebook" description={loadError}>
      <Button variant="outline" onClick={() => void load()}>Retry</Button>
    </BlankState> : !items ? <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
      <Spinner /> Loading notebook…
    </p> : visibleItems?.length || legacyNotes.length ? <ul className="grid gap-3" aria-label={entry ? 'Notebook for ' + entry.book.title : 'Library notebook entries'}>
      {visibleItems?.map(item => <AnnotationCard key={item.id} item={item} bookTitle={books.get(item.entry_id)}
        term={match?.id === item.id ? match.term : undefined} remove={() => { setDeleteError(''); setDeleting(item) }} />)}
      {legacyNotes.map(item => <li key={'legacy:' + item.id}><Card>
        <CardContent className="grid gap-2">
          <AnnotationBookLink id={item.id} title={item.book.title} />
          <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><NotebookPen className="size-3.5" /> Note</span>
          <p className="preserve-lines text-sm wrap-anywhere">{item.notes}</p>
        </CardContent>
      </Card></li>)}
    </ul> : !children && <BlankState icon={<BookOpen />} title="No notes or highlights yet" />}
    {deleting && <ConfirmDelete title={`Delete ${kind}?`} description={`This ${kind} will be removed from the book.`}
      action={`Delete ${kind}`} busy={busy} error={deleteError} close={() => setDeleting(null)} confirm={() => void remove()} />}
  </div>
}

export function NotebookText({ text, term }: { text: string; term?: string }) {
  if (!term) return text
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return text.split(new RegExp('(' + escaped + ')', 'iu')).map((part, index) =>
    index % 2 ? <mark key={index} data-notebook-match="" className="rounded-sm bg-primary/25 text-foreground">{part}</mark> : part)
}

function AnnotationBookLink({ id, title }: { id: string; title: string }) {
  return <a className="mb-1 inline-block font-medium wrap-anywhere hover:underline" href={'#book/' + id}>{title}</a>
}

function AnnotationCard({ item, bookTitle, term, remove }: {
  item: Highlight; bookTitle?: string; term?: string; remove: () => void
}) {
  const kind = item.kind ?? 'highlight'
  const date = new Date(item.created_at).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
  return <li><Card className="relative py-4">
    <CardContent className="pr-12">
      {bookTitle && <AnnotationBookLink id={item.entry_id} title={bookTitle} />}
      <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        {kind === 'highlight' ? <><Highlighter className="size-3.5" /> Highlight</> : <><NotebookPen className="size-3.5" /> Note</>}
      </div>
      {kind === 'highlight'
        ? <blockquote className="preserve-lines border-l-2 border-primary/40 pl-3 font-serif text-[1.05rem] leading-relaxed wrap-anywhere"><NotebookText text={item.text} term={term} /></blockquote>
        : <p className="preserve-lines text-sm wrap-anywhere"><NotebookText text={item.text} term={term} /></p>}
      {item.note && <p className="preserve-lines mt-3 text-sm wrap-anywhere"><NotebookText text={item.note} term={term} /></p>}
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {item.page && <span>Page {item.page}</span>}
        {item.page && <span aria-hidden="true">·</span>}
        <span>{date}</span>
      </div>
      <div className="absolute top-2 right-2">
        <Menu label={kind === 'highlight' ? 'Highlight actions' : 'Note actions'} trigger={<MoreHorizontal />}>
          <DropdownMenuItem variant="destructive" onSelect={remove}><Trash2 /> Delete {kind}</DropdownMenuItem>
        </Menu>
      </div>
    </CardContent>
  </Card></li>
}

// Text recognition runs in the browser; Tesseract downloads its English model on first use.
async function readTextFromPhoto(file: File) {
  const { createWorker } = await import('tesseract.js')
  const worker = await createWorker('eng')
  try {
    const { data } = await worker.recognize(file)
    return data.text
      .replace(/-\n(?=\p{Ll})/gu, '')        // re-join words hyphenated across lines
      .replace(/([^\n])\n(?!\n)/g, '$1 ')     // single line breaks are just wrapping
      .replace(/[ \t]+/g, ' ')
      .trim()
  } finally { await worker.terminate() }
}

export function AddAnnotation({ entries, chooseBook = false, initialEntryId, store, close, added }: {
  entries: Entry[]; chooseBook?: boolean; initialEntryId?: string
  store: HighlightStore; close: () => void; added: (item: Highlight) => void
}) {
  const [entryId, setEntryId] = useState(() => chooseBook
    ? initialEntryId ?? entries.find(entry => entry.status === 'reading')?.id ?? ''
    : entries[0]?.id ?? '')
  const entry = entries.find(item => item.id === entryId)
  const [bookPickerOpen, setBookPickerOpen] = useState(false)
  const formId = useId()
  const [kind, setKind] = useState<AnnotationKind>('highlight')
  const isHighlight = kind === 'highlight'
  const [note, setNote] = useState('')
  const [highlightText, setHighlightText] = useState('')
  const [noteText, setNoteText] = useState('')
  const text = isHighlight ? highlightText : noteText
  const [page, setPage] = useState('')
  const [busy, setBusy] = useState(false)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState('')
  const photo = useRef<HTMLInputElement>(null)
  const pageNumber = page ? Number(page) : null

  async function usePhoto(file: File | undefined) {
    if (!file) return
    setReading(true); setError('')
    try {
      const found = await readTextFromPhoto(file)
      if (!found) setError("Couldn't find any text in that photo. Try a sharper, well-lit photo of the page.")
      else setHighlightText(current => current.trim() ? current.trimEnd() + '\n\n' + found : found)
    } catch (cause) { setError(errorText(cause, 'Could not read the photo.')) }
    finally { setReading(false); if (photo.current) photo.current.value = '' }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError('')
    if (!entry || busy || reading) return
    let highlight
    try { highlight = validateHighlight({ text, page: pageNumber, kind, note: isHighlight ? note : undefined }) }
    catch (cause) { setError(errorText(cause, `Check the ${kind} and try again.`)); return }
    setBusy(true)
    try { added(await store.add(entry.id, highlight)); close() }
    catch (cause) { setError(errorText(cause, `Could not save the ${kind}.`)); setBusy(false) }
  }

  return <Modal title="Add to notebook" description={chooseBook ? 'Choose a book from your library.' : entry?.book.title ?? ''}
    showCloseButton={false}
    className="[&>[data-slot=dialog-header]]:sr-only [&>[data-slot=dialog-header]+div]:pt-6" close={() => { if (!busy && !reading) close() }}
    footer={<div className="flex w-full items-center gap-2">
      {isHighlight && <Button variant="ghost" size="icon" aria-label="Use a photo" title="Use a photo"
        disabled={reading || busy} onClick={() => photo.current?.click()}>
        {reading ? <Spinner /> : <Paperclip />}
      </Button>}
      <span role="status" className="sr-only">{reading ? 'Reading text from photo…' : ''}</span>
      <Button variant="outline" className="ml-auto" disabled={busy || reading} onClick={close}>Cancel</Button>
      <Button type="submit" form={formId} disabled={busy || reading || !entry || !text.trim()} aria-busy={busy}>Save</Button>
    </div>}>
    <form id={formId} className="grid gap-5" onSubmit={event => void submit(event)}>
      <div className="flex items-center justify-between gap-2">
        <ToggleGroup type="single" aria-label="Entry type" variant="outline" spacing={0}
          value={kind} disabled={busy || reading} onValueChange={value => {
            if (value === 'highlight' || value === 'note') {
              setKind(value)
              setError('')
            }
          }}>
          <ToggleGroupItem value="highlight"><Highlighter /> Highlight</ToggleGroupItem>
          <ToggleGroupItem value="note"><NotebookPen /> Note</ToggleGroupItem>
        </ToggleGroup>
        <DialogClose asChild>
          <Button variant="ghost" size="icon-sm" aria-label="Close" disabled={busy || reading}><X /></Button>
        </DialogClose>
      </div>
      {chooseBook && <FormField label="Book">{id => <Popover modal open={bookPickerOpen} onOpenChange={setBookPickerOpen}>
        <PopoverTrigger asChild>
          <Button id={id} variant="outline" disabled={busy}
            className="h-auto min-h-20 w-full justify-start gap-3 rounded-xl px-3 py-2 text-left">
            <span className="w-10 shrink-0" aria-hidden="true">
              {entry ? <Cover key={entry.id} book={entry.book} className="[&_.cover-art_small]:hidden [&_.cover-art_span]:hidden" />
                : <span className="flex aspect-[2/3] items-center justify-center rounded-sm bg-muted text-muted-foreground"><BookOpen /></span>}
            </span>
            <span className="grid min-w-0 flex-1 gap-0.5">
              <span className="truncate font-medium">{entry?.book.title ?? 'Choose a book'}</span>
              {entry && entry.book.authors.length > 0 && <span className="truncate text-xs font-normal text-muted-foreground">
                {entry.book.authors.join(', ')}
              </span>}
            </span>
            <ChevronDown className="ml-auto size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" aria-label="Choose a book"
          className="w-(--radix-popover-trigger-width) p-0">
          <Command label="Book search">
            <CommandInput placeholder="Search by title or author…" />
            <CommandResults className="max-h-[min(18rem,calc(var(--radix-popover-content-available-height)-3rem))]">
              <CommandEmpty>No matching books</CommandEmpty>
              {entries.map(item => <CommandRow key={item.id} value={item.id}
                keywords={[item.book.title, ...item.book.authors]} data-checked={item.id === entryId}
                onSelect={() => {
                  setEntryId(item.id)
                  setBookPickerOpen(false)
                }}>
                <BookOpen aria-hidden="true" />
                <span className="grid min-w-0">
                  <span className="truncate font-medium">{item.book.title}</span>
                  {item.book.authors.length > 0 && <small className="truncate text-xs text-muted-foreground">
                    {item.book.authors.join(', ')}
                  </small>}
                </span>
              </CommandRow>)}
            </CommandResults>
          </Command>
        </PopoverContent>
      </Popover>}</FormField>}
      {isHighlight ? <><FormField label="Highlight">{id => <Textarea id={id} rows={8} className="max-h-80 min-h-40"
        value={highlightText} disabled={reading} maxLength={highlightLimits.text}
        placeholder="Paste your highlight or take a photo" onChange={event => setHighlightText(event.target.value)} />}</FormField>
      <input ref={photo} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} aria-hidden="true"
        onChange={event => void usePhoto(event.target.files?.[0])} />
      <FormField label="Note">{id => <Textarea id={id} rows={3} value={note} maxLength={highlightLimits.text}
        onChange={event => setNote(event.target.value)} />}</FormField></> :
        <FormField label="Note">{id => <Textarea id={id} rows={5} value={text} maxLength={highlightLimits.text}
          onChange={event => setNoteText(event.target.value)} />}</FormField>}

      <FormField label="Page" className="w-24 max-w-full justify-self-start">{id => <Input id={id} type="number" inputMode="numeric" min={1} max={highlightLimits.page}
        placeholder="—" className="tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        value={page} onChange={event => setPage(event.target.value)} />}</FormField>

      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </form>
  </Modal>
}
