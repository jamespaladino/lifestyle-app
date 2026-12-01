import { BookOpen, CircleAlert, RotateCw, Search, SearchX } from 'lucide-react'
import { Fragment, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { blankReading, changeStatus, duplicate, statuses, type Entry, type Metadata, type Reading, type Status } from '../library'
import { splitAuthors } from '../markdown'
import { bookDetails, searchBooks, type Result } from '../open-library'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '@/components/ui/item'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { FieldLegend, FieldSet } from '@/components/ui/field'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { statusIcons } from './book-row-controls'
import { Cover, FormField, Modal } from './common'

export const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Try again.'

// The same status buttons as the book detail page: icon and label, the selected status filled.
export function StatusButtons({ value, onChange }: { value: Status; onChange: (status: Status) => void }) {
  return <div className="detail-status-buttons" role="group" aria-label="Reading status">
    {(Object.entries(statuses) as [Status, string][]).map(([status, label]) => {
      const Icon = statusIcons[status]
      const current = value === status
      return <Button key={status} variant={current ? 'default' : 'outline'} aria-pressed={current} onClick={() => onChange(status)}>
        <Icon aria-hidden="true" />{label}
      </Button>
    })}
  </div>
}

export function Completion({ reading, change }: { reading: Reading; change: (patch: Partial<Reading>) => void }) {
  if (reading.status !== 'finished') return null
  return <div className="form-grid">
    <FormField label="Completion year">{id => <Input id={id} type="number" placeholder="Unknown" min="1" max="9999" value={reading.finished_year ?? ''} onChange={e => change({ finished_year: e.target.valueAsNumber || null, finished_at: null })} />}</FormField>
    <FormField label="Completion date">{id => <Input id={id} type="date" min="0001-01-01" max="9999-12-31" value={reading.finished_at ?? ''} onChange={e => change({ finished_at: e.target.value || null, finished_year: e.target.value ? Number(e.target.value.slice(0, 4)) : reading.finished_year })} />}</FormField>
  </div>
}

export function MetadataFields({ book, change, compact }: { book: Metadata; change: (book: Metadata) => void; compact?: boolean }) {
  const patch = (value: Partial<Metadata>) => change({ ...book, ...value })
  return <div className="form-fields">
    <FormField label="Title">{id => <Input id={id} value={book.title} onChange={e => patch({ title: e.target.value })} required />}</FormField>
    {!compact && <FormField label="Subtitle">{id => <Input id={id} value={book.subtitle ?? ''} onChange={e => patch({ subtitle: e.target.value || null })} />}</FormField>}
    <ListField label="Authors" values={book.authors} change={authors => patch({ authors })} placeholder="Separate authors with semicolons" />
    {!compact && <>
      <div className="form-grid">
        <FormField label="Original publication year">{id => <Input id={id} type="number" value={book.publication_year ?? ''} onChange={e => patch({ publication_year: Number.isNaN(e.target.valueAsNumber) ? null : e.target.valueAsNumber })} />}</FormField>
        <FormField label="Page count">{id => <Input id={id} type="number" min="1" value={book.page_count ?? ''} onChange={e => patch({ page_count: e.target.valueAsNumber || null })} />}</FormField>
      </div>
      <div className="form-grid">
        <FormField label="ISBN">{id => <Input id={id} value={book.isbn ?? ''} onChange={e => patch({ isbn: e.target.value || null })} />}</FormField>
        <FormField label="Cover URL">{id => <Input id={id} type="url" value={book.cover_url ?? ''} onChange={e => patch({ cover_url: e.target.value || null })} />}</FormField>
      </div>
      <ListField label="Genres" values={book.genres} change={genres => patch({ genres })} />
      <ListField label="Subjects" values={book.subjects} change={subjects => patch({ subjects })} />
      <FormField label="Description">{id => <Textarea id={id} rows={4} value={book.description ?? ''} onChange={e => patch({ description: e.target.value || null })} />}</FormField>
    </>}
  </div>
}

function ListField({ label, values, change, placeholder }: { label: string; values: string[]; change: (values: string[]) => void; placeholder?: string }) {
  const [value, setValue] = useState(values.join('; '))
  return <FormField label={label}>{id => <Input id={id} value={value} placeholder={placeholder} onChange={e => {
    setValue(e.target.value)
    change(label === 'Authors' ? splitAuthors(e.target.value) : e.target.value.split(/[;,]/).map(s => s.trim()).filter(Boolean))
  }} />}</FormField>
}

export function SearchResults({ query, select, entries = [], fill = false }: { query: string; select: (result: Result) => void; entries?: Entry[]; fill?: boolean }) {
  const [results, setResults] = useState<Result[]>([])
  const [state, setState] = useState('idle')
  const [attempt, retry] = useState(0)
  useEffect(() => {
    if (query.trim().length < 2) { setState('idle'); return }
    const controller = new AbortController()
    setState('loading')
    const timer = window.setTimeout(() => {
      searchBooks(query, controller.signal).then(books => {
        if (controller.signal.aborted) return
        setResults(books)
        setState('ready')
      }).catch(error => {
        if (controller.signal.aborted) return
        // A network failure surfaces as the browser's bare TypeError ("Failed to fetch"); explain it instead.
        setState(error instanceof TypeError ? "Open Library couldn't be reached. Check your connection, then try again." : errorMessage(error))
      })
    }, 350)
    return () => { clearTimeout(timer); controller.abort() }
  }, [query, attempt])
  // Every state shares one fixed-height area so the dialog doesn't change size while searching.
  // `fill` takes the remaining height of a fixed-height dialog; otherwise a fixed 320px.
  const area = 'search-area my-3 ' + (fill ? 'min-h-0 flex-1' : 'h-80')
  const blank = (media: ReactNode, title: string, description: string, extra?: { role?: 'status' | 'alert'; action?: ReactNode }) =>
    <Empty role={extra?.role} className={area + ' gap-3 border border-dashed p-6'}>
      <EmptyHeader><EmptyMedia variant="icon">{media}</EmptyMedia><EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription></EmptyHeader>
      {extra?.action && <EmptyContent>{extra.action}</EmptyContent>}
    </Empty>
  if (state === 'idle') return blank(<Search />, 'Find a book', 'Search Open Library by title, author, or ISBN.')
  if (state === 'loading') return blank(<Spinner />, 'Searching Open Library…', 'Looking for editions that match "' + query.trim() + '".', { role: 'status' })
  if (state !== 'ready') return blank(<CircleAlert className="text-destructive" />, "Couldn't search Open Library", state,
    { role: 'alert', action: <Button variant="outline" onClick={() => retry(attempt + 1)}><RotateCw /> Try again</Button> })
  if (!results.length) return blank(<SearchX />, 'No books found', 'Try another title, author, or ISBN.')
  return <ItemGroup className={area + ' content-start gap-0 overflow-y-auto has-data-[size=sm]:gap-0'} aria-label="Open Library results">
    {results.map((result, i) => {
      const exists = entries.some(entry => duplicate(entry.book, result.book))
      return <Fragment key={result.book.external_id ?? i}>
        {/* Same highlight as library rows: the accent background on hover or keyboard focus, 7px corners. */}
        <div role="listitem"><Item asChild size="sm" className="rounded-[7px] hover:bg-accent focus-visible:bg-accent disabled:opacity-60 disabled:hover:bg-transparent">
          <button type="button" className="search-result w-full text-left"
            onClick={() => select(result)} disabled={exists}>
            <ItemMedia className="w-9 shrink-0 self-center"><Cover book={result.book} index={i} /></ItemMedia>
            <ItemContent className="min-w-0">
              <ItemTitle className="wrap-anywhere">{result.book.title}</ItemTitle>
              <ItemDescription>{[result.book.authors.join(', '), result.book.publication_year].filter(Boolean).join(' · ')}</ItemDescription>
            </ItemContent>
            {exists && <ItemActions><Badge variant="secondary">In library</Badge></ItemActions>}
          </button>
        </Item></div>
      </Fragment>
    })}
  </ItemGroup>
}

export function AddBook({ close, add, entries }: { close: () => void; add: (book: Metadata, reading: Reading) => Promise<unknown>; entries: Entry[] }) {
  const [query, setQuery] = useState('')
  const [book, setBook] = useState<Metadata | null>(null)
  const [reading, setReading] = useState(blankReading)
  const [busy, setBusy] = useState(false)
  const [metadataLoading, setMetadataLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])

  function choose(result: Result) {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setBook(result.book)
    setNotice('')
    setMetadataLoading(true)
    bookDetails(result, controller.signal).then(value => {
      if (!controller.signal.aborted) setBook(value)
    }).catch(() => {
      if (!controller.signal.aborted) setNotice('Additional metadata was unavailable. You can still add this book.')
    }).finally(() => {
      if (!controller.signal.aborted) setMetadataLoading(false)
    })
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!book?.title.trim()) return setError('Enter a book title.')
    setBusy(true)
    setError('')
    try { await add({ ...book, title: book.title.trim() }, reading); close() }
    catch (error) { setError(errorMessage(error)); setBusy(false) }
  }

  const formId = useId()
  const footer = book && <>
    <Button variant="outline" disabled={busy} onClick={() => {
      request.current?.abort(); setMetadataLoading(false); setBook(null); setError(''); setNotice('')
    }}>Back</Button>
    <Button type="submit" form={formId} disabled={busy || metadataLoading}><BookOpen />{busy ? 'Adding…' : 'Add to library'}</Button>
  </>

  return <Modal title="Add a book" description={book ? 'Choose where this book belongs in your library.' : 'Find an edition in Open Library.'}
    // A fixed height keeps the dialog, and its footer buttons, in place across steps and status changes.
    className="h-[min(600px,90dvh)]" close={() => { if (!busy) close() }} footer={footer || null}>
    {!book ? <>
      <InputGroup><InputGroupAddon><Search /></InputGroupAddon>
        <InputGroupInput aria-label="Search Open Library" placeholder="Title, author, or ISBN" value={query} onChange={e => setQuery(e.target.value)} /></InputGroup>
      <SearchResults query={query} select={choose} entries={entries} fill />
    </> : <form id={formId} onSubmit={save} className="grid gap-4">
      {/* Fixed-size card with reserved slots, so nothing below moves while details load. */}
      <div className="flex h-[10.5rem] gap-5">
        <div className="w-28 shrink-0"><Cover book={book} className="shadow-md" /></div>
        <div className="grid min-w-0 flex-1 content-start gap-1.5">
          <h3 className="line-clamp-2 font-serif text-2xl leading-tight wrap-anywhere">{book.title}</h3>
          <p className="truncate text-muted-foreground">{book.authors.join(', ') || 'Unknown author'}</p>
          <div className="h-5 text-sm text-muted-foreground tabular-nums">
            {metadataLoading ? <Skeleton className="h-4 w-28" />
              : [book.publication_year, book.page_count && book.page_count + ' pages'].filter(Boolean).join(' · ')}
          </div>
          <div className="mt-1 h-[4.5rem] overflow-hidden text-sm leading-[1.125rem]">
            {metadataLoading ? <div className="grid gap-1.5"><Skeleton className="h-3.5 w-full" /><Skeleton className="h-3.5 w-11/12" /><Skeleton className="h-3.5 w-3/4" /></div>
              : notice ? <p className="text-muted-foreground">{notice}</p>
                : book.description ? <p className="line-clamp-4">{book.description}</p> : null}
          </div>
        </div>
      </div>
      <p role="status" className="sr-only">{metadataLoading ? 'Retrieving book details…' : ''}</p>
      <FieldSet className="gap-2">
        <FieldLegend variant="label">Reading status</FieldLegend>
        <StatusButtons value={reading.status} onChange={status => setReading(changeStatus(reading, status))} />
      </FieldSet>
      <Completion reading={reading} change={patch => setReading({ ...reading, ...patch })} />
      {error && <p role="alert" className="error">{error}</p>}
    </form>}
  </Modal>
}
