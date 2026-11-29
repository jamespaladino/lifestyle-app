import { FileUp, Search } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { duplicate, statuses, type Entry, type Metadata, type Reading, type Status } from '../library'
import { importValues, parseMarkdown, type ImportRow } from '../markdown'
import { bookDetails, confidentMatch, searchBooks, type Result } from '../open-library'
import { errorMessage, SearchResults } from './book-forms'
import { Button, Modal, Select } from './ui'

type Review = { book?: Metadata; message: string }
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

export function ImportBooks({ entries, add, close }: { entries: Entry[]; add: (book: Metadata, reading: Reading) => Promise<unknown>; close: () => void }) {
  const [source, setSource] = useState('')
  const [rows, setRows] = useState<ImportRow[]>([])
  const [review, setReview] = useState<Record<number, Review>>({})
  const [selection, setSelection] = useState<ImportRow | null>(null)
  const [query, setQuery] = useState('')
  const [progress, setProgress] = useState<{ label: string; done: number; total: number } | null>(null)
  const [error, setError] = useState('')
  const [result, setResult] = useState('')
  const [saved, setSaved] = useState<number[]>([])
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])

  const groups = [...new Set(rows.map(row => row.section))]
  const metadata = (row: ImportRow) => {
    const { book } = importValues(row)
    return { ...book, ...review[row.id]?.book, title: book.title, authors: book.authors }
  }
  const duplicates = (row: ImportRow) => entries.some(entry => duplicate(entry.book, metadata(row))) ||
    rows.some(other => other.id < row.id && !saved.includes(other.id) && duplicate(metadata(other), metadata(row)))
  const candidates = rows.filter(row => !saved.includes(row.id) && !duplicates(row))
  const ready = candidates.length > 0 && candidates.every(row => row.status && row.title.trim() && (!row.year || (/^\d{1,4}$/.test(row.year) && Number(row.year) > 0)))

  function preview() {
    const parsed = parseMarkdown(source)
    setError(parsed.length ? '' : 'No books found. Use a numbered or bulleted list.')
    setRows(parsed)
    setReview({})
    setSaved([])
    setResult('')
  }

  function patch(id: number, update: Partial<ImportRow>) {
    setRows(current => current.map(row => row.id === id ? { ...row, ...update } : row))
    if ('title' in update || 'authors' in update) {
      setReview(current => ({ ...current, [id]: { message: 'Metadata pending' } }))
    }
  }

  async function matchAll() {
    setError('')
    const abort = new AbortController()
    controller.current = abort
    let done = 0
    let unavailable = false
    setProgress({ label: 'Matching metadata', done, total: candidates.length })
    for (const row of candidates) {
      if (abort.signal.aborted) break
      if (!review[row.id]?.book) {
        const book = importValues(row).book
        let outcome: Review
        try {
          const results = await searchBooks([book.title, book.authors[0]].filter(Boolean).join(' '), abort.signal)
          const match = confidentMatch(book, results)
          outcome = match ? { book: await bookDetails(match, abort.signal).catch(() => match.book), message: 'Matched' } :
            { message: results.length ? 'Review suggested' : 'No match found' }
        } catch {
          outcome = { message: 'Metadata unavailable' }
          unavailable = true
        }
        if (abort.signal.aborted) break
        setReview(current => ({ ...current, [row.id]: outcome }))
      }
      setProgress({ label: 'Matching metadata', done: ++done, total: candidates.length })
      if (unavailable) {
        setError('Open Library is unavailable. Retry matching later or keep the original entries.')
        break
      }
      if (done < candidates.length) await wait(1000)
    }
    setProgress(null)
  }

  async function selectMatch(match: Result) {
    if (!selection) return
    const id = selection.id
    setSelection(null)
    const abort = new AbortController()
    controller.current = abort
    setProgress({ label: 'Retrieving metadata', done: 0, total: 1 })
    const book = await bookDetails(match, abort.signal).catch(() => match.book)
    if (abort.signal.aborted) return
    setReview(current => ({ ...current, [id]: { book, message: 'Selected' } }))
    setProgress(null)
  }

  async function save() {
    const batch = candidates
    let count = 0
    const failed: string[] = []
    setError('')
    setProgress({ label: 'Saving books', done: 0, total: batch.length })
    for (const [i, row] of batch.entries()) {
      try {
        const book = metadata(row)
        setProgress({ label: 'Saving books', done: i, total: batch.length })
        await add(book, importValues(row).reading)
        setSaved(current => [...current, row.id])
        count++
      } catch (cause) { failed.push(row.title + ' — ' + errorMessage(cause)) }
      setProgress({ label: 'Saving books', done: i + 1, total: batch.length })
    }
    setProgress(null)
    setResult(count + (count === 1 ? ' book imported.' : ' books imported.'))
    if (failed.length) setError(failed.join('\n'))
  }

  const busy = !!progress
  return <Modal wide title={selection ? 'Review match' : 'Import reading list'} description={selection ? selection.title : 'Bring in a Markdown reading list and review each section before saving.'} close={() => { if (!busy) selection ? setSelection(null) : close() }}>
    {selection ? <>
      <label className="search-field add-search"><Search size={18} /><input aria-label="Search for a matching book" value={query} onChange={e => setQuery(e.target.value)} /></label>
      <SearchResults query={query} select={selectMatch} />
      <div className="actions"><Button onClick={() => {
        setReview(current => ({ ...current, [selection.id]: { message: 'Keep original' } }))
        setSelection(null)
      }}>Keep original</Button><Button onClick={() => setSelection(null)}>Back to preview</Button></div>
    </> : <>
      {!rows.length ? <div className="form-fields">
        <label>Markdown file<input type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" onChange={async e => {
          const file = e.target.files?.[0]
          if (file) { try { setSource(await file.text()) } catch (error) { setError(errorMessage(error)) } }
        }} /></label>
        <label>Or paste Markdown<textarea value={source} onChange={e => setSource(e.target.value)} rows={8} placeholder="## Finished" /></label>
        <div className="actions"><Button variant="primary" disabled={!source.trim()} onClick={preview}><FileUp size={16} /> Preview books</Button></div>
      </div> : <>
        <p className="muted">{rows.length} found · {rows.filter(row => !saved.includes(row.id) && duplicates(row)).length} potential duplicates skipped · {saved.length} saved</p>
        <div className="import-list">
          {groups.map(section => {
            const group = rows.filter(row => row.section === section)
            const common = group.every(row => row.status === group[0].status) ? group[0].status : ''
            return <section key={section}>
              <div className="group-heading"><h3>{section}</h3><Select aria-label={'Status for section ' + section} disabled={busy} value={common} onChange={e => {
                const status = e.target.value as Status | ''
                setRows(current => current.map(row => row.section === section && !saved.includes(row.id) ? { ...row, status } : row))
              }}><option value="">Choose section status</option>{Object.entries(statuses).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</Select></div>
              {group.map(row => {
                const complete = saved.includes(row.id)
                const dupe = !complete && duplicates(row)
                return <div className="import-row" key={row.id}>
                  <label>Title<input value={row.title} disabled={busy || complete} onChange={e => patch(row.id, { title: e.target.value })} /></label>
                  <label>Authors<input value={row.authors} disabled={busy || complete} onChange={e => patch(row.id, { authors: e.target.value })} /></label>
                  <label>Status<Select value={row.status} disabled={busy || complete} onChange={e => patch(row.id, { status: e.target.value as Status | '' })}><option value="">Choose status</option>{Object.entries(statuses).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</Select></label>
                  <label>Year<input type="number" min="1" max="9999" value={row.year} disabled={busy || complete || row.status !== 'finished'} onChange={e => patch(row.id, { year: e.target.value, date: '' })} /></label>
                  <div className="review-note"><span>{complete ? 'Imported' : dupe ? 'Potential duplicate · skipped' : review[row.id]?.message ?? 'Metadata pending'}{review[row.id]?.book && !dupe && ' · ' + review[row.id].book?.title}</span>
                    {!complete && !dupe && <Button variant="ghost" disabled={busy} onClick={() => { setSelection(row); setQuery([row.title, importValues(row).book.authors[0]].filter(Boolean).join(' ')) }}>Review match</Button>}</div>
                </div>
              })}
            </section>
          })}
        </div>
        {progress && <label className="progress" role="status">{progress.label} · {progress.done} of {progress.total}<progress value={progress.done} max={progress.total} /></label>}
        <div className="actions import-actions">
          <Button disabled={busy} onClick={() => setRows([])}>Change source</Button>
          {progress?.label === 'Matching metadata' && <Button onClick={() => controller.current?.abort()}>Stop matching</Button>}
          <Button disabled={busy || !candidates.length} onClick={matchAll}>Match metadata</Button>
          <Button variant="primary" disabled={busy || !ready} onClick={save}>Import {candidates.length || ''} {candidates.length === 1 ? 'book' : 'books'}</Button>
        </div>
      </>}
      {error && <p className="error preserve-lines" role="alert">{error}</p>}
      {result && <p role="status">{result}</p>}
    </>}
  </Modal>
}
