// Import library: a full-page flow in four steps (add books, review, confirm, import).
// The page stays mounted while an import runs, so leaving it doesn't stop the job.
import { CalendarCheck, Check, CircleAlert, Command as CommandIcon, Info, CircleCheck, FileText, Library, Paperclip, Pen, RotateCw, Search, X } from 'lucide-react'
import { Fragment, type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react'
import { duplicate, statuses, type Entry, type Metadata, type Reading, type Status } from '../library'
import { importIssues, importValues, parseMarkdown, type ImportRow } from '../markdown'
import { bookDetails, matchBookMetadata, type Result } from '../open-library'
import { errorMessage, SearchResults } from './book-forms'
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput, InputGroupTextarea } from '@/components/ui/input-group'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Cover, FormField, Modal, SelectionCheckbox, usePhone } from './common'
import { Command, CommandEmpty, CommandInput } from '@/components/ui/command'
import { CommandPalette, CommandResults, CommandRow, CommandSection } from './command'
import { statusIcons } from './status-icons'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemSeparator, ItemTitle } from '@/components/ui/item'
import { Progress, type JobStatus } from './progress'
import { useJobPause } from './use-job-pause'
import { newId } from '../lib/id'

type Review = { book?: Metadata; message: string }
type ImportProgress = { label: string; title: string; done: number; total: number; canPause?: boolean }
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
// per line. Paragraphs and page numbers are skipped.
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

function Stepper({ current, complete = false }: { current: Step; complete?: boolean }) {
  // Once the import has finished every step shows as done.
  const index = complete ? steps.length : steps.findIndex(step => step.id === current)
  // On phones each step takes an equal share of the width with its label below its number, and a line runs from the
  // previous number to this one, stopping 4px short of each.
  return <ol className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm max-md:flex-nowrap max-md:items-start max-md:gap-x-0 max-md:text-xs" aria-label="Import steps">
    {steps.map((step, i) => <Fragment key={step.id}>
      {i > 0 && <li aria-hidden="true" className="h-px w-6 bg-border sm:w-10 max-md:hidden" />}
      <li className={'relative flex items-center gap-2 max-md:flex-1 max-md:basis-0 max-md:flex-col max-md:gap-1 max-md:text-center ' + (i === index ? 'font-medium text-foreground' : 'text-muted-foreground')}
        aria-current={i === index ? 'step' : undefined}>
        {i > 0 && <span aria-hidden="true" className="absolute top-3 right-[calc(50%+16px)] left-[calc(-50%+16px)] hidden h-px bg-border max-md:block" />}
        <span className={'grid size-6 place-items-center rounded-full border text-xs tabular-nums ' +
          (i < index ? 'border-primary bg-primary text-primary-foreground' : i === index ? 'border-primary text-foreground' : '')}>
          {i < index ? <Check className="size-3.5" /> : i + 1}
        </span>
        {step.label}
      </li>
    </Fragment>)}
  </ol>
}

// A checkbox that slides in from the left when selecting starts on phones, pushing the row's content across, and
// slides out again when it ends. `gap` cancels the space after it while hidden: 12px beside headings, 10px in rows,
// where the checkbox also keeps 2px more so it sits 12px from the cover.
function SlideIn({ show, gap, children }: { show: boolean; gap: 'heading' | 'row'; children: ReactNode }) {
  return <span inert={!show} className={'grid shrink-0 transition-[grid-template-columns,opacity,margin] duration-200 ease-out motion-reduce:transition-none '
    + (show ? 'grid-cols-[1fr] opacity-100' + (gap === 'row' ? ' mr-0.5' : '') : 'grid-cols-[0fr] opacity-0 ' + (gap === 'row' ? '-mr-2.5' : '-mr-3'))}>
    <span className="flex min-w-0 items-center overflow-hidden p-0.5 -m-0.5">{children}</span>
  </span>
}

// Progress with the screen to itself: a title, the bar and a count, centred in the area beside the sidebar. Nothing
// overlays the page, so the bar's buttons still work.
function ScreenProgress({ title, label, done, total }: { title: string; label: string; done: number; total: number }) {
  return <ScreenCenter>
    <div role="status" className="grid w-full max-w-sm gap-3 text-center">
      <p className="font-medium">{title}</p>
      <Progress label={label} value={done} max={total} />
      <p className="text-sm text-muted-foreground tabular-nums">{done} of {total}</p>
    </div>
  </ScreenCenter>
}

// Centres its content in the screen beside the sidebar. Only the content takes taps, so the bars around it still work.
function ScreenCenter({ children }: { children: ReactNode }) {
  return <div className="pointer-events-none fixed inset-y-0 right-0 left-(--content-offset) grid place-items-center px-10 max-md:left-0">
    <div className="pointer-events-auto grid max-h-[70dvh] w-full justify-items-center overflow-y-auto">{children}</div>
  </div>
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
  const { paused, waitUntilResumed, resume } = useJobPause()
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
  const [bulkActionsOpen, setBulkActionsOpen] = useState(false)
  // On phones the checkboxes stay hidden until Select is tapped; Done hides them again and clears the selection.
  const phone = usePhone()
  const [selecting, setSelecting] = useState(false)
  const showChecks = !phone || selecting
  const [bulkYear, setBulkYear] = useState<string | null>(null)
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
      ...progress, label: paused ? 'Import paused' : 'Importing', running: true, paused,
      message: paused ? undefined : progress.title,
    })
    else if (result) report({
      label: failures.length ? 'Import finished with issues' : 'Import complete',
      done: saved.length, total: saved.length, running: false, message: result,
    })
    else report(null)
  }, [progress, result, saved.length, failures.length, report, paused])

  const groups = [...new Set(rows.map(row => row.section))]
  const books = useMemo(() => new Map(rows.map(row => {
    const { book } = importValues(row)
    return [row.id, matchedBook(book, review[row.id]?.book)]
  })), [rows, review])
  const duplicateIds = useMemo(() => {
    const seen: Metadata[] = entries.map(entry => entry.book)
    const duplicateIds = new Set<number>()
    for (const row of rows) {
      if (saved.includes(row.id)) continue
      const book = books.get(row.id)!
      if (seen.some(existing => duplicate(existing, book))) duplicateIds.add(row.id)
      else seen.push(book)
    }
    return duplicateIds
  }, [rows, books, entries, saved])
  const unsaved = rows.filter(row => !saved.includes(row.id))
  const selectedRows = unsaved.filter(row => selected.has(row.id))
  const candidates = unsaved.filter(row => !duplicateIds.has(row.id))
  const issues = new Map(candidates.map(row => [row.id, importIssues(row)]))
  const blocked = candidates.filter(row => issues.get(row.id)!.length > 0)
  const matchable = candidates.filter(row => row.title.trim() && !review[row.id]?.book)
  const busy = !!progress
  const retryable = matchable.filter(row => retryableMessages.has(review[row.id]?.message))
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
    : candidates.length === 0 ? 'Nothing is eligible to import: every book is already in your library.' : ''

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

  // Bulk actions for the selected rows, the same as the Library's: a status, or a completion year for those marked Read.
  function setSelectedStatus(status: Status) {
    const ids = new Set(selectedRows.map(row => row.id))
    setRows(current => current.map(row => ids.has(row.id) ? { ...row, status } : row))
  }

  function setSelectedYear(year: string) {
    const ids = new Set(selectedRows.filter(row => row.status === 'finished').map(row => row.id))
    setRows(current => current.map(row => ids.has(row.id) ? { ...row, year, date: '' } : row))
    setBulkYear(null)
  }

  function startReview() {
    const parsed = parseMarkdown(combinedSource())
    if (!parsed.length) { setError('No books found. Use a numbered or bulleted list, one book per line.'); return }
    setError('')
    setRows(parsed)
    setReview({})
    setSaved([])
    setSelected(new Set())
    setBulkYear(null)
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
        label, title: row.title, done: checked, total: pending.length, canPause: true,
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
  // Matching the whole list takes over the screen. Fetching the details for one chosen match doesn't, so the list
  // stays where it was scrolled. Only whole-list runs mark their progress `canPause`.
  const matchingAll = !!progress?.canPause
  // For the Match step's summary: books Open Library matched, and checked books it couldn't.
  const matchedRows = candidates.filter(row => review[row.id]?.book).length
  const needsReview = candidates.filter(row => review[row.id] && !review[row.id].book).length
  const byStatus = (Object.keys(statuses) as Status[]).map(status => ({ status, count: candidates.filter(row => row.status === status).length }))
  const finishedImport = step === 'import' && !busy && !!result

  const actions = step === 'source' ? <>
    <Button variant="ghost" onClick={close}>Cancel</Button>
    <Button disabled={reading || (!source.trim() && !attachments.some(item => item.status === 'done'))} onClick={startReview}>Continue</Button>
  </> : step === 'match' ? <>
    {/* Going back stops matching; what was found so far is kept. */}
    <Button variant="outline" onClick={() => { controller.current?.abort(); resume(); setStep('source'); setMatchSummary('') }}>Back</Button>
    <Button disabled={busy} onClick={() => setStep('review')}>Continue</Button>
  </> : step === 'review' ? <>
    <Button variant="outline" disabled={busy} onClick={() => setStep('match')}>Back</Button>
    <Button disabled={busy || !!reviewReason} onClick={() => setStep('confirm')}>Continue</Button>
  </> : step === 'confirm' ? <>
    <Button variant="outline" onClick={() => setStep('review')}>Back</Button>
    <Button disabled={!!reviewReason} onClick={() => void runImport()}>Start import</Button>
  </> : finishedImport ? null : <>
    <Button variant="ghost" asChild><a href="#all">Keep browsing</a></Button>
  </>

  // On phones the page starts right under the fixed bar (its top padding, a 32px button, 8px and its 1px border),
  // then the same 32px above the stepper as below it.
  return <div className="import-page mx-auto flex w-full max-w-5xl flex-col max-md:-mt-[max(1.65rem,env(safe-area-inset-top))] max-md:pt-[calc(max(.5rem,env(safe-area-inset-top))+41px+2rem)]" ref={top}>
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
    <div className="mb-8 md:-mt-2"><Stepper current={step} complete={finishedImport} /></div>

    <div className="flex flex-1 flex-col pb-6 md:pb-20">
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

      {/* While matching runs, the progress has the page to itself; the list appears once it's done. */}
      {step === 'match' && matchingAll && progress && <ScreenProgress title={paused ? 'Paused' : 'Adding books'} label="Matching progress" done={progress.done} total={progress.total} />}

      {step === 'match' && !matchingAll && <div className="grid gap-4">
        {/* Stock shadcn alerts, with a title, description and action. */}
        {matchedRows > 0 || needsReview > 0 ? <Alert role="status">{needsReview ? <CircleAlert /> : <CircleCheck />}
          <AlertTitle>{plural(matchedRows, 'book') + ' matched'}</AlertTitle>
          <AlertDescription>{needsReview ? plural(needsReview, 'book') + (needsReview === 1 ? ' needs' : ' need') + ' your review.' : 'Every book matched.'}</AlertDescription>
        </Alert> : null}
        {duplicateIds.size > 0 && <Alert role="status"><Info />
          <AlertTitle>{plural(duplicateIds.size, 'book') + ' already in your library will be skipped'}</AlertTitle>
        </Alert>}
        {!busy && retryable.length > 0 && autoMatched.current && <Alert className="has-data-[slot=alert-action]:pr-24"><CircleAlert />
          <AlertTitle>{plural(retryable.length, 'book')} {retryable.length === 1 ? "wasn't" : "weren't"} checked</AlertTitle>
          <AlertDescription>{matchSummary.startsWith('Open Library is unavailable') ? 'Open Library didn’t respond. ' : ''}Retry, or continue and they'll be added as entered.</AlertDescription>
          <AlertAction className="top-0.5"><Button variant="ghost" onClick={() => void matchAll()}><RotateCw /> Retry</Button></AlertAction>
        </Alert>}
        <div>
        <div className="import-bulk border-b"><h2 className="text-sm font-medium">Books <span className="font-normal text-muted-foreground tabular-nums">({candidates.length})</span></h2></div>
        <ItemGroup className="gap-0 has-data-[size=sm]:gap-0">
          {candidates.map((row, index) => {
            const outcome = review[row.id]
            const entered = importValues(row).book
            const findMatch = () => { setSelection(row); setQuery([row.title, entered.authors[0]].filter(Boolean).join(' ')) }
            const book = outcome?.book
            // Two states: matched, and needing attention. Books not checked yet show neither.
            const attention = !book && outcome
            const state = attention ? (outcome.message === 'Metadata unavailable' ? "Couldn't check" : outcome.message === 'No match found' ? 'No match found' : 'Needs a match')
              : book ? 'Matched' : ''
            const shown = book ?? entered
            return <Fragment key={row.id}>{index > 0 && <ItemSeparator className="my-0" />}<Item size="sm" className="px-0">
              <ItemMedia className="w-10 shrink-0 self-start [&_.cover-art]:hidden"><Cover book={shown} index={row.id} /></ItemMedia>
              <ItemContent className="min-w-0">
                <ItemTitle className="wrap-anywhere">{shown.title || 'Untitled'}</ItemTitle>
                <ItemDescription>{[shown.authors.join(', '), shown.publication_year].filter(Boolean).join(' · ') || 'No author'}</ItemDescription>
              </ItemContent>
              <ItemActions className="flex-wrap justify-end">
                {state && <span role="img" aria-label={state} title={state} className="flex size-8 items-center justify-center">
                  {attention ? <CircleAlert className="size-4 text-destructive" /> : <CircleCheck className="size-4 text-success" />}
                </span>}
                <Tooltip><TooltipTrigger asChild><Button variant="ghost" size="icon-sm" aria-label={'Edit match for ' + row.title} disabled={busy} onClick={findMatch}><Pen /></Button></TooltipTrigger>
                  <TooltipContent>Edit match</TooltipContent></Tooltip>
              </ItemActions>
            </Item></Fragment>
          })}
        </ItemGroup>
        </div>
      </div>}

      {step === 'review' && <div className="grid gap-4">
        {progress && <div className="progress" role="status">
          <p>{paused ? 'Paused' : progress.label} · {progress.done} of {progress.total} checked</p>
          <p className="muted">{progress.title}</p>
          <Progress label={progress.label} value={progress.done} max={progress.total} />
        </div>}
        {/* Missing statuses show on the rows themselves, so only other problems get a notice. */}
        {reviewReason && !missingStatus && !busy && <Alert><CircleAlert /><AlertDescription>{reviewReason}</AlertDescription></Alert>}
        {selectedRows.length > 0 && <div className="library-selection import-selection" role="group" aria-label="Bulk actions for selected books">
          <span role="status" className="muted mr-2">{selectedRows.length} selected</span>
          <Button variant="outline" disabled={busy} aria-haspopup="dialog" onClick={() => setBulkActionsOpen(true)}>
            <CommandIcon /> Actions
          </Button>
          {bulkActionsOpen && <CommandPalette open onOpenChange={open => { if (!open) setBulkActionsOpen(false) }}
            title="Import actions" description="Choose an action for the selected books.">
            <Command label="Search import actions">
              <CommandInput placeholder="Search actions…" autoFocus />
              <CommandResults>
                <CommandEmpty>No matching actions</CommandEmpty>
                <CommandSection heading="Status">
                  {(Object.entries(statuses) as [Status, string][]).map(([value, label]) => {
                    const Icon = statusIcons[value]
                    return <CommandRow key={value} value={label} keywords={['reading status']}
                      disabled={selectedRows.every(row => row.status === value)}
                      onSelect={() => { setBulkActionsOpen(false); setSelectedStatus(value) }}>
                      <Icon />{label}
                    </CommandRow>
                  })}
                </CommandSection>
                <CommandSection heading="Details">
                  <CommandRow value="Completion year" keywords={['reading details']}
                    disabled={!selectedRows.some(row => row.status === 'finished')}
                    onSelect={() => { setBulkActionsOpen(false); setBulkYear('') }}>
                    <CalendarCheck />Completion year
                  </CommandRow>
                </CommandSection>
              </CommandResults>
            </Command>
          </CommandPalette>}
          <Button size="icon" variant="ghost" aria-label="Clear selection" title="Clear selection" disabled={busy} onClick={() => setSelected(new Set())}><X size={19} /></Button>
        </div>}
        <div>
        <div className="import-bulk border-b">
          <SlideIn show={showChecks} gap="heading"><SelectionCheckbox label="Select all rows" ids={candidates.map(row => row.id)} selected={selected} disabled={busy} toggle={toggleSelection} /></SlideIn>
          <h2 className="text-sm font-medium">Books <span className="font-normal text-muted-foreground tabular-nums">({candidates.length})</span></h2>
          {phone && <Button variant="ghost" className="-my-1.5 ml-auto" disabled={busy} aria-pressed={selecting}
            onClick={() => { if (selecting) setSelected(new Set()); setSelecting(!selecting) }}>{selecting ? 'Done' : 'Select books'}</Button>}
        </div>
        <div className="import-list">
          {/* Books already in the library are skipped, so they aren't listed here. */}
          {groups.map(section => {
            const group = rows.filter(row => row.section === section && !duplicateIds.has(row.id))
            if (!group.length) return null
            const common = group.every(row => row.status === group[0].status) ? group[0].status : ''
            return <section key={section}>
              {section !== 'Unheaded entries' && <div className="group-heading"><div className="import-group-title"><SlideIn show={showChecks} gap="heading"><SelectionCheckbox label={'Select section ' + section} ids={group.filter(row => !saved.includes(row.id)).map(row => row.id)} selected={selected} disabled={busy} toggle={toggleSelection} /></SlideIn><h3 className="text-sm font-medium">{section}</h3></div><NativeSelect aria-label={'Status for section ' + section} disabled={busy} value={common} onChange={e => {
                const status = e.target.value as Status | ''
                setRows(current => current.map(row => row.section === section && !saved.includes(row.id) && !duplicateIds.has(row.id) ? { ...row, status } : row))
              }}><NativeSelectOption value="">Status</NativeSelectOption>{Object.entries(statuses).map(([key, label]) => <NativeSelectOption value={key} key={key}>{label}</NativeSelectOption>)}</NativeSelect></div>}
              <ItemGroup className="gap-0 has-data-[size=sm]:gap-0">
                {group.map((row, index) => {
                  const rowIssues = issues.get(row.id) ?? []
                  const shown = review[row.id]?.book ?? importValues(row).book
                  const name = row.title || 'untitled book'
                  return <Fragment key={row.id}>{index > 0 && <ItemSeparator className="my-0" />}<Item size="sm" className="px-0">
                    <SlideIn show={showChecks} gap="row"><SelectionCheckbox label={'Select ' + name} ids={[row.id]} selected={selected} disabled={busy} toggle={toggleSelection} /></SlideIn>
                    <ItemMedia className="w-10 shrink-0 self-start [&_.cover-art]:hidden"><Cover book={shown} index={row.id} /></ItemMedia>
                    <ItemContent className="min-w-0">
                      <ItemTitle className="wrap-anywhere">{shown.title || 'Untitled'}</ItemTitle>
                      <ItemDescription>{[shown.authors.join(', '), shown.publication_year].filter(Boolean).join(' · ') || 'No author'}</ItemDescription>
                    </ItemContent>
                    <ItemActions className="flex-wrap justify-end max-md:flex-col-reverse max-md:items-end">
                      <>
                        {/* The year sits to the left of the status, so the status doesn't move when it appears; on phones
                          it sits below the status instead. */}
                        {row.status === 'finished' && <Input className="h-7 w-20" aria-label={'Completion year for ' + name} placeholder="Year"
                          aria-invalid={rowIssues.includes('Enter a completion year from 1 to 9999.')} type="number" min="1" max="9999" value={row.year} disabled={busy}
                          onChange={e => patch(row.id, { year: e.target.value, date: '' })} />}
                        <NativeSelect size="sm" aria-label={'Status for ' + name} value={row.status} disabled={busy}
                          onChange={e => patch(row.id, { status: e.target.value as Status | '' })}>
                          <NativeSelectOption value="">Status</NativeSelectOption>
                          {Object.entries(statuses).map(([key, label]) => <NativeSelectOption value={key} key={key}>{label}</NativeSelectOption>)}
                        </NativeSelect>
                      </>
                    </ItemActions>
                  </Item></Fragment>
                })}
              </ItemGroup>
            </section>
          })}
        </div>
        </div>
      </div>}

      {step === 'confirm' && <div className="grid gap-6">
        {/* A card for the total and one for each reading status; books already in the library are listed below. */}
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {[{ label: 'Books to import', count: candidates.length }, ...byStatus.map(({ status, count }) => ({ label: statuses[status], count }))]
            .map(({ label, count }) => <Card key={label}><CardHeader><CardDescription>{label}</CardDescription>
              <CardTitle className="font-serif text-4xl font-normal tabular-nums">{count}</CardTitle></CardHeader></Card>)}
        </div>
        {/* Books already in the library: a card like the others, with an accordion below a divider that lists them. */}
        {duplicateIds.size > 0 && <Card>
          <CardHeader><CardDescription>Already in your library</CardDescription>
            <CardTitle className="font-serif text-4xl font-normal tabular-nums">{duplicateIds.size}</CardTitle></CardHeader>
          <CardFooter className="flex-col items-stretch bg-transparent py-0">
            <Accordion type="single" collapsible>
              <AccordionItem value="skipped">
                <AccordionTrigger className="items-center font-sans text-sm font-normal text-muted-foreground">Skipped</AccordionTrigger>
                <AccordionContent className="text-muted-foreground">
                  <ul className="grid gap-1">
                    {rows.filter(row => duplicateIds.has(row.id)).map(row => {
                      const author = importValues(row).book.authors[0]
                      return <li key={row.id}><span className="text-foreground">{row.title}</span>{author && ' · ' + author}</li>
                    })}
                  </ul>
                </AccordionContent>
              </AccordionItem>
            </Accordion>
          </CardFooter>
        </Card>}
      </div>}

      {step === 'import' && <div className="grid gap-6">
        {busy && progress && <ScreenProgress title={paused ? 'Paused' : 'Importing books'} label={progress.label} done={progress.done} total={progress.total} />}
        {finishedImport && <ScreenCenter>
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">{failures.length ? <CircleAlert /> : <Check />}</EmptyMedia>
              <EmptyTitle>{result}</EmptyTitle>
              <EmptyDescription>{failures.length ? plural(failures.length, 'book') + " couldn't be imported. The rest are in your library."
                : 'Your books are in your library.'}</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              {failures.length > 0 && <Alert variant="destructive" className="text-left"><AlertDescription>
                <ul className="list-disc pl-5">{failures.map(message => <li key={message}>{message}</li>)}</ul>
              </AlertDescription></Alert>}
              <div className="flex flex-wrap justify-center gap-2">
                <Button variant="outline" onClick={restart}>Import more</Button>
                <Button onClick={done}><Library /> View library</Button>
              </div>
            </EmptyContent>
          </Empty>
        </ScreenCenter>}
      </div>}
    </div>

    {/* On larger screens the buttons sit in a bar fixed to the bottom of the main area, beside the sidebar, lined up
      with the page's content. */}
    {actions && <div className="fixed right-0 bottom-0 left-(--content-offset) z-10 hidden border-t bg-background/95 backdrop-blur md:block">
      <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-2 px-[clamp(1.65rem,4vw,4.4rem)] py-3 box-content">
        {actions}
      </div>
    </div>}

    {bulkYear !== null && <Modal title="Completion year" close={() => setBulkYear(null)}
      description={'Applies to ' + plural(selectedRows.filter(row => row.status === 'finished').length, 'selected book') + ' marked Read.'}
      footer={<>
        <Button variant="outline" onClick={() => setBulkYear(null)}>Cancel</Button>
        <Button type="submit" form="import-bulk-year" disabled={!bulkYear}>Save</Button>
      </>}>
      <form id="import-bulk-year" className="grid gap-4" onSubmit={event => { event.preventDefault(); if (bulkYear) setSelectedYear(bulkYear) }}>
        <FormField label="Year">{id => <Input id={id} type="number" min="1" max="9999" autoFocus value={bulkYear} onChange={event => setBulkYear(event.target.value)} />}</FormField>
      </form>
    </Modal>}
    {selection && <Modal title="Review match" description={selection.title} close={() => setSelection(null)} className="h-[min(600px,90dvh)]">
      <InputGroup><InputGroupAddon><Search /></InputGroupAddon>
        <InputGroupInput aria-label="Search for a matching book" value={query} onChange={e => setQuery(e.target.value)} /></InputGroup>
      <SearchResults query={query} select={selectMatch} fill />
    </Modal>}
  </div>
}
