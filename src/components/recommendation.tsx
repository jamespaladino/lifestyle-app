import { useEffect, useState } from 'react'
import { BookOpen, MessageCircle, Plus } from 'lucide-react'
import { blankBook, blankReading, duplicate, statuses, type Entry, type Metadata, type Reading } from '../library'
import { bookDetails, confidentMatch, searchBooks, type Result } from '../open-library'
import type { Attachment, Recommendation } from '../ai/types'
import { Button, Cover, Modal } from './ui'

type Match = { book?: Metadata; candidates: Result[]; failed?: boolean }

export function RecommendationCard({ recommendation, entries, add, discuss }: {
  recommendation: Recommendation; entries: Entry[]
  add: (book: Metadata, reading: Reading) => Promise<void>
  discuss: (book: Attachment) => void
}) {
  const { title, authors } = recommendation
  const author = authors[0]
  const identity = { ...blankBook, title, authors }
  const [match, setMatch] = useState<Match | null>(null)
  const [attempt, retry] = useState(0)
  const [mode, setMode] = useState<'add' | 'details' | null>(null)
  const [selected, setSelected] = useState<Metadata>()
  const [details, setDetails] = useState<Metadata>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const existing = entries.find(entry => duplicate(entry.book, match?.book ?? identity) || duplicate(entry.book, identity))

  useEffect(() => {
    if (existing) return
    const controller = new AbortController()
    const signal = controller.signal
    async function resolve() {
      setMatch(null)
      try {
        const results = await searchBooks([title, author].filter(Boolean).join(' '), signal)
        const draft = { ...blankBook, title, authors: author ? [author] : [] }
        let confident = confidentMatch(draft, results)
        const alternatives = results.length ? results : await searchBooks(title, signal)
        confident ??= confidentMatch(draft, alternatives)
        if (!signal.aborted) setMatch({ book: confident?.book, candidates: alternatives.slice(0, 6) })
      } catch {
        if (!signal.aborted) setMatch({ candidates: [], failed: true })
      }
    }
    void resolve()
    return () => controller.abort()
  }, [title, author, existing?.id, attempt])

  const book = existing?.book ?? match?.book ?? identity
  const choice = selected ?? match?.book
  useEffect(() => {
    if (mode !== 'details' || !choice) return
    const controller = new AbortController()
    setDetails(undefined)
    setError('')
    void bookDetails({ book: choice }, controller.signal).then(value => {
      if (!controller.signal.aborted) setDetails(value)
    }, () => {
      if (!controller.signal.aborted) setError('Could not load additional details from Open Library.')
    })
    return () => controller.abort()
  }, [mode, choice])

  function open(value: 'add' | 'details') {
    setSelected(undefined)
    setDetails(undefined)
    setError('')
    setMode(value)
  }

  async function save() {
    if (!choice || saving) return
    setSaving(true)
    setError('')
    try {
      const resolved = await bookDetails({ book: choice }).catch(() => choice)
      await add(resolved, blankReading)
      setMode(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save this book. Try again.')
    } finally {
      setSaving(false)
    }
  }

  return <article className="recommendation-card">
    <Cover book={book} />
    <div>
      <h3>{book.title}</h3>
      <p className="muted">{[book.authors.join(', '), book.publication_year || (recommendation.publicationYear ? `c. ${recommendation.publicationYear}` : '')].filter(Boolean).join(' · ')}</p>
      <p>{recommendation.rationale}</p>
      <div className="discover-actions">
        {existing ? <span className="muted">{statuses[existing.status]}</span> : <Button onClick={() => open('add')}><Plus size={15} /> Add to Library</Button>}
        {existing ? <Button asChild variant="ghost"><a href={'#book/' + existing.id}><BookOpen size={15} /> Details</a></Button>
          : <Button variant="ghost" onClick={() => open('details')}><BookOpen size={15} /> Details</Button>}
        <Button variant="ghost" onClick={() => discuss({ book, entryId: existing?.id })}><MessageCircle size={15} /> Discuss</Button>
      </div>
      {!existing && !match && <small className="muted">Looking up this book in Open Library…</small>}
      {!existing && match?.failed && <Button variant="ghost" onClick={() => retry(attempt + 1)}>Retry book lookup</Button>}
    </div>
    {mode && <Modal title={mode === 'add' ? 'Add to Library' : title}
      description={mode === 'add' ? 'Confirm the book and its reading status.' : 'Book information from Open Library.'} close={() => { if (!saving) setMode(null) }}>
      <div className="form-fields">
        {!match && <p role="status">Looking up this book…</p>}
        {match && !match.book && match.candidates.length > 0 && <fieldset>
          <legend>Choose the matching Open Library record</legend>
          {match.candidates.map(({ book: candidate }) => <label className="recommendation-choice" key={candidate.external_id ?? candidate.title}>
            <input type="radio" name="recommendation-match" checked={selected === candidate} onChange={() => setSelected(candidate)} />
            <span>{candidate.title} <small className="muted">{[candidate.authors.join(', '), candidate.publication_year].filter(Boolean).join(' · ')}</small></span>
          </label>)}
        </fieldset>}
        {match && !choice && !match.candidates.length && <p>{match.failed ? 'Open Library is unavailable.' : 'No matching Open Library record was found.'} <Button onClick={() => retry(attempt + 1)}>Retry lookup</Button></p>}
        {choice && <div className="recommendation-preview">
          <Cover book={details ?? choice} />
          <div><strong>{choice.title}</strong><p>{choice.authors.join(', ')}</p>
            {mode === 'details' && <p className="preserve-lines">{details?.description ?? (details || error ? '' : 'Loading details…')}</p>}
            {choice.external_id && <a href={'https://openlibrary.org/works/' + encodeURIComponent(choice.external_id)} target="_blank" rel="noreferrer">View on Open Library</a>}
          </div>
        </div>}
        {error && <p role="alert" className="error">{error}</p>}
        {mode === 'add' && choice && <Button variant="primary" disabled={saving} onClick={() => void save()}>
          {saving ? 'Adding…' : 'Confirm and add as Want to Read'}
        </Button>}
        {mode === 'details' && choice && <Button onClick={() => discuss({ book: details ?? choice })}>Discuss this book</Button>}
      </div>
    </Modal>}
  </article>
}
