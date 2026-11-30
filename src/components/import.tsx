import { FileUp, Search } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { duplicate, statuses, type Entry, type Metadata, type Reading, type Status } from '../library'
import { importIssues, importValues, parseMarkdown, type ImportRow } from '../markdown'
import { bookDetails, matchBookMetadata, type Result } from '../open-library'
import { errorMessage, SearchResults } from './book-forms'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { FormField, Modal, SelectionCheckbox } from './common'
import { Progress, type JobStatus } from './progress'
import { useJobPause } from './use-job-pause'

type Review = { book?: Metadata; message: string }
type ImportProgress = { label: string; title: string; done: number; total: number; canStop?: boolean; canPause?: boolean }
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

export function ImportBooks({ entries, add, open, background, close, report }: {
  entries: Entry[]; add: (book: Metadata, reading: Reading) => Promise<unknown>
  open: boolean; background: () => void; close: () => void; report: (status: JobStatus | null) => void
}) {
  const [source, setSource] = useState('')
  const [rows, setRows] = useState<ImportRow[]>([])
  const [review, setReview] = useState<Record<number, Review>>({})
  const [selection, setSelection] = useState<ImportRow | null>(null)
  const [query, setQuery] = useState('')
  const [progress, setProgress] = useState<ImportProgress | null>(null)
  const { paused, togglePause, waitUntilResumed, resume } = useJobPause()
  const [matchSummary, setMatchSummary] = useState('')
  const feedbackId = useId()
  const [error, setError] = useState('')
  const [result, setResult] = useState('')
  const [saved, setSaved] = useState<number[]>([])
  const [selected, setSelected] = useState(() => new Set<number>())
  const [excluded, setExcluded] = useState(() => new Set<number>())
  const [bulkYear, setBulkYear] = useState('')
  const list = useRef<HTMLDivElement>(null)
  const controller = useRef<AbortController | null>(null)
  const disposed = useRef(false)
  useEffect(() => {
    disposed.current = false
    return () => {
      disposed.current = true
      controller.current?.abort()
    }
  }, [])

  useEffect(() => {
    if (progress) report({
      ...progress, label: paused ? 'Import paused' : progress.label, running: true, paused,
      message: paused ? undefined : progress.title,
      togglePause: progress.canPause ? togglePause : undefined,
    })
    else if (result || matchSummary) report({
      label: result ? (error ? 'Import finished with issues' : 'Import complete') : 'Metadata lookup finished',
      done: saved.length, total: saved.length, running: false, message: result || matchSummary,
    })
    else report(null)
  }, [progress, result, matchSummary, saved.length, error, report, paused, togglePause])

  const groups = [...new Set(rows.map(row => row.section))]
  const books = useMemo(() => new Map(rows.map(row => {
    const { book } = importValues(row)
    return [row.id, { ...book, ...review[row.id]?.book, title: book.title, authors: book.authors }]
  })), [rows, review])
  const duplicateIds = useMemo(() => {
    const seen: Metadata[] = entries.map(entry => entry.book)
    const duplicateIds = new Set<number>()
    for (const row of rows) {
      if (saved.includes(row.id) || excluded.has(row.id)) continue
      const book = books.get(row.id)!
      if (seen.some(existing => duplicate(existing, book))) duplicateIds.add(row.id)
      else seen.push(book)
    }
    return duplicateIds
  }, [rows, books, entries, saved, excluded])
  const unsaved = rows.filter(row => !saved.includes(row.id))
  const selectedRows = unsaved.filter(row => selected.has(row.id))
  const selectedFinished = selectedRows.filter(row => row.status === 'finished')
  const candidates = unsaved.filter(row => !excluded.has(row.id) && !duplicateIds.has(row.id))
  const issues = new Map(candidates.map(row => [row.id, importIssues(row)]))
  const blocked = candidates.filter(row => issues.get(row.id)!.length > 0)
  const matchable = candidates.filter(row => row.title.trim() && !review[row.id]?.book && review[row.id]?.message !== 'Keep original')
  const busy = !!progress
  const importReason = progress
    ? 'Import is unavailable while this operation is running.'
    : blocked.length
      ? 'Fix the highlighted fields for ' + blocked.length + (blocked.length === 1 ? ' book' : ' books') + ' before importing. Use the section status to update a group at once.'
      : candidates.length === 0
        ? 'Nothing is eligible to import. Check excluded rows, duplicates, and books already imported.'
        : ''

  function toggleSelection(ids: number[]) {
    setSelected(current => {
      const next = new Set(current)
      const remove = ids.every(id => current.has(id))
      for (const id of ids) {
        if (remove) next.delete(id)
        else next.add(id)
      }
      return next
    })
  }

  function updateSelected(update: Partial<ImportRow>, targets = selectedRows) {
    const ids = new Set(targets.map(row => row.id))
    setRows(current => current.map(row => ids.has(row.id) ? { ...row, ...update } : row))
  }

  function setSelectedExcluded(value: boolean) {
    setExcluded(current => {
      const next = new Set(current)
      for (const { id } of selectedRows) {
        if (value) next.add(id)
        else next.delete(id)
      }
      return next
    })
  }

  function preview() {
    const parsed = parseMarkdown(source)
    setError(parsed.length ? '' : 'No books found. Use a numbered or bulleted list.')
    setRows(parsed)
    setReview({})
    setSaved([])
    setSelected(new Set())
    setExcluded(new Set())
    setBulkYear('')
    setResult('')
    setMatchSummary('')
  }

  function patch(id: number, update: Partial<ImportRow>) {
    setRows(current => current.map(row => row.id === id ? { ...row, ...update } : row))
    if ('title' in update || 'authors' in update) {
      setReview(current => ({ ...current, [id]: { message: 'Metadata pending' } }))
    }
  }

  async function matchAll(automatic = false) {
    const outcomes = { ...review }
    const pending = automatic ? matchable.filter(row => !review[row.id] || review[row.id].message === 'Metadata pending') : matchable
    if (busy || !pending.length) return outcomes
    setError('')
    setMatchSummary('')
    const abort = new AbortController()
    controller.current = abort
    let checked = 0
    let matched = 0
    let needsReview = 0
    let unavailable = false
    for (const row of pending) {
      await waitUntilResumed()
      if (abort.signal.aborted) break
      const updateProgress = (label: string) => setProgress({
        label, title: row.title, done: checked, total: pending.length, canStop: true, canPause: true,
      })
      updateProgress('Searching Open Library')
      const book = importValues(row).book
      let outcome: Review
      try {
        outcome = await matchBookMetadata(book, abort.signal, () => updateProgress('Retrieving book details'))
      } catch {
        outcome = { message: 'Metadata unavailable' }
        unavailable = true
      }
      if (abort.signal.aborted) break
      outcomes[row.id] = outcome
      setReview(current => ({ ...current, [row.id]: outcome }))
      checked++
      if (outcome.book) matched++
      else if (!unavailable) needsReview++
      if (unavailable || checked === pending.length) break
      updateProgress('Waiting before the next lookup')
      await wait(1000)
    }
    if (!automatic) resume()
    setProgress(null)
    const ending = abort.signal.aborted ? 'Matching stopped.' : unavailable ? 'Open Library is unavailable.' : 'Metadata matching complete.'
    setMatchSummary(ending + ' ' + checked + ' of ' + pending.length + ' checked · ' + matched + ' matched · ' + needsReview + ' unmatched or uncertain. Books without a match keep their original details.')
    return outcomes
  }

  async function selectMatch(match: Result) {
    if (!selection) return
    const id = selection.id
    setSelection(null)
    const abort = new AbortController()
    controller.current = abort
    setProgress({ label: 'Retrieving book details', title: match.book.title, done: 0, total: 1 })
    const book = await bookDetails(match, abort.signal).catch(() => match.book)
    if (abort.signal.aborted) return
    setReview(current => ({ ...current, [id]: { book, message: 'Selected' } }))
    setProgress(null)
  }

  async function save() {
    if (importReason) return
    const batch = candidates
    let count = 0
    const failed: string[] = []
    setError('')
    const outcomes = await matchAll(true)
    setProgress({ label: 'Saving books', title: batch[0].title, done: 0, total: batch.length, canPause: true })
    for (const [i, row] of batch.entries()) {
      await waitUntilResumed()
      if (disposed.current) return
      try {
        const original = importValues(row).book
        const book = { ...original, ...outcomes[row.id]?.book, title: original.title,
          authors: original.authors.length ? original.authors : outcomes[row.id]?.book?.authors ?? [] }
        setProgress({ label: 'Saving books', title: row.title, done: i, total: batch.length, canPause: true })
        await add(book, importValues(row).reading)
        setSaved(current => [...current, row.id])
        count++
      } catch (cause) { failed.push(row.title + ' — ' + errorMessage(cause)) }
      setProgress(current => current && { ...current, done: i + 1 })
    }
    resume()
    setProgress(null)
    setResult(count + (count === 1 ? ' book imported.' : ' books imported.'))
    if (failed.length) setError(failed.join('\n'))
  }

  return <Modal open={open} wide title={selection ? 'Review match' : 'Import library'} description={selection ? selection.title : 'Bring in a Markdown reading list and review each section before saving.'} close={() => { if (busy) background(); else if (selection) setSelection(null); else close() }}>
    {selection ? <>
      <InputGroup className="add-search"><InputGroupAddon><Search /></InputGroupAddon>
        <InputGroupInput aria-label="Search for a matching book" value={query} onChange={e => setQuery(e.target.value)} /></InputGroup>
      <SearchResults query={query} select={selectMatch} />
      <div className="actions"><Button variant="outline" onClick={() => {
        setReview(current => ({ ...current, [selection.id]: { message: 'Keep original' } }))
        setSelection(null)
      }}>Keep original</Button><Button variant="outline" onClick={() => setSelection(null)}>Back to preview</Button></div>
    </> : <>
      {!rows.length ? <div className="form-fields">
        <FormField label="Markdown file">{id => <Input id={id} type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" onChange={async e => {
          const file = e.target.files?.[0]
          if (file) { try { setSource(await file.text()) } catch (error) { setError(errorMessage(error)) } }
        }} />}</FormField>
        <FormField label="Or paste Markdown">{id => <Textarea id={id} value={source} onChange={e => setSource(e.target.value)} rows={8} placeholder="## Read" />}</FormField>
        <div className="actions"><Button disabled={!source.trim()} onClick={preview}><FileUp size={16} /> Preview books</Button></div>
      </div> : <>
        <p className="muted">{rows.length} found · {duplicateIds.size} potential duplicates skipped · {excluded.size} excluded · {saved.length} saved</p>
        <div className="import-bulk">
          <Label className="import-select-all">
            <SelectionCheckbox label="Select all rows" ids={unsaved.map(row => row.id)} selected={selected} disabled={busy} toggle={toggleSelection} />
            Select all
          </Label>
          <span className="muted" role="status">{selectedRows.length} selected</span>
          {selectedRows.length > 0 && <div className="import-bulk-actions">
            <NativeSelect aria-label="Change status for selected rows" disabled={busy} value="" onChange={e => {
              if (e.target.value) updateSelected({ status: e.target.value as Status })
            }}><NativeSelectOption value="">Set reading status</NativeSelectOption>{Object.entries(statuses).map(([value, label]) => <NativeSelectOption key={value} value={value}>{label}</NativeSelectOption>)}</NativeSelect>
            <form className="import-bulk-year" onSubmit={e => {
              e.preventDefault()
              updateSelected({ year: bulkYear, date: '' }, selectedFinished)
              setBulkYear('')
            }}>
              <Input className="w-24" aria-label="Completion year for selected books marked Read" type="number" min="1" max="9999" placeholder="Year" value={bulkYear} onChange={e => setBulkYear(e.target.value)} disabled={busy || !selectedFinished.length} required />
              <Button variant="outline" type="submit" disabled={busy || !selectedFinished.length || !bulkYear}>Set year</Button>
              <Button variant="outline" disabled={busy || !selectedFinished.some(row => row.year || row.date)} onClick={() => updateSelected({ year: '', date: '' }, selectedFinished)}>Clear year</Button>
            </form>
            <Button variant="outline" disabled={busy || selectedRows.every(row => excluded.has(row.id))} onClick={() => setSelectedExcluded(true)}>Exclude</Button>
            <Button variant="outline" disabled={busy || selectedRows.every(row => !excluded.has(row.id))} onClick={() => setSelectedExcluded(false)}>Restore</Button>
            <Button variant="ghost" disabled={busy} onClick={() => setSelected(new Set())}>Clear selection</Button>
            <p className="muted">Year actions apply to selected books marked Read. Import saves all eligible rows.</p>
          </div>}
        </div>
        <div className="import-list" ref={list}>
          {groups.map(section => {
            const group = rows.filter(row => row.section === section)
            const common = group.every(row => row.status === group[0].status) ? group[0].status : ''
            return <section key={section}>
              <div className="group-heading"><div className="import-group-title"><SelectionCheckbox label={'Select section ' + section} ids={group.filter(row => !saved.includes(row.id)).map(row => row.id)} selected={selected} disabled={busy} toggle={toggleSelection} /><h3>{section}</h3></div><NativeSelect aria-label={'Status for section ' + section} disabled={busy} value={common} onChange={e => {
                const status = e.target.value as Status | ''
                setRows(current => current.map(row => row.section === section && !saved.includes(row.id) ? { ...row, status } : row))
              }}><NativeSelectOption value="">Choose section status</NativeSelectOption>{Object.entries(statuses).map(([key, label]) => <NativeSelectOption value={key} key={key}>{label}</NativeSelectOption>)}</NativeSelect></div>
              {group.map(row => {
                const complete = saved.includes(row.id)
                const dupe = duplicateIds.has(row.id)
                const skipped = excluded.has(row.id)
                const rowIssues = issues.get(row.id) ?? []
                return <div className="import-row" key={row.id}>
                  <div className="import-row-select"><SelectionCheckbox label={'Select ' + (row.title || 'untitled book')} ids={[row.id]} selected={selected} disabled={busy || complete} toggle={toggleSelection} /></div>
                  <FormField label="Title">{id => <Input id={id} aria-invalid={rowIssues.includes('Enter a title.')} value={row.title} disabled={busy || complete} onChange={e => patch(row.id, { title: e.target.value })} />}</FormField>
                  <FormField label="Authors">{id => <Input id={id} value={row.authors} disabled={busy || complete} onChange={e => patch(row.id, { authors: e.target.value })} />}</FormField>
                  <FormField label="Status">{id => <NativeSelect id={id} className="w-full" aria-invalid={rowIssues.includes('Choose a reading status.')} value={row.status} disabled={busy || complete} onChange={e => patch(row.id, { status: e.target.value as Status | '' })}><NativeSelectOption value="">Choose status</NativeSelectOption>{Object.entries(statuses).map(([key, label]) => <NativeSelectOption value={key} key={key}>{label}</NativeSelectOption>)}</NativeSelect>}</FormField>
                  <FormField label="Year">{id => <Input id={id} aria-invalid={rowIssues.includes('Enter a completion year from 1 to 9999.')} type="number" min="1" max="9999" value={row.year} disabled={busy || complete || row.status !== 'finished'} onChange={e => patch(row.id, { year: e.target.value, date: '' })} />}</FormField>
                  {rowIssues.length > 0 && <p className="import-row-issues error">{rowIssues.join(' ')}</p>}
                  <div className="review-note"><span>{complete ? 'Imported' : skipped ? 'Excluded from import' : dupe ? 'Potential duplicate · skipped' : review[row.id]?.message ?? 'Metadata pending'}{review[row.id]?.book && !dupe && !skipped && !complete && ' · ' + review[row.id].book?.title}</span>
                    {!complete && !dupe && !skipped && <Button variant="ghost" disabled={busy} onClick={() => { setSelection(row); setQuery([row.title, importValues(row).book.authors[0]].filter(Boolean).join(' ')) }}>Review match</Button>}</div>
                </div>
              })}
            </section>
          })}
        </div>
        <div className="import-footer">
          {progress && <div className="progress">
            <div role="status">
              <p>{paused ? 'Import paused' : progress.label} · {progress.done} of {progress.total} {progress.label === 'Saving books' ? 'processed' : 'checked'}</p>
              <p className="muted">{progress.title}</p>
            </div>
            <Progress label={progress.label} value={progress.done} max={progress.total} />
          </div>}
          {!progress && matchSummary && <p className="muted" role="status">{matchSummary}</p>}
          <p id={feedbackId} role="status" className={blocked.length && !busy ? 'error' : 'muted'}>
            {importReason || (matchSummary ? '' : 'Import checks Open Library for covers and book details. You can also match and review details before importing.')}
          </p>
          {!busy && blocked.length > 0 && <Button variant="ghost" className="import-review-button" onClick={() => {
            list.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
          }}>Go to first issue</Button>}
          {error && <p className="error preserve-lines" role="alert">{error}</p>}
          {result && <p role="status">{result}</p>}
          <div className="actions import-actions">
            {busy ? <Button variant="outline" onClick={background}>Run in background</Button> :
              <Button variant="outline" onClick={() => { setRows([]); setError(''); setResult(''); setMatchSummary('') }}>Change source</Button>}
            {progress?.canPause && <Button variant="outline" onClick={togglePause}>{paused ? 'Resume' : 'Pause'}</Button>}
            {progress?.canStop ? <Button variant="outline" onClick={() => { controller.current?.abort(); resume() }}>Skip remaining lookups</Button> :
              <Button variant="outline" disabled={busy || !matchable.length} onClick={() => void matchAll()}>Match metadata</Button>}
            <Button aria-describedby={feedbackId} disabled={!!importReason} onClick={save}>Import {candidates.length ? candidates.length + ' ' : ''}{candidates.length === 1 ? 'book' : 'books'}</Button>
          </div>
        </div>
      </>}
      {!rows.length && error && <p className="error preserve-lines" role="alert">{error}</p>}
    </>}
  </Modal>
}
