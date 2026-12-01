import { CircleAlert, CircleCheck, CircleHelp, Search, X } from 'lucide-react'
import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { createSyncHistory, needsSyncReview, type SyncResult } from '../book-sync-history'
import type { Entry, Metadata } from '../library'
import { bookDetails, fillBookMetadata, matchBookMetadata, type Result } from '../open-library'
import { errorMessage, SearchResults } from './book-forms'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { BlankState, Modal } from './common'
import { Progress, type JobStatus } from './progress'
import { useJobPause } from './use-job-pause'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemSeparator, ItemTitle } from '@/components/ui/item'

const resultLabels: Record<SyncResult, string> = {
  updated: 'Details added', 'no-details': 'No additional details found',
  review: '', unmatched: 'No match found',
}

type ResultRow = { entry: Entry; message: string; review?: boolean; error?: boolean; retry?: boolean }

export function EnrichBooks({ entries, account, save, open, background, close, report, onHistoryChange }: {
  entries: Entry[]
  account: string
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
  const [review, setReview] = useState<Entry | null>(null)
  const [query, setQuery] = useState('')
  const searchInput = useRef<HTMLInputElement>(null)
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
    setReview(null)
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

  function renderResult({ entry, message, review: canReview, error }: ResultRow, index: number) {
    const Icon = error ? CircleAlert : canReview ? CircleHelp : CircleCheck
    return <Fragment key={entry.id}>
      {index > 0 && <ItemSeparator className="my-0" />}
      <Item size="sm" role="listitem" className="px-1">
        <ItemMedia variant="icon" className={error ? 'text-destructive' : canReview ? 'text-muted-foreground' : 'text-primary'}><Icon /></ItemMedia>
        <ItemContent>
          <ItemTitle className={error ? 'text-destructive' : undefined}>{entry.book.title}</ItemTitle>
          {(canReview || error) && message && <ItemDescription>{message}</ItemDescription>}
        </ItemContent>
        {canReview && <ItemActions><Button variant="outline" size="sm" disabled={busy}
          onClick={() => { setReviewError(''); setReview(entry); setQuery(entry.book.title) }}>Review</Button></ItemActions>}
      </Item>
    </Fragment>
  }

  const footer =
    <div className="flex w-full flex-wrap items-center justify-end gap-2">
      {!busy && !review && (summary || results.length > 0) && <p className="book-sync-summary muted" role="status">
        {summary || `${results.length} previously checked · ${pendingCount} left to sync.`}
      </p>}
      {review ? <>
        {busy && <p className="book-sync-summary muted" role="status">Saving match…</p>}
        {reviewError && <p className="book-sync-summary error" role="alert">{reviewError}</p>}
        <Button variant="outline" disabled={busy} onClick={closeReview}>Back to results</Button>
      </> : syncBusy ? <>
        <Button variant="outline" onClick={background}>Run in background</Button>
        {canControl && <><Button variant="outline" onClick={togglePause}>{paused ? 'Resume sync' : 'Pause sync'}</Button>
          <Button variant="destructive" onClick={stopSync}>Stop sync</Button></>}
      </> : <>
        {!summary && !results.length && <Button variant="outline" onClick={close}>Cancel</Button>}
        {(!summary || outcome === 'interrupted') && pendingCount > 0 &&
          <Button onClick={() => void lookup()}>{results.length ? 'Resume sync' : 'Sync book details'}</Button>}
        {!summary && pendingCount === 0 && <Button variant="outline" onClick={() => void lookup(true)}>Check again</Button>}
        {(summary || results.length > 0) && <Button variant="outline" onClick={close}>Done</Button>}
      </>}
    </div>

  return <Modal className="h-[min(36rem,90dvh)]" open={open} title={review ? 'Review book match' : 'Sync book details'}
    description={review ? review.book.title : 'Look up ' + entries.length + (entries.length === 1 ? ' book' : ' books') + ' in Open Library and fill in missing metadata.'}
    close={() => { if (busy) background?.(); else if (review) closeReview(); else close() }} footer={footer}>
    <div className={'book-sync-body' + (showResults ? ' with-results' : review ? ' reviewing' : '')}>
      {review && <>
        <InputGroup className="shrink-0">
          <InputGroupAddon><Search aria-hidden="true" /></InputGroupAddon>
          <InputGroupInput ref={searchInput} role="searchbox" aria-label="Search Open Library"
            value={query} readOnly={busy} onChange={event => setQuery(event.target.value)} />
          {query && <InputGroupAddon align="inline-end">
            <InputGroupButton size="icon-xs" aria-label="Clear search" disabled={busy} onClick={() => {
              setQuery('')
              searchInput.current?.focus()
            }}><X aria-hidden="true" /></InputGroupButton>
          </InputGroupAddon>}
        </InputGroup>
        <fieldset className="review-match-results" disabled={busy} aria-label="Search results" aria-busy={busy}>
          <SearchResults query={query} select={choose} />
        </fieldset>
      </>}
      {syncBusy && <div className="progress">
        <Progress label="Book details sync progress" value={results.length} max={entries.length} />
        <p className="muted">{paused ? 'Paused · ' : ''}{results.length} of {entries.length} checked</p>
      </div>}
      {showResults && <Tabs className="sync-result-tabs"
        value={resultTab ?? (needsReview.length ? 'review' : 'completed')} onValueChange={setResultTab}>
        <TabsList variant="line" aria-label="Book sync results" className="shrink-0">
          <TabsTrigger value="review">Needs review <Badge variant="secondary" className="tabular-nums">{needsReview.length}</Badge></TabsTrigger>
          <TabsTrigger value="completed">Completed <Badge variant="secondary" className="tabular-nums">{completed.length}</Badge></TabsTrigger>
        </TabsList>
        <TabsContent value="review" className="sync-result-panel">
          {needsReview.length > 0
            ? <ItemGroup className="gap-0" aria-label="Books that need review">{needsReview.map(renderResult)}</ItemGroup>
            : <BlankState className="h-full" title="No books need review." />}
        </TabsContent>
        <TabsContent value="completed" className="sync-result-panel">
          {completed.length > 0
            ? <ItemGroup className="gap-0" aria-label="Completed books">{completed.map(renderResult)}</ItemGroup>
            : <BlankState className="h-full" title="No books completed yet." />}
        </TabsContent>
      </Tabs>}
    </div>
  </Modal>
}
