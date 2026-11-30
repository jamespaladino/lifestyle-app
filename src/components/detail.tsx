import { ArrowLeft, MessageCircle, Pencil, Star, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { changeStatus, readingFields, type Entry, type Metadata, type Reading } from '../library'
import { Completion, errorMessage, MetadataFields, StatusSelect } from './book-forms'
import { Button, Cover, Modal } from './ui'

export function BookDetail({ entry, back, discuss, remove, editBook, updateReading }: {
  entry: Entry; back: () => void; discuss: () => void; remove: () => void; editBook: (book: Metadata) => Promise<void>; updateReading: (reading: Partial<Reading>) => Promise<void>
}) {
  const [book, setBook] = useState<Metadata | null>(null)
  const [reading, setReading] = useState(readingFields(entry))
  const [notes, setNotes] = useState(entry.notes)
  const [notesState, setNotesState] = useState('')
  const [error, setError] = useState('')
  const [metadataError, setMetadataError] = useState('')
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  const notesRequest = useRef(Promise.resolve())
  const persisted = useRef(entry.notes)
  const latest = useRef(notes)
  const updateRef = useRef(updateReading)
  updateRef.current = updateReading
  latest.current = notes

  function saveNotes(value: string, report: boolean) {
    return notesRequest.current = notesRequest.current.then(async () => {
      if (value === persisted.current) {
        if (report && latest.current === value) setNotesState('Saved')
        return
      }
      if (report) setNotesState('Saving…')
      try {
        await updateRef.current({ notes: value })
        persisted.current = value
        if (report && latest.current === value) setNotesState('Saved')
      } catch {
        if (report && latest.current === value) setNotesState('Could not save notes. Retry.')
      }
    })
  }

  useEffect(() => {
    if (notes === persisted.current && !notesState) return
    const timer = setTimeout(() => { void saveNotes(notes, true) }, 600)
    return () => clearTimeout(timer)
  }, [notes])
  useEffect(() => () => { void saveNotes(latest.current, false) }, [])
  useEffect(() => {
    if (!editing) setReading(readingFields(entry))
  }, [entry.status, entry.rating, entry.started_at, entry.finished_at, entry.finished_year, editing])

  async function saveReading(e: FormEvent) {
    e.preventDefault()
    setError('')
    setBusy(true)
    const { notes: _notes, ...fields } = reading
    try { await updateReading(fields); setEditing(false) }
    catch (error) { setError(errorMessage(error)) }
    finally { setBusy(false) }
  }

  async function saveBook(e: FormEvent) {
    e.preventDefault()
    if (!book?.title.trim()) return setMetadataError('Enter a book title.')
    setBusy(true)
    setMetadataError('')
    try { await editBook({ ...book, title: book.title.trim() }); setBook(null) }
    catch (error) { setMetadataError(errorMessage(error)) }
    finally { setBusy(false) }
  }

  const info = entry.book
  return <div className="detail-page">
    <Button variant="ghost" className="back-button" onClick={back}><ArrowLeft size={17} /> Back to library</Button>
    <div className="detail-layout">
      <Cover book={info} />
      <div className="detail-body">
        <header><h1>{info.title}</h1>{info.subtitle && <p className="subtitle">{info.subtitle}</p>}<p className="muted">{[info.authors.join(', '), info.publication_year ? (info.publication_year < 0 ? Math.abs(info.publication_year) + ' BCE' : info.publication_year) : null].filter(Boolean).join(' · ')}</p></header>
        <div className="detail-metadata">
          {info.description && <p className="preserve-lines">{info.description}</p>}
          <dl>{info.isbn && <div><dt>ISBN</dt><dd>{info.isbn}</dd></div>}{info.page_count && <div><dt>Pages</dt><dd>{info.page_count}</dd></div>}{info.genres.length > 0 && <div><dt>Genres</dt><dd>{info.genres.join(', ')}</dd></div>}{info.subjects.length > 0 && <div><dt>Subjects</dt><dd>{info.subjects.join(', ')}</dd></div>}</dl>
          <Button onClick={discuss}><MessageCircle size={15} /> Ask AI</Button>
          <Button onClick={() => { setBook(info); setMetadataError('') }}><Pencil size={15} /> Edit book information</Button>
        </div>
        <section className="detail-section">
          <h2>Reading details</h2>
          <form className="form-fields" onSubmit={saveReading}>
            <div className="form-grid">
              <label>Reading status<StatusSelect value={reading.status} onChange={status => { setEditing(true); setReading(changeStatus(reading, status)) }} /></label>
              <label>Date started<input type="date" min="0001-01-01" max="9999-12-31" value={reading.started_at ?? ''} onChange={e => { setEditing(true); setReading({ ...reading, started_at: e.target.value || null }) }} /></label>
            </div>
            <Completion reading={reading} change={patch => { setEditing(true); setReading({ ...reading, ...patch }) }} />
            <fieldset><legend>Your rating</legend><div className="rating-picker">{[1, 2, 3, 4, 5].map(rating => <Button key={rating} size="icon" variant="ghost" aria-label={rating + ' out of 5 stars'} aria-pressed={rating === reading.rating} onClick={() => { setEditing(true); setReading({ ...reading, rating }) }}><Star size={21} fill={rating <= (reading.rating ?? 0) ? 'currentColor' : 'none'} /></Button>)}{reading.rating && <Button variant="ghost" onClick={() => { setEditing(true); setReading({ ...reading, rating: null }) }}>Clear</Button>}</div></fieldset>
            {error && <p className="error" role="alert">{error}</p>}
            <div><Button variant="primary" type="submit" disabled={!editing || busy}>{busy ? 'Saving…' : 'Save reading details'}</Button></div>
          </form>
        </section>
        <section className="detail-section"><h2>Personal notes</h2>
          <textarea aria-label="Personal notes" rows={7} placeholder="What stayed with you?" value={notes} onChange={e => { setNotes(e.target.value); setNotesState('Waiting to save…') }} />
          <div className="notes-status" role="status">{notesState}{notesState.startsWith('Could') && <Button onClick={() => void saveNotes(notes, true)}>Retry</Button>}</div>
        </section>
        <Button className="danger-text" onClick={remove}><Trash2 size={16} /> Delete book</Button>
      </div>
    </div>
    {book && <Modal title="Edit book information" description="Update the bibliographic details for your copy." close={() => { if (!busy) setBook(null) }}>
      <form onSubmit={saveBook} className="form-fields"><MetadataFields book={book} change={setBook} />{metadataError && <p className="error" role="alert">{metadataError}</p>}<div className="actions"><Button variant="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save book information'}</Button></div></form>
    </Modal>}
  </div>
}
