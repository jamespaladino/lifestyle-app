import { CircleAlert, CircleCheck, CircleHelp } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Tabs } from 'radix-ui'
import { createSyncHistory, needsSyncReview, type SyncResult } from '../book-sync-history'
import type { Entry, Metadata } from '../library'
import { bookDetails, fillBookMetadata, matchBookMetadata, type Result } from '../open-library'
import { errorMessage, SearchResults } from './book-forms'
import { Button, Modal } from './ui'
import { Progress, type JobStatus } from './progress'
import { useJobPause } from './use-job-pause'
import { Trace, TraceDescription, TraceIcon, TraceLine, TraceTitle } from './trace'

const resultLabels: Record<SyncResult, string> = {
  updated: 'Details added', 'no-details': 'No additional details found',
  review: '', unmatched: 'No match found',
}

type ResultRow = { entry: Entry; message: string; review?: boolean; error?: boolean; retry?: boolean }

export function EnrichBooks({ entries, account, save, open, background, close, report, onHistoryChange, initialReview }: {
  entries: Entry[]
  account: string
  initialReview?: Entry
  save: (entry: Entry, book: Metadata) => Promise<Metadata>
  open: boolean; background?: () => void; close: () => void; report?: (status: JobStatus | null) => void; onHistoryChange: () => void
}) {
  const { paused, togglePause, waitUntilResumed, resume } = useJobPause()
  const [busy, setBusy] = useState(false)
  const [history] = useState(() => createSyncHistory(account))
  const [results, setResults] = useState<ResultRow[]>(() => history.load(entries).map(({ entry, result }) => ({
    entry, message: resultLabels[result], review: needsSyncReview(result),
  })))
  const [outcome, setOutcome] = useState<'complete' | 'interrupted' | 'stopped' | null>(null)
  const [stopping, setStopping] = useState(false)
  const [current, setCurrent] = useState('')
  const [review, setReview] = useState<Entry | null>(initialReview ?? null)
  const [query, setQuery] = useState(initialReview?.book.title ?? '')
  const [reviewError, setReviewError] = useState('')
  const [resultTab, setResultTab] = useState<string | null>(null)
  const controller = useRef<AbortController | null>(null)
  const stopSync = useCallback(() => {
    setStopping(true)
    controller.current?.abort()
    resume()
  }, [resume])
  const needsReview = results.filter(row => row.review)
  const completed = results.filter(row => !row.review)
  const showResults = !review && results.length > 0
  const pendingCount = entries.length - results.filter(row => !row.retry).length
  const syncBusy = busy && !review
  const canControl = syncBusy && !stopping
  const summary = outcome ? (outcome === 'stopped' ? 'Sync stopped. '
    : outcome === 'interrupted' ? 'Sync interrupted by an Open Library error. ' : '') +
    results.length + ' of ' + entries.length + ' checked · ' +
    completed.filter(row => row.message === 'Details added').length + ' updated.' : ''
  useEffect(() => () => controller.current?.abort(), [])
  useEffect(() => {
    if (!report) return
    if (syncBusy || summary) report({
      label: stopping ? 'Stopping book sync' : syncBusy ? (paused ? 'Book sync paused' : 'Syncing book details')
        : outcome === 'stopped' ? 'Book sync stopped' : outcome === 'interrupted' ? 'Book sync interrupted' : 'Book sync complete',
      done: results.length, total: entries.length, running: syncBusy, paused,
      currentTitle: syncBusy && !paused && !stopping ? current : undefined,
      message: syncBusy ? undefined : summary,
    })
    else report(null)
  }, [syncBusy, summary, current, results.length, entries.length, outcome, stopping, report, paused])

  function record(entry: Entry, message: string, review = false, error = false, retry = false) {
    setResults(rows => [...rows.filter(row => row.entry.id !== entry.id), { entry, message, review, error, retry }])
  }

  function remember(entry: Entry, result: SyncResult, book?: Metadata) {
    history.record(entry, result, book)
    onHistoryChange()
    record(entry, resultLabels[result], needsSyncReview(result))
  }

  async function lookup(recheck = false) {
    const abort = new AbortController()
    controller.current = abort
    setBusy(true)
    const retained = recheck ? [] : results.filter(row => !row.retry)
    const checkedIds = new Set(retained.map(row => row.entry.id))
    const pending = entries.filter(entry => !checkedIds.has(entry.id))
    setResults(retained)
    setOutcome(null)
    let checked = retained.length
    let unavailable = false
    for (const entry of pending) {
      await waitUntilResumed()
      if (abort.signal.aborted) break
      setCurrent(entry.book.title)
      let lookupFailed = true
      try {
        const result = await matchBookMetadata(entry.book, abort.signal)
        abort.signal.throwIfAborted()
        lookupFailed = false
        if (result.book) {
          const book = fillBookMetadata(entry.book, result.book)
          const hasChanges = (Object.keys(book) as (keyof Metadata)[]).some(key => book[key] !== entry.book[key])
          if (hasChanges) {
            const saved = await save(entry, book)
            remember(entry, 'updated', saved)
          } else {
            remember(entry, 'no-details')
          }
        } else {
          remember(entry, result.message === 'Review suggested' ? 'review' : 'unmatched')
        }
      } catch (error) {
        if (abort.signal.aborted) break
        record(entry, errorMessage(error), true, true, lookupFailed)
        unavailable = lookupFailed
      }
      checked++
      if (unavailable) break
      if (checked < entries.length) await new Promise(resolve => setTimeout(resolve, 1000))
    }
    resume()
    setCurrent('')
    setOutcome(abort.signal.aborted ? 'stopped' : unavailable ? 'interrupted' : 'complete')
    setStopping(false)
    setBusy(false)
  }

  function closeReview() {
    if (initialReview) close()
    else setReview(null)
  }

  async function choose(result: Result) {
    if (!review || busy) return
    const abort = new AbortController()
    controller.current = abort
    setBusy(true)
    setReviewError('')
    try {
      const found = await bookDetails(result, abort.signal).catch(() => result.book)
      abort.signal.throwIfAborted()
      const saved = await save(review, fillBookMetadata(review.book, found))
      remember(review, 'updated', saved)
      closeReview()
    } catch (error) {
      if (!abort.signal.aborted) setReviewError(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  function renderResult({ entry, message, review: canReview, error }: ResultRow) {
    const Icon = error ? CircleAlert : canReview ? CircleHelp : CircleCheck
    return <div className="sync-trace-result" role="listitem" key={entry.id}>
      <TraceLine status={error ? 'error' : undefined}>
        <TraceIcon><Icon size={16} /></TraceIcon><TraceTitle>{entry.book.title}</TraceTitle>{canReview && message && <TraceDescription>{message}</TraceDescription>}
      </TraceLine>
      {canReview && <Button variant="ghost" disabled={busy} onClick={() => { setReviewError(''); setReview(entry); setQuery(entry.book.title) }}>Review</Button>}
    </div>
  }

  return <Modal className="book-sync-modal" open={open} title={review ? 'Review book match' : 'Sync book details'}
    description={review ? review.book.title : 'Look up ' + entries.length + (entries.length === 1 ? ' book' : ' books') + ' in Open Library and fill in missing metadata.'}
    close={() => { if (busy) background?.(); else if (review) closeReview(); else close() }}>
    <div className={'book-sync-body' + (showResults ? ' with-results' : review ? ' reviewing' : '')}>
      {review && <>
        <input type="search" aria-label="Search Open Library" value={query} readOnly={busy} onChange={event => setQuery(event.target.value)} />
        <fieldset className="review-match-results" disabled={busy} aria-label="Search results" aria-busy={busy}>
          <SearchResults query={query} select={choose} />
        </fieldset>
      </>}
      {syncBusy && <div className="progress">
        <Progress label="Book details sync progress" value={results.length} max={entries.length} />
        <p className="muted">{paused ? 'Paused · ' : ''}{results.length} of {entries.length} checked</p>
      </div>}
      {showResults && <Tabs.Root className="sync-result-tabs"
        value={resultTab ?? (needsReview.length ? 'review' : 'completed')} onValueChange={setResultTab}>
        <Tabs.List aria-label="Book sync results" className="sync-result-tab-list">
          <Tabs.Trigger value="review">Needs review <span>{needsReview.length}</span></Tabs.Trigger>
          <Tabs.Trigger value="completed">Completed <span>{completed.length}</span></Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="review" className="sync-result-panel">
          {needsReview.length > 0
            ? <Trace className="sync-trace" role="list" aria-label="Books that need review">{needsReview.map(renderResult)}</Trace>
            : <p className="muted sync-results-empty">No books need review.</p>}
        </Tabs.Content>
        <Tabs.Content value="completed" className="sync-result-panel">
          {completed.length > 0
            ? <Trace className="sync-trace" role="list" aria-label="Completed books">{completed.map(renderResult)}</Trace>
            : <p className="muted sync-results-empty">No books completed yet.</p>}
        </Tabs.Content>
      </Tabs.Root>}
    </div>
    <div className="actions book-sync-actions">
      {!busy && !review && (summary || results.length > 0) && <p className="book-sync-summary muted" role="status">
        {summary || `${results.length} previously checked · ${pendingCount} left to sync.`}
      </p>}
      {review ? <>
        {busy && <p className="book-sync-summary muted" role="status">Saving match…</p>}
        {reviewError && <p className="book-sync-summary error" role="alert">{reviewError}</p>}
        <Button disabled={busy} onClick={closeReview}>{initialReview ? 'Cancel' : 'Back to results'}</Button>
      </> : syncBusy ? <>
        <Button onClick={background}>Run in background</Button>
        {canControl && <><Button onClick={togglePause}>{paused ? 'Resume sync' : 'Pause sync'}</Button>
          <Button className="danger-text" onClick={stopSync}>Stop sync</Button></>}
      </> : <>
        {!summary && !results.length && <Button onClick={close}>Cancel</Button>}
        {(!summary || outcome === 'interrupted') && pendingCount > 0 &&
          <Button variant="primary" onClick={() => void lookup()}>{results.length ? 'Resume sync' : 'Sync book details'}</Button>}
        {!summary && pendingCount === 0 && <Button onClick={() => void lookup(true)}>Check again</Button>}
        {(summary || results.length > 0) && <Button onClick={close}>Done</Button>}
      </>}
    </div>
  </Modal>
}
