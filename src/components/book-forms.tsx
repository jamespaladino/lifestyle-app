import { BookOpen, Calendar as CalendarIcon, ChevronDown, CircleAlert, RotateCw, Search, SearchX } from 'lucide-react'
import { format, parse } from 'date-fns'
import { Fragment, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { blankReading, changeStatus, duplicate, statuses, type Entry, type Metadata, type Reading, type Status } from '../library'
import { splitAuthors } from '../markdown'
import { bookDetails, searchBooks, type Result } from '../open-library'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem } from '@/components/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Input } from '@/components/ui/input'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '@/components/ui/item'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { statusIcons } from './status-icons'
import { BlankState, BookInfo, ChoicePicker, Cover, FormField, FormSheet, Menu, Modal, SearchField, usePhonePage } from './common'

export const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Try again.'

// When a Read book was finished, as precisely as the reader knows it. The menu on the right picks the precision, and
// the field on the left follows it: a year input, or shadcn's date picker (a Popover holding a Calendar) for the day.
// A day sets its year too; going back to Year keeps the year and drops the day.
const completionPrecisions = { year: 'Year', day: 'Date' } as const
type CompletionPrecision = keyof typeof completionPrecisions

export function Completion({ reading, change }: { reading: Reading; change: (patch: Partial<Reading>) => void }) {
  const [precision, setPrecision] = useState<CompletionPrecision>(reading.finished_at ? 'day' : 'year')
  const [open, setOpen] = useState(false)
  if (reading.status !== 'finished') return null
  const day = reading.finished_at ? parse(reading.finished_at, 'yyyy-MM-dd', new Date()) : undefined
  return <div className="flex gap-2">
    {precision === 'year'
      ? <Input aria-label="Completion year" type="number" placeholder="Year" min="1" max="9999" value={reading.finished_year ?? ''}
        onChange={e => change({ finished_year: e.target.valueAsNumber || null, finished_at: null })} />
      : <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="outline" className="min-w-0 flex-1 justify-start font-normal" aria-label={'Completion date: ' + (day ? format(day, 'MMM d, yyyy') : 'not chosen')}>
            <CalendarIcon />{day ? format(day, 'MMM d, yyyy') : <span className="text-muted-foreground">Pick a date</span>}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-auto p-0">
          <Calendar mode="single" selected={day} defaultMonth={day} captionLayout="dropdown" endMonth={new Date()}
            onSelect={next => {
              change({ finished_at: next ? format(next, 'yyyy-MM-dd') : null, finished_year: next ? next.getFullYear() : reading.finished_year })
              setOpen(false)
            }} />
        </PopoverContent>
      </Popover>}
    <Menu label={'Completion precision: ' + completionPrecisions[precision]} textTrigger
      trigger={<>{completionPrecisions[precision]}<ChevronDown className="text-muted-foreground" aria-hidden="true" /></>}>
      <DropdownMenuLabel>Completion</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={precision} onValueChange={next => {
        setPrecision(next as CompletionPrecision)
        if (next === 'year') change({ finished_at: null })
      }}>
        {(Object.entries(completionPrecisions) as [CompletionPrecision, string][]).map(([value, label]) =>
          <DropdownMenuRadioItem key={value} value={value}>{label}</DropdownMenuRadioItem>)}
      </DropdownMenuRadioGroup>
    </Menu>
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
    <BlankState role={extra?.role} className={area + (fill ? ' min-h-0' : ' flex-none')}
      title={title} description={description} icon={media}>{extra?.action}</BlankState>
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

// `status` starts the book in the Library view it's added from; elsewhere it starts as To read.
export function AddBook({ close, add, entries, status }: {
  close: () => void; add: (book: Metadata, reading: Reading) => Promise<unknown>; entries: Entry[]; status?: Status
}) {
  const [query, setQuery] = useState('')
  const [book, setBook] = useState<Metadata | null>(null)
  const [reading, setReading] = useState(() => status ? changeStatus(blankReading, status) : blankReading)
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
  // The same shell as Add note: a page on phones, a drawer on larger screens.
  const page = usePhonePage(close)
  const back = () => { request.current?.abort(); setMetadataLoading(false); setBook(null); setError(''); setNotice('') }
  const action = book && <Button type="submit" form={formId} disabled={busy || metadataLoading} aria-busy={busy}>
    {busy ? <Spinner /> : null} Add to library
  </Button>

  // Once a book is chosen it names the sheet, so the title is for screen readers only.
  return <FormSheet page={page} title="Add a book" hideTitle={Boolean(book)} close={close} back={book ? back : undefined} busy={busy} action={action}
    search={!book && <SearchField aria-label="Search Open Library" placeholder="Search title, author, or ISBN" value={query} onChange={e => setQuery(e.target.value)} />}>
    {!book ? <SearchResults query={query} select={choose} entries={entries} fill /> : <form id={formId} onSubmit={save} className="grid gap-6 pt-2">
      {/* The book and where it goes, centred; then its completion dates when it's Read; then what it's about, as on
          the book page. */}
      <div className="grid justify-items-center gap-3 text-center">
        <div className="w-28"><Cover book={book} className="shadow-md" /></div>
        <div className="grid w-full min-w-0 gap-1">
          <h3 className="line-clamp-2 font-serif text-2xl leading-tight wrap-anywhere">{book.title}</h3>
          <p className="truncate text-muted-foreground">{book.authors.join(', ') || 'Unknown author'}</p>
        </div>
      </div>
      {/* Where it goes: a status picker, with the completion dates under Read. */}
      <ChoicePicker label="Status" value={reading.status} options={statuses} icons={statusIcons} change={status => setReading(changeStatus(reading, status))}
        details={{ finished: <Completion reading={reading} change={patch => setReading({ ...reading, ...patch })} /> }} />
      <p role="status" className="sr-only">{metadataLoading ? 'Retrieving book details…' : ''}</p>
      {metadataLoading ? <div className="grid gap-1.5"><Skeleton className="h-3.5 w-full" /><Skeleton className="h-3.5 w-11/12" /><Skeleton className="h-3.5 w-3/4" /></div>
        : notice ? <p className="text-sm text-muted-foreground">{notice}</p>
          : <BookInfo book={book} />}
      {error && <p role="alert" className="error">{error}</p>}
    </form>}
  </FormSheet>
}
