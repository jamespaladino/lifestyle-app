import { BookOpen, Plus, Search } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { blankBook, blankReading, changeStatus, duplicate, statuses, type Entry, type Metadata, type Reading, type Status } from '../library'
import { splitAuthors } from '../markdown'
import { bookDetails, searchBooks, type Result } from '../open-library'
import { Button, Cover, Modal, Select, Spinner } from './ui'

export const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Try again.'

export function StatusSelect({ value, onChange }: { value: Status; onChange: (status: Status) => void }) {
  return <Select aria-label="Reading status" className={'status-select ' + value} value={value} onChange={e => onChange(e.target.value as Status)}>
    {Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
  </Select>
}

export function Completion({ reading, change }: { reading: Reading; change: (patch: Partial<Reading>) => void }) {
  if (reading.status !== 'finished') return null
  return <div className="form-grid">
    <label>Completion date<input type="date" min="0001-01-01" max="9999-12-31" value={reading.finished_at ?? ''} onChange={e => change({ finished_at: e.target.value || null, finished_year: e.target.value ? Number(e.target.value.slice(0, 4)) : reading.finished_year })} /></label>
    <label>Completion year<input type="number" placeholder="Unknown" min="1" max="9999" value={reading.finished_year ?? ''} onChange={e => change({ finished_year: e.target.valueAsNumber || null, finished_at: null })} /></label>
  </div>
}

export function MetadataFields({ book, change, compact }: { book: Metadata; change: (book: Metadata) => void; compact?: boolean }) {
  const patch = (value: Partial<Metadata>) => change({ ...book, ...value })
  return <div className="form-fields">
    <label>Title<input value={book.title} onChange={e => patch({ title: e.target.value })} required /></label>
    {!compact && <label>Subtitle<input value={book.subtitle ?? ''} onChange={e => patch({ subtitle: e.target.value || null })} /></label>}
    <ListField label="Authors" values={book.authors} change={authors => patch({ authors })} placeholder="Separate authors with semicolons" />
    {!compact && <>
      <div className="form-grid">
        <label>Original publication year<input type="number" value={book.publication_year ?? ''} onChange={e => patch({ publication_year: Number.isNaN(e.target.valueAsNumber) ? null : e.target.valueAsNumber })} /></label>
        <label>Page count<input type="number" min="1" value={book.page_count ?? ''} onChange={e => patch({ page_count: e.target.valueAsNumber || null })} /></label>
      </div>
      <div className="form-grid">
        <label>ISBN<input value={book.isbn ?? ''} onChange={e => patch({ isbn: e.target.value || null })} /></label>
        <label>Cover URL<input type="url" value={book.cover_url ?? ''} onChange={e => patch({ cover_url: e.target.value || null })} /></label>
      </div>
      <ListField label="Genres" values={book.genres} change={genres => patch({ genres })} />
      <ListField label="Subjects" values={book.subjects} change={subjects => patch({ subjects })} />
      <label>Description<textarea aria-label="Description" rows={4} value={book.description ?? ''} onChange={e => patch({ description: e.target.value || null })} /></label>
    </>}
  </div>
}

function ListField({ label, values, change, placeholder }: { label: string; values: string[]; change: (values: string[]) => void; placeholder?: string }) {
  const [value, setValue] = useState(values.join('; '))
  return <label>{label}<input value={value} placeholder={placeholder} onChange={e => {
    setValue(e.target.value)
    change(label === 'Authors' ? splitAuthors(e.target.value) : e.target.value.split(/[;,]/).map(s => s.trim()).filter(Boolean))
  }} /></label>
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
  if (state === 'loading') return <p role="status" className="muted search-message search-loading"><Spinner />Searching Open Library…</p>
  if (state !== 'ready') return <div role="alert" className="search-message error">{state} <Button onClick={() => retry(attempt + 1)}>Retry</Button></div>
  if (!results.length) return <p className="muted search-message">No books found. Try another search or enter the book manually.</p>
  return <div className="results">{results.map((result, i) => {
    const exists = entries.some(entry => duplicate(entry.book, result.book))
    return <button type="button" className="search-result" key={result.book.external_id ?? i} onClick={() => select(result)} disabled={exists}>
      <Cover book={result.book} index={i} /><span><strong>{result.book.title}</strong><small>{[result.book.authors.join(', '), result.book.publication_year].filter(Boolean).join(' · ')}</small></span>{exists && <span className="muted">In library</span>}
    </button>
  })}</div>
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
      <label className="search-field add-search"><Search size={18} /><input aria-label="Search Open Library" placeholder="Title, author, or ISBN" value={query} onChange={e => setQuery(e.target.value)} /></label>
      <SearchResults query={query} select={choose} entries={entries} />
      <div className="actions"><Button onClick={() => { setManual(true); setBook(blankBook) }}><Plus size={16} /> Add manually</Button></div>
    </> : <form onSubmit={save} className="form-fields">
      {manual ? <MetadataFields book={book} change={setBook} /> : <div className="selected-book"><Cover book={book} /><div><strong>{book.title}</strong><p className="muted">{book.authors.join(', ')}</p><span>{book.publication_year}</span></div></div>}
      {metadataLoading && <p role="status" className="muted search-loading"><Spinner />Retrieving book details…</p>}
      {notice && <p role="status" className="muted">{notice}</p>}
      <label>Reading status<StatusSelect value={reading.status} onChange={status => setReading(changeStatus(reading, status))} /></label>
      <Completion reading={reading} change={patch => setReading({ ...reading, ...patch })} />
      {error && <p role="alert" className="error">{error}</p>}
      <div className="actions"><Button disabled={busy} onClick={() => {
        request.current?.abort(); setMetadataLoading(false); setBook(null); setManual(false); setError(''); setNotice('')
      }}>Back</Button><Button variant="primary" type="submit" disabled={busy || metadataLoading}><BookOpen size={16} />{busy ? 'Adding…' : 'Add to library'}</Button></div>
    </form>}
  </Modal>
}
