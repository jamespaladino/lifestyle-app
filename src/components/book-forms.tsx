import { BookOpen, Plus, Search } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { blankBook, blankReading, changeStatus, duplicate, statuses, type Entry, type Metadata, type Reading, type Status } from '../library'
import { splitAuthors } from '../markdown'
import { bookDetails, searchBooks, type Result } from '../open-library'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '@/components/ui/item'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { Cover, FormField, Modal } from './common'

export const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Try again.'

export function StatusSelect({ value, onChange, id, className, size }: { value: Status; onChange: (status: Status) => void; id?: string; className?: string; size?: 'sm' | 'default' }) {
  return <NativeSelect id={id} aria-label={id ? undefined : 'Reading status'} className={className} size={size} value={value} onChange={e => onChange(e.target.value as Status)}>
    {Object.entries(statuses).map(([key, label]) => <NativeSelectOption key={key} value={key}>{label}</NativeSelectOption>)}
  </NativeSelect>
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

export function SearchResults({ query, select, entries = [] }: { query: string; select: (result: Result) => void; entries?: Entry[] }) {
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
      }).catch(error => { if (!controller.signal.aborted) setState(errorMessage(error)) })
    }, 350)
    return () => { clearTimeout(timer); controller.abort() }
  }, [query, attempt])
  if (state === 'idle') return <p className="muted search-message">Search by title, author, or ISBN.</p>
  if (state === 'loading') return <p role="status" className="muted search-message flex items-center gap-2"><Spinner />Searching Open Library…</p>
  if (state !== 'ready') return <div role="alert" className="search-message error">{state} <Button variant="outline" onClick={() => retry(attempt + 1)}>Retry</Button></div>
  if (!results.length) return <p className="muted search-message">No books found. Try another search or enter the book manually.</p>
  return <ItemGroup className="results">{results.map((result, i) => {
    const exists = entries.some(entry => duplicate(entry.book, result.book))
    return <Item asChild size="sm" key={result.book.external_id ?? i}>
      <button type="button" className="search-result hover:bg-muted disabled:opacity-60" onClick={() => select(result)} disabled={exists}>
        <ItemMedia className="w-9"><Cover book={result.book} index={i} /></ItemMedia>
        <ItemContent className="text-left"><ItemTitle>{result.book.title}</ItemTitle>
          <ItemDescription>{[result.book.authors.join(', '), result.book.publication_year].filter(Boolean).join(' · ')}</ItemDescription></ItemContent>
        {exists && <ItemActions className="text-xs text-muted-foreground">In library</ItemActions>}
      </button>
    </Item>
  })}</ItemGroup>
}

export function AddBook({ close, add, entries }: { close: () => void; add: (book: Metadata, reading: Reading) => Promise<unknown>; entries: Entry[] }) {
  const [query, setQuery] = useState('')
  const [book, setBook] = useState<Metadata | null>(null)
  const [manual, setManual] = useState(false)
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

  return <Modal title="Add a book" description={book ? 'Choose where this book belongs in your library.' : 'Find an edition in Open Library, or add a book manually.'} close={() => { if (!busy) close() }}>
    {!book ? <>
      <InputGroup className="add-search"><InputGroupAddon><Search /></InputGroupAddon>
        <InputGroupInput aria-label="Search Open Library" placeholder="Title, author, or ISBN" value={query} onChange={e => setQuery(e.target.value)} /></InputGroup>
      <SearchResults query={query} select={choose} entries={entries} />
      <div className="actions"><Button variant="outline" onClick={() => { setManual(true); setBook(blankBook) }}><Plus size={16} /> Add manually</Button></div>
    </> : <form onSubmit={save} className="form-fields">
      {manual ? <MetadataFields book={book} change={setBook} /> : <div className="selected-book"><Cover book={book} /><div><strong>{book.title}</strong><p className="muted">{book.authors.join(', ')}</p><span>{book.publication_year}</span></div></div>}
      {metadataLoading && <p role="status" className="muted flex items-center gap-2"><Spinner />Retrieving book details…</p>}
      {notice && <p role="status" className="muted">{notice}</p>}
      <FormField label="Reading status">{id => <StatusSelect id={id} className="w-full" value={reading.status} onChange={status => setReading(changeStatus(reading, status))} />}</FormField>
      <Completion reading={reading} change={patch => setReading({ ...reading, ...patch })} />
      {error && <p role="alert" className="error">{error}</p>}
      <div className="actions"><Button variant="outline" disabled={busy} onClick={() => {
        request.current?.abort(); setMetadataLoading(false); setBook(null); setManual(false); setError(''); setNotice('')
      }}>Back</Button><Button type="submit" disabled={busy || metadataLoading}><BookOpen size={16} />{busy ? 'Adding…' : 'Add to library'}</Button></div>
    </form>}
  </Modal>
}
