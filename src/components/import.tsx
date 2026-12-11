// Import library: a full-page flow in four steps (add books, review, confirm, import).
// The page stays mounted while an import runs, so leaving it doesn't stop the job.
import { BookOpen, Check, CircleAlert, CircleHelp, FileText, ArrowDownToLine, Library, Paperclip, Pen, RotateCw, Search, SearchX, X } from 'lucide-react'
import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react'
import { duplicate, statuses, type Entry, type Metadata, type Reading, type Status } from '../library'
import { importIssues, importValues, parseMarkdown, type ImportRow } from '../markdown'
import { bookDetails, matchBookMetadata, type Result } from '../open-library'
import { errorMessage, SearchResults } from './book-forms'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput, InputGroupTextarea } from '@/components/ui/input-group'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Cover, Modal, SelectionCheckbox } from './common'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '@/components/ui/item'
import { Progress, type JobStatus } from './progress'
import { useJobPause } from './use-job-pause'
import { newId } from '../lib/id'

type Review = { book?: Metadata; message: string }
type ImportProgress = { label: string; title: string; done: number; total: number; canStop?: boolean; canPause?: boolean }
type Step = 'source' | 'match' | 'review' | 'confirm' | 'import'
type Attachment = {
  id: string; name: string; status: 'reading' | 'done' | 'error'; message?: string; text: string; count: number
}
const steps: { id: Step; label: string }[] = [
  { id: 'source', label: 'Add books' }, { id: 'match', label: 'Match' }, { id: 'review', label: 'Review' }, { id: 'confirm', label: 'Confirm' }, { id: 'import', label: 'Import' },
]
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
// A matched book takes Open Library's details, title and authors included, so rough titles (say, from a
// imported file) are corrected. A book kept as entered stays exactly as typed.
const matchedBook = (original: Metadata, match?: Metadata): Metadata => match
  ? { ...original, ...match, title: match.title || original.title, authors: match.authors.length ? match.authors : original.authors }
  : original
// Books that never got an answer (not checked yet, edited since, or Open Library was unavailable).
const retryableMessages = new Set<string | undefined>([undefined, 'Metadata pending', 'Metadata unavailable'])
const plural = (count: number, word: string) => count + ' ' + word + (count === 1 ? '' : 's')

// Text with no Markdown list in it (a PDF, a plain text file, a pasted column of titles) is read one book
// per line. Paragraphs and page numbers are skipped; anything else extra can be excluded in Review.
function asList(text: string) {
  if (parseMarkdown(text).length) return text
  return text.split(/\r?\n/).map(line => line.trim()).filter(line => /\p{L}/u.test(line) && line.length <= 160 && !/^#/.test(line))
    .map(line => '- ' + line).join('\n')
}

// A file's text. PDFs are read on this device, one line per line of text on the page.
async function fileText(file: File) {
  if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) return file.text()
  const [pdfjs, { default: workerSrc }] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')])
  pdfjs.GlobalWorkerOptions.workerSrc = workerSrc
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) })
  const pdf = await task.promise
  try {
    const pages: string[] = []
    for (let number = 1; number <= pdf.numPages; number++) {
      const { items } = await (await pdf.getPage(number)).getTextContent()
      let text = '', lastY: number | undefined
      for (const item of items) {
        if (!('str' in item)) continue
        const y = item.transform[5]
        if (lastY !== undefined && Math.abs(y - lastY) > 2 && !text.endsWith('\n')) text += '\n'
        text += item.str + (item.hasEOL ? '\n' : '')
        lastY = y
      }
      pages.push(text)
    }
    return pages.join('\n')
  } finally { await task.destroy() }
}

function Stepper({ current }: { current: Step }) {
  const index = steps.findIndex(step => step.id === current)
  return <ol className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm" aria-label="Import steps">
    {steps.map((step, i) => <Fragment key={step.id}>
      {i > 0 && <li aria-hidden="true" className="h-px w-6 bg-border sm:w-10" />}
      <li className={'flex items-center gap-2 ' + (i === index ? 'font-medium text-foreground' : 'text-muted-foreground')}
        aria-current={i === index ? 'step' : undefined}>
        <span className={'grid size-6 place-items-center rounded-full border text-xs tabular-nums ' +
          (i < index ? 'border-primary bg-primary text-primary-foreground' : i === index ? 'border-primary text-foreground' : '')}>
          {i < index ? <Check className="size-3.5" /> : i + 1}
        </span>
        {step.label}
      </li>
    </Fragment>)}
  </ol>
}

export function ImportBooks({ entries, add, close, report, done, finished }: {
  entries: Entry[]; add: (book: Metadata, reading: Reading) => Promise<unknown>
  close: () => void; report: (status: JobStatus | null) => void; done: () => void
  // Called once an import has run, with how many books were added and how many failed.
  finished: (imported: number, failed: number) => void
}) {
  const [step, setStep] = useState<Step>('source')
  const [source, setSource] = useState('')
  const [rows, setRows] = useState<ImportRow[]>([])
  const [review, setReview] = useState<Record<number, Review>>({})
  const [selection, setSelection] = useState<ImportRow | null>(null)
  const [query, setQuery] = useState('')
  const [progress, setProgress] = useState<ImportProgress | null>(null)
  const { paused, togglePause, waitUntilResumed, resume } = useJobPause()
  const [matchSummary, setMatchSummary] = useState('')
  const [error, setError] = useState('')
  const [failures, setFailures] = useState<string[]>([])
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const attachInput = useRef<HTMLInputElement>(null)
  const listId = useId()
  const reading = attachments.some(item => item.status === 'reading')
  const [result, setResult] = useState('')
  const [saved, setSaved] = useState<number[]>([])
  const [selected, setSelected] = useState(() => new Set<number>())
  const [excluded, setExcluded] = useState(() => new Set<number>())
  const [bulkYear, setBulkYear] = useState('')
  const top = useRef<HTMLDivElement>(null)
  const controller = useRef<AbortController | null>(null)
  const disposed = useRef(false)
  const autoMatched = useRef(false)
  useEffect(() => {
    disposed.current = false
    return () => {
      disposed.current = true
      controller.current?.abort()
    }
  }, [])
  useEffect(() => { top.current?.scrollIntoView({ block: 'start' }) }, [step])

  // Markdown, text and PDF files are read as lists. Each attachment keeps its own result, so removing one removes its books.
  async function addAttachments(files: File[]) {
    if (attachInput.current) attachInput.current.value = ''
    if (!files.length) return
    setError('')
    const added: Attachment[] = files.map(file => ({ id: newId(), name: file.name, status: 'reading', text: '', count: 0 }))
    setAttachments(current => [...current, ...added])
    const update = (id: string, patch: Partial<Attachment>) =>
      setAttachments(current => current.map(item => item.id === id ? { ...item, ...patch } : item))
    for (const [index, item] of added.entries()) {
      try {
        const text = asList((await fileText(files[index])).trim())
        const count = parseMarkdown(text).length
        update(item.id, count ? { status: 'done', text, count } : { status: 'error', message: 'No books found. Use one book per line or a list.' })
      } catch (cause) { update(item.id, { status: 'error', message: 'Could not read the file. ' + errorMessage(cause) }) }
    }
  }

  const removeAttachment = (id: string) => setAttachments(current => current.filter(entry => entry.id !== id))

  // Everything added so far as one list: files first, then pasted text.
  function combinedSource() {
    return [...attachments.filter(item => item.status === 'done').map(item => item.text), asList(source.trim())].filter(Boolean).join('\n\n')
  }

  useEffect(() => {
    if (progress) report({
      ...progress, label: paused ? 'Import paused' : progress.label, running: true, paused,
      message: paused ? undefined : progress.title,
      togglePause: progress.canPause ? togglePause : undefined,
    })
    else if (result) report({
      label: failures.length ? 'Import finished with issues' : 'Import complete',
      done: saved.length, total: saved.length, running: false, message: result,
    })
    else report(null)
  }, [progress, result, saved.length, failures.length, report, paused, togglePause])

  const groups = [...new Set(rows.map(row => row.section))]
  const books = useMemo(() => new Map(rows.map(row => {
    const { book } = importValues(row)
    return [row.id, matchedBook(book, review[row.id]?.book)]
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
  const retryable = matchable.filter(row => retryableMessages.has(review[row.id]?.message))
  const matchedCount = candidates.filter(row => review[row.id]?.book).length
  // Match automatically when the Match step opens; stopping keeps what was found.
  useEffect(() => {
    if (step !== 'match' || autoMatched.current || busy || !rows.length) return
    autoMatched.current = true
    void matchAll(true).finally(resume)
  }, [step, rows, busy])
  // Every book starts without a status, so this is guidance rather than an error.
  const missingStatus = blocked.filter(row => !row.status).length
  const reviewReason = missingStatus
    ? 'Choose a status for ' + plural(missingStatus, 'book') + ' to continue. A section status sets a whole group at once.'
    : blocked.length ? 'Fix the completion year for ' + plural(blocked.length, 'book') + ' to continue.'
    : candidates.length === 0 ? 'Nothing is eligible to import. Check excluded rows and duplicates.' : ''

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

  function startReview() {
    const parsed = parseMarkdown(combinedSource())
    if (!parsed.length) { setError('No books found. Use a numbered or bulleted list, one book per line.'); return }
    setError('')
    setRows(parsed)
    setReview({})
    setSaved([])
    setSelected(new Set())
    setExcluded(new Set())
    setBulkYear('')
    setResult('')
    setFailures([])
    setMatchSummary('')
    autoMatched.current = false
    setStep('match')
  }

  function patch(id: number, update: Partial<ImportRow>) {
    setRows(current => current.map(row => row.id === id ? { ...row, ...update } : row))
    if ('title' in update || 'authors' in update) {
      setReview(current => ({ ...current, [id]: { message: 'Metadata pending' } }))
    }
  }

  async function matchAll(automatic = false) {
    const outcomes = { ...review }
    const pending = automatic ? matchable.filter(row => retryableMessages.has(review[row.id]?.message)) : matchable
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
    const ending = abort.signal.aborted ? 'Matching stopped.' : unavailable ? 'Open Library is unavailable.' : 'Matching complete.'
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

  async function runImport() {
    if (reviewReason) return
    setStep('import')
    const batch = candidates
    let count = 0
    const failed: string[] = []
    setError('')
    setFailures([])
    const outcomes = review
    setProgress({ label: 'Saving books', title: batch[0].title, done: 0, total: batch.length, canPause: true })
    for (const [i, row] of batch.entries()) {
      await waitUntilResumed()
      if (disposed.current) return
      try {
        const book = matchedBook(importValues(row).book, outcomes[row.id]?.book)
        setProgress({ label: 'Saving books', title: row.title, done: i, total: batch.length, canPause: true })
        await add(book, importValues(row).reading)
        setSaved(current => [...current, row.id])
        count++
      } catch (cause) { failed.push(row.title + ' — ' + errorMessage(cause)) }
      setProgress(current => current && { ...current, done: i + 1 })
    }
    resume()
    setProgress(null)
    setResult(plural(count, 'book') + ' imported.')
    setFailures(failed)
    finished(count, failed.length)
  }

  function restart() {
    setStep('source'); setSource(''); attachments.forEach(item => removeAttachment(item.id)); setRows([]); setResult(''); setFailures([]); setMatchSummary(''); setError('')
  }

  // Confirm-step summary: what will be imported, by status, and what is left out.
  const byStatus = (Object.keys(statuses) as Status[]).map(status => ({ status, count: candidates.filter(row => row.status === status).length }))
    .filter(item => item.count)
  const finishedImport = step === 'import' && !busy && !!result

  const actions = step === 'source' ? <>
    <Button variant="ghost" onClick={close}>Cancel</Button>
    <Button disabled={reading || (!source.trim() && !attachments.some(item => item.status === 'done'))} onClick={startReview}>Continue</Button>
  </> : step === 'match' ? <>
    <Button variant="outline" disabled={busy} onClick={() => { setStep('source'); setMatchSummary('') }}>Back</Button>
    <div className="flex flex-wrap items-center gap-2">
      {progress?.canPause && <Button variant="outline" onClick={togglePause}>{paused ? 'Resume' : 'Pause'}</Button>}
      {progress?.canStop ? <Button variant="outline" onClick={() => { controller.current?.abort(); resume() }}>Stop matching</Button>
        : retryable.length > 0 && <Button variant="outline" onClick={() => void matchAll()}><RotateCw /> Try again for {plural(retryable.length, 'book')}</Button>}
      <Button disabled={busy} onClick={() => setStep('review')}>Continue</Button>
    </div>
  </> : step === 'review' ? <>
    <Button variant="outline" disabled={busy} onClick={() => setStep('match')}>Back</Button>
    <Button disabled={busy || !!reviewReason} onClick={() => setStep('confirm')}>Continue</Button>
  </> : step === 'confirm' ? <>
    <Button variant="outline" onClick={() => setStep('review')}>Back</Button>
    <Button disabled={!!reviewReason} onClick={() => void runImport()}><ArrowDownToLine /> Import {plural(candidates.length, 'book')}</Button>
  </> : finishedImport ? <>
    <Button variant="outline" onClick={restart}>Import more</Button>
    <Button onClick={done}><Library /> View library</Button>
  </> : <>
    <Button variant="ghost" asChild><a href="#all">Keep browsing</a></Button>
    {progress?.canPause && <Button variant="outline" onClick={togglePause}>{paused ? 'Resume' : 'Pause'}</Button>}
  </>

  return <div className="import-page mx-auto flex w-full max-w-5xl flex-col max-md:pt-12" ref={top}>
    {/* On phones the buttons sit in a bar fixed to the top, like the add highlight page; larger screens keep them at the bottom. */}
    {/* The back or cancel button sits on the left, the title in the middle and the next step on the right. */}
    <div className="fixed inset-x-0 top-0 z-10 grid grid-cols-[1fr_auto_1fr] items-center gap-2 border-b bg-background/95 px-4 pt-[max(.5rem,env(safe-area-inset-top))] pb-2 backdrop-blur md:hidden
      [&>*]:row-start-1 [&>:nth-child(2)]:col-start-1 [&>:nth-child(2)]:justify-self-start [&>:nth-child(3)]:col-start-3 [&>:nth-child(3)]:justify-self-end">
      <span aria-hidden="true" className="col-start-2 font-serif text-lg font-normal leading-tight">Import</span>
      {actions}
    </div>
    {/* On phones the bar above carries the title. */}
    <header className="page-heading max-md:sr-only">
      <div><h1>Import library</h1><p>Bring in your reading history, check it, then add it to your library.</p></div>
    </header>
    <div className="mb-8 md:-mt-2"><Stepper current={step} /></div>

    <div className="flex-1 pb-6">
      {step === 'source' && <div className="grid gap-6">
        <Field>
          {/* The placeholder shows the format; the label stays for screen readers. */}
          <FieldLabel htmlFor={listId} className="sr-only">Your books</FieldLabel>
          <input ref={attachInput} type="file" multiple className="sr-only" tabIndex={-1} aria-label="Files"
            accept=".md,.markdown,.txt,.pdf,text/markdown,text/plain,application/pdf" onChange={event => void addAttachments([...(event.target.files ?? [])])} />
          <InputGroup>
            {/* Attachments sit inside the box, above the pasted text, like files attached to a message. */}
            {attachments.length > 0 && <InputGroupAddon align="block-start" className="cursor-default pb-0 font-normal text-foreground select-auto">
              <ul className="grid w-full gap-2 sm:grid-cols-2" aria-label="Attached files">
                {attachments.map(item => <li key={item.id}>
                  <Item variant="outline" size="xs" className={'bg-background ' + (item.status === 'error' ? 'border-destructive/40' : '')}>
                    <ItemMedia className="size-10 shrink-0 rounded-md bg-muted">
                      <FileText className="m-auto size-4 text-muted-foreground" />
                    </ItemMedia>
                    <ItemContent className="min-w-0">
                      <ItemTitle className="w-full truncate">{item.name}</ItemTitle>
                      <ItemDescription className={'flex items-center gap-1.5 ' + (item.status === 'error' ? 'text-destructive' : '')} role="status">
                        {item.status === 'reading' ? <><Spinner className="size-3.5" /> Reading file…</>
                          : item.status === 'error' ? item.message : plural(item.count, 'book') + ' found'}
                      </ItemDescription>
                    </ItemContent>
                    <ItemActions>
                      <Button variant="ghost" size="icon-sm" aria-label={'Remove ' + item.name} disabled={item.status === 'reading'}
                        onClick={() => removeAttachment(item.id)}><X /></Button>
                    </ItemActions>
                  </Item>
                </li>)}
              </ul>
            </InputGroupAddon>}
            <InputGroupTextarea id={listId} className="min-h-40 font-mono text-sm" value={source} onChange={event => setSource(event.target.value)}
              placeholder={'## Read 2026\n- The Left Hand of Darkness — Ursula K. Le Guin\n\n## To read\n- Walden — Henry David Thoreau'} />
            <InputGroupAddon align="block-end" className="border-t">
              <InputGroupButton variant="outline" size="sm" onClick={() => attachInput.current?.click()}><Paperclip /> Add files</InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
        </Field>
        {error && <Alert variant="destructive"><CircleAlert /><AlertDescription>{error}</AlertDescription></Alert>}
      </div>}

      {step === 'match' && <div className="grid gap-4">
        {busy && progress ? <Card>
          <CardHeader>
            <CardTitle>{paused ? 'Paused' : 'Importing'}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-2" role="status">
            <Progress label="Matching progress" value={progress.done} max={progress.total} />
            <p className="text-sm text-muted-foreground tabular-nums">{progress.done} of {progress.total} checked</p>
          </CardContent>
        </Card> : duplicateIds.size > 0 && <p className="text-sm text-muted-foreground" role="status">
          {plural(duplicateIds.size, 'book') + ' already in your library will be skipped.'}
        </p>}
        {!busy && retryable.length > 0 && autoMatched.current && <Alert><CircleAlert /><AlertDescription>
          {plural(retryable.length, 'book')} {retryable.length === 1 ? "wasn't" : "weren't"} checked{matchSummary.startsWith('Open Library is unavailable') ? ' because Open Library didn’t respond' : ''}. Choose Try again, or continue without matching them.
        </AlertDescription></Alert>}
        <ItemGroup className="gap-2 has-data-[size=sm]:gap-2">
          {candidates.map(row => {
            const outcome = review[row.id]
            const entered = importValues(row).book
            const findMatch = () => { setSelection(row); setQuery([row.title, entered.authors[0]].filter(Boolean).join(' ')) }
            const book = outcome?.book
            const checking = busy && progress?.title === row.title && !outcome
            const state = book ? (outcome.message === 'Selected' ? 'Chosen by you' : 'Matched')
              : outcome?.message === 'Keep original' ? 'Kept'
                : outcome?.message === 'Review suggested' ? 'Needs a match'
                  : outcome?.message === 'No match found' ? 'No match found'
                    : outcome?.message === 'Metadata unavailable' ? "Couldn't check" : checking ? 'Matching…' : 'Waiting'
            const attention = !book && outcome && outcome.message !== 'Keep original'
            const shown = book ?? entered
            return <Item key={row.id} variant="outline" size="sm" className={attention ? 'border-destructive/40' : undefined}>
              <ItemMedia className="w-10 shrink-0 self-start [&_.cover-art]:hidden"><Cover book={shown} index={row.id} /></ItemMedia>
              <ItemContent className="min-w-0">
                <ItemTitle className="wrap-anywhere">{shown.title || 'Untitled'}</ItemTitle>
                <ItemDescription>{[shown.authors.join(', '), shown.publication_year].filter(Boolean).join(' · ') || 'No author'}</ItemDescription>
              </ItemContent>
              <ItemActions className="flex-wrap justify-end">
                <Badge variant={book ? 'secondary' : attention ? 'destructive' : 'outline'} className="gap-1">
                  {checking ? <Spinner className="size-3" /> : book ? <Check /> : outcome?.message === 'Review suggested' ? <CircleHelp />
                    : outcome?.message === 'No match found' ? <SearchX /> : outcome?.message === 'Keep original' ? <BookOpen /> : null}
                  {state}
                </Badge>
                {!book && outcome?.message !== 'Keep original' && <Button variant="ghost" size="sm" disabled={busy}
                  onClick={() => setReview(current => ({ ...current, [row.id]: { message: 'Keep original' } }))}>Keep</Button>}
                <Tooltip><TooltipTrigger asChild><Button variant="ghost" size="icon-sm" aria-label={(book ? 'Change match for ' : 'Find match for ') + row.title} disabled={busy} onClick={findMatch}><Pen /></Button></TooltipTrigger>
                  <TooltipContent>{book ? 'Change match' : 'Find match'}</TooltipContent></Tooltip>
              </ItemActions>
            </Item>
          })}
        </ItemGroup>
      </div>}

      {step === 'review' && <div className="grid gap-4">
        <p className="text-sm text-muted-foreground">
          {plural(rows.length, 'book')} found · {duplicateIds.size} already in your library · {excluded.size} excluded.
          Choose a status for each section, fix anything highlighted, and exclude books you don't want.
        </p>
        <div className="import-bulk mt-0">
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
            <p className="muted">Year actions apply to selected books marked Read.</p>
          </div>}
        </div>
        {progress && <div className="progress" role="status">
          <p>{paused ? 'Paused' : progress.label} · {progress.done} of {progress.total} checked</p>
          <p className="muted">{progress.title}</p>
          <Progress label={progress.label} value={progress.done} max={progress.total} />
        </div>}
        {!progress && matchSummary && <p className="text-sm text-muted-foreground" role="status">{matchSummary}</p>}
        {reviewReason && !busy && <Alert><CircleAlert /><AlertDescription>{reviewReason}</AlertDescription></Alert>}
        <div className="import-list mt-0">
          {groups.map(section => {
            const group = rows.filter(row => row.section === section)
            const common = group.every(row => row.status === group[0].status) ? group[0].status : ''
            return <section key={section}>
              <div className="group-heading"><div className="import-group-title"><SelectionCheckbox label={'Select section ' + section} ids={group.filter(row => !saved.includes(row.id)).map(row => row.id)} selected={selected} disabled={busy} toggle={toggleSelection} /><h3>{section}</h3></div><NativeSelect aria-label={'Status for section ' + section} disabled={busy} value={common} onChange={e => {
                const status = e.target.value as Status | ''
                setRows(current => current.map(row => row.section === section && !saved.includes(row.id) ? { ...row, status } : row))
              }}><NativeSelectOption value="">Choose section status</NativeSelectOption>{Object.entries(statuses).map(([key, label]) => <NativeSelectOption value={key} key={key}>{label}</NativeSelectOption>)}</NativeSelect></div>
              <ItemGroup className="gap-2 has-data-[size=sm]:gap-2">
                {group.map(row => {
                  const dupe = duplicateIds.has(row.id)
                  const skipped = excluded.has(row.id)
                  const rowIssues = issues.get(row.id) ?? []
                  const shown = review[row.id]?.book ?? importValues(row).book
                  const name = row.title || 'untitled book'
                  return <Item key={row.id} variant="outline" size="sm" className={dupe || skipped ? 'opacity-60' : undefined}>
                    <SelectionCheckbox label={'Select ' + name} ids={[row.id]} selected={selected} disabled={busy} toggle={toggleSelection} />
                    <ItemMedia className="w-10 shrink-0 self-start [&_.cover-art]:hidden"><Cover book={shown} index={row.id} /></ItemMedia>
                    <ItemContent className="min-w-0">
                      <ItemTitle className="wrap-anywhere">{shown.title || 'Untitled'}</ItemTitle>
                      <ItemDescription>{[shown.authors.join(', '), shown.publication_year].filter(Boolean).join(' · ') || 'No author'}</ItemDescription>
                    </ItemContent>
                    <ItemActions className="flex-wrap justify-end">
                      {dupe || skipped ? <Badge variant="outline">{skipped ? 'Excluded' : 'Already in your library'}</Badge> : <>
                        <NativeSelect size="sm" aria-label={'Status for ' + name} value={row.status} disabled={busy}
                          onChange={e => patch(row.id, { status: e.target.value as Status | '' })}>
                          <NativeSelectOption value="">Choose status</NativeSelectOption>
                          {Object.entries(statuses).map(([key, label]) => <NativeSelectOption value={key} key={key}>{label}</NativeSelectOption>)}
                        </NativeSelect>
                        {row.status === 'finished' && <Input className="h-8 w-20" aria-label={'Completion year for ' + name} placeholder="Year"
                          aria-invalid={rowIssues.includes('Enter a completion year from 1 to 9999.')} type="number" min="1" max="9999" value={row.year} disabled={busy}
                          onChange={e => patch(row.id, { year: e.target.value, date: '' })} />}
                      </>}
                    </ItemActions>
                  </Item>
                })}
              </ItemGroup>
            </section>
          })}
        </div>
      </div>}

      {step === 'confirm' && <div className="grid gap-6">
        <div className="grid gap-4 sm:grid-cols-3">
          <Card><CardHeader><CardDescription>Books to import</CardDescription>
            <CardTitle className="font-serif text-4xl font-normal tabular-nums">{candidates.length}</CardTitle></CardHeader></Card>
          <Card><CardHeader><CardDescription>Already in your library</CardDescription>
            <CardTitle className="font-serif text-4xl font-normal tabular-nums">{duplicateIds.size}</CardTitle></CardHeader></Card>
          <Card><CardHeader><CardDescription>Excluded</CardDescription>
            <CardTitle className="font-serif text-4xl font-normal tabular-nums">{excluded.size}</CardTitle></CardHeader></Card>
        </div>
        <Card>
          <CardHeader><CardTitle>By reading status</CardTitle>
            <CardDescription>Duplicates and excluded books are skipped. Nothing is saved until you choose Import.</CardDescription></CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {byStatus.map(({ status, count }) => <Badge key={status} variant="secondary" className="h-7 px-3 text-sm">{statuses[status]} · {count}</Badge>)}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Open Library</CardTitle>
            <CardDescription>{matchedCount === candidates.length ? 'Every book is matched, with its cover and details.'
              : `${matchedCount} of ${candidates.length} matched. ${plural(candidates.length - matchedCount, 'book')} will be added as entered, without a cover or details. You can find a match for any of them later from its edit form.`}</CardDescription></CardHeader>
        </Card>
      </div>}

      {step === 'import' && <div className="grid gap-6">
        {busy && progress && <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">{paused ? 'Paused' : <><Spinner /> {progress.label}</>}</CardTitle>
            <CardDescription className="truncate">{progress.title}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2" role="status">
            <Progress label={progress.label} value={progress.done} max={progress.total} />
            <p className="text-sm text-muted-foreground tabular-nums">{progress.done} of {progress.total} {progress.label === 'Saving books' ? 'saved' : 'checked'}.
              {' '}You can keep browsing; the import continues in the background.</p>
          </CardContent>
        </Card>}
        {finishedImport && <Empty className="border border-dashed">
          <EmptyHeader>
            <EmptyMedia variant="icon">{failures.length ? <CircleAlert /> : <Check />}</EmptyMedia>
            <EmptyTitle>{result}</EmptyTitle>
            <EmptyDescription>{failures.length ? plural(failures.length, 'book') + " couldn't be imported. The rest are in your library."
              : 'Your books are in your library.'}</EmptyDescription>
          </EmptyHeader>
          {failures.length > 0 && <EmptyContent><Alert variant="destructive" className="text-left"><AlertDescription>
            <ul className="list-disc pl-5">{failures.map(message => <li key={message}>{message}</li>)}</ul>
          </AlertDescription></Alert></EmptyContent>}
        </Empty>}
      </div>}
    </div>

    <div className="sticky bottom-0 z-10 -mx-1 hidden flex-wrap items-center justify-between gap-2 border-t bg-background/95 px-1 py-3 backdrop-blur md:flex">
      {actions}
    </div>

    {selection && <Modal title="Review match" description={selection.title} close={() => setSelection(null)} className="h-[min(600px,90dvh)]"
      footer={<>
        <Button variant="outline" onClick={() => {
          setReview(current => ({ ...current, [selection.id]: { message: 'Keep original' } }))
          setSelection(null)
        }}>Keep original</Button>
        <Button variant="outline" onClick={() => setSelection(null)}>Back to review</Button>
      </>}>
      <InputGroup><InputGroupAddon><Search /></InputGroupAddon>
        <InputGroupInput aria-label="Search for a matching book" value={query} onChange={e => setQuery(e.target.value)} /></InputGroup>
      <SearchResults query={query} select={selectMatch} fill />
    </Modal>}
  </div>
}
