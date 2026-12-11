// The one dialog for adding and editing Notebook highlights. A highlight quotes a passage, typed, pasted or read from
// a photo (taken, chosen, dropped or pasted; read on the device and then let go, so only the text is kept), and can
// carry the reader's note. With no passage it is saved as the reader's note alone.
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import type { Entry } from '@/library'
import type { NotebookRepository } from '@/notebook'
import { deriveTitle } from '@/notebook/repository'
import { notebookLimits, type CaptureMethod, type NotebookEntry, type Passage } from '@/notebook/types'
import { decode, firstImage, fullCrop, render, renderForOcr } from '@/capture/image'
import { readPhotoWithAi } from '@/ai/client'
import { combine, likelyNoise, OcrCancelledError, poorConfidence, recognize, type OcrProgress } from '@/capture/ocr'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button, buttonVariants } from '@/components/ui/button'
import { Command, CommandEmpty, CommandInput } from '@/components/ui/command'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Progress } from '@/components/ui/progress'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { CommandResults, CommandRow } from './command'
import { Cover, Modal, useHeight, usePhone, usePhonePage } from './common'
import { cn } from '@/lib/utils'
import { BookOpen, ChevronDown, File, ScanText, Sparkles, XIcon } from 'lucide-react'

export type PhotoSource = { file: File; method: Extract<CaptureMethod, 'camera' | 'upload' | 'drop' | 'paste-image'> }

const errorText = (cause: unknown, fallback: string) => cause instanceof Error ? cause.message : fallback

// A hidden photo picker. Without `capture`, phones show their own menu (take a photo, photo library or
// files) and computers open a file chooser, so one input covers both.
export function PhotoInput({ inputRef, choose }: {
  inputRef: React.RefObject<HTMLInputElement | null>; choose: (source: PhotoSource) => void
}) {
  return <input ref={inputRef} type="file" accept="image/*" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={event => {
    const file = firstImage(event.target.files)
    event.target.value = ''
    if (file) choose({ file, method: 'upload' })
  }} />
}

type Detail = 'page' | 'chapter'
// Page and chapter take whole numbers only; anything else typed or pasted is dropped.
const digitsOnly = (value: string) => value.replace(/\D/g, '')

// Whether an entry's title was generated from its text rather than set by the reader.
export function isDerivedTitle(item: NotebookEntry, passage?: Passage) {
  return item.title === deriveTitle(passage ? passage.correctedText : item.content)
}

// Adds a highlight to `entries[0]`, or to a book the reader chooses with `chooseBook`. With `editing`, changes that
// entry instead.
export function EntryDialog({ notebook, entries, chooseBook = false, initialBookId, initial, editing, passage, close, saved }: {
  notebook: NotebookRepository; entries: Entry[]; chooseBook?: boolean; initialBookId?: string
  initial?: PhotoSource; editing?: NotebookEntry; passage?: Passage; close: () => void
  saved: (entry: NotebookEntry, passage?: Passage) => void
}) {
  const formId = useId()
  const reader = useRef<AbortController | null>(null)
  const pickerRef = useRef<HTMLInputElement>(null)
  const [bookId, setBookId] = useState(() => editing?.bookId ?? initialBookId
    ?? (chooseBook ? entries.find(entry => entry.status === 'reading')?.id : entries[0]?.id) ?? '')
  const book = entries.find(item => item.id === bookId)
  const [opening, setOpening] = useState(Boolean(initial))
  const [progress, setProgress] = useState<OcrProgress | null>(null)
  // How the last photo's text was read, kept as a record of how the passage was captured.
  const [scanned, setScanned] = useState<{ method: PhotoSource['method']; text: string; engine: 'tesseract' | 'ai'; language: string
    confidence?: number; durationMs?: number } | null>(null)
  // The last photo when the device couldn't read it well, held in memory only so the reader can choose to have the AI
  // read it instead. Never saved.
  const [photo, setPhoto] = useState<{ blob: Blob; method: PhotoSource['method'] } | null>(null)
  const [confirmAi, setConfirmAi] = useState(false)
  const [aiReading, setAiReading] = useState(false)
  const [text, setText] = useState(passage?.correctedText ?? '')
  const [textMethod, setTextMethod] = useState<'manual' | 'paste-text'>('manual')
  const [note, setNote] = useState(editing?.content ?? '')
  const located = passage ?? editing
  const [page, setPage] = useState(located?.pageNumber ? String(located.pageNumber) : '')
  const [chapter, setChapter] = useState(located?.chapter ?? '')
  // Page and chapter are set in a small drawer (a dialog on larger screens) from the floating button bar.
  const [openDetail, setOpenDetail] = useState<Detail>()
  // The reader's note is written under the passage once they ask for it.
  // New highlights have no note; one saved earlier with a note can still change it.
  const noteShown = Boolean(editing?.content)
  const noteRef = useRef<HTMLTextAreaElement>(null)
  // The note grows with its text. Safari doesn't support CSS field-sizing yet, so it is sized here instead.
  useEffect(() => {
    const box = noteRef.current
    if (!box || CSS.supports('field-sizing', 'content')) return
    box.style.height = 'auto'
    box.style.height = box.scrollHeight + 2 + 'px'
  }, [note, noteShown])
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState('')
  const reading = progress !== null || aiReading
  const locked = busy || opening

  // On phones the form is a page in the main content rather than a drawer, with its button bar floating above it.
  const phone = usePhone()
  const { root: pageRoot, visible } = usePhonePage(close)
  const [barRef, barHeight] = useHeight(128)

  // A photo is read on the device and its text added to the end of the passage; the photo itself isn't kept.
  async function openPhoto({ file, method }: PhotoSource) {
    reader.current?.abort()
    const controller = new AbortController()
    reader.current = controller
    setOpening(true); setError(''); setPhoto(null)
    let bitmap: ImageBitmap | undefined
    try {
      bitmap = await decode(file)
      // A copy small enough for the AI to read, kept in case the reader asks for that.
      setPhoto({ blob: (await render(bitmap, { rotation: 0, crop: fullCrop, maxEdge: 1568 })).blob, method })
      setOpening(false)
      setProgress({ stage: 'loading', progress: 0 })
      const prepared = await renderForOcr(bitmap, 0, fullCrop)
      const result = await recognize(prepared.blob, { signal: controller.signal, onProgress: setProgress })
      // Stray marks from the page edge or gutter are left out of the passage.
      const built = combine(result.paragraphs.filter(paragraph => !likelyNoise(paragraph)))
      if (!built) { setError("Couldn't find text in this photo. Try Read with AI, type the passage, or use another photo."); return }
      setText(previous => previous.trim() ? previous.trimEnd() + '\n\n' + built : built)
      setScanned({ method, text: built, engine: 'tesseract', language: result.language, confidence: result.confidence, durationMs: result.durationMs })
      // Read with AI is offered only when the on-device reading looks poor.
      if (result.confidence >= poorConfidence) setPhoto(null)
    } catch (cause) {
      if (!(cause instanceof OcrCancelledError)) setError(errorText(cause, bitmap ? 'Could not read the photo.' : 'Could not open the photo.'))
    } finally {
      bitmap?.close()
      if (reader.current === controller) { reader.current = null; setProgress(null); setOpening(false) }
    }
  }

  // Only after the reader confirms: sends the last photo to the AI and puts its reading in place of the on-device one.
  async function readWithAi() {
    if (!photo) return
    setConfirmAi(false)
    reader.current?.abort()
    const controller = new AbortController()
    reader.current = controller
    setAiReading(true); setError('')
    try {
      const result = await readPhotoWithAi(photo.blob, bookId || undefined, controller.signal)
      if (!result.text) { setError("The AI couldn't find book text in this photo either."); return }
      const previous = scanned?.text
      setText(current => previous && current.includes(previous) ? current.replace(previous, result.text)
        : current.trim() ? current.trimEnd() + '\n\n' + result.text : result.text)
      setScanned({ method: photo.method, text: result.text, engine: 'ai', language: 'eng', durationMs: result.usage.durationMs })
      setPhoto(null)
    } catch (cause) {
      if (!controller.signal.aborted) setError(errorText(cause, 'Could not read the photo with AI.'))
    } finally {
      if (reader.current === controller) { reader.current = null; setAiReading(false) }
    }
  }

  useEffect(() => { if (initial) void openPhoto(initial) }, [])
  // Closing the dialog cancels a reading in progress.
  useEffect(() => () => reader.current?.abort(), [])

  // Paste an image (or text, outside the text fields) anywhere in the dialog.
  useEffect(() => {
    function paste(event: ClipboardEvent) {
      const image = firstImage(event.clipboardData?.files)
      if (image) {
        event.preventDefault()
        void openPhoto({ file: image, method: 'paste-image' })
        return
      }
      const target = event.target as HTMLElement | null
      const pasted = event.clipboardData?.getData('text/plain')?.trim()
      if (pasted && !target?.closest('input, textarea')) {
        event.preventDefault()
        const add = (current: string) => current.trim() ? current.trimEnd() + '\n\n' + pasted : pasted
        setText(add)
        setTextMethod('paste-text')
      }
    }
    window.addEventListener('paste', paste)
    return () => window.removeEventListener('paste', paste)
  }, [])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (locked || !bookId || reading) return
    setError(''); setBusy(true)
    const place = { pageNumber: page.trim() ? Number(page) : undefined, chapter: chapter.trim() || undefined }
    // A title the reader set is kept; a generated one follows the text.
    const title = (content: string) => editing && !isDerivedTitle(editing, passage) ? editing.title : deriveTitle(content)
    try {
      // With no passage, the highlight is the reader's note alone, and the page and chapter sit on it.
      if (!text.trim()) {
        saved(editing ? await notebook.updateEntry(editing.id, { type: 'note', passageIds: [], content: note, ...place, title: title(note) })
          : await notebook.createEntry({ bookId, type: 'note', content: note, ...place }))
        close()
        return
      }
      const recognition = scanned && { originalOcrText: scanned.text || undefined, recognition: { engine: scanned.engine,
        language: scanned.language, confidence: scanned.confidence, durationMs: scanned.durationMs } }
      if (editing && passage) {
        const nextPassage = await notebook.updatePassage(passage.id, { correctedText: text, ...place, ...recognition })
        saved(await notebook.updateEntry(editing.id, { content: note, title: title(text) }), nextPassage)
      } else {
        const created = await notebook.createPassage({ bookId, correctedText: text, captureMethod: scanned ? scanned.method : textMethod,
          ...place, ...recognition })
        // A note given a passage becomes a highlight quoting it; the page and chapter move to the passage.
        saved(editing ? await notebook.updateEntry(editing.id, { type: 'highlight', passageIds: [created.id], content: note,
          pageNumber: undefined, chapter: undefined, title: title(text) })
          : await notebook.createEntry({ bookId, type: 'highlight', content: note, passageIds: [created.id] }), created)
      }
      close()
    } catch (cause) {
      setError(errorText(cause, 'Could not save the highlight.'))
      setBusy(false)
    }
  }

  const status = opening ? 'Opening photo…'
    : aiReading ? 'Reading with AI…'
    : progress ? (progress.stage === 'loading' ? 'Preparing the text reader…' : 'Reading text…') + ' ' + Math.round(progress.progress * 100) + '%'
    : ''
  const canSave = Boolean(bookId) && !reading && Boolean(text.trim() || note.trim())
  // Adding is headed by the book alone; editing says what is being edited, with the book below.
  const title = editing ? 'Edit highlight' : book?.book.title ?? 'Choose a book'
  const description = editing ? book?.book.title : undefined
  const cancel = () => { if (!busy) close() }
  const save = <Button type="submit" form={formId} disabled={locked || !canSave} aria-busy={busy}>{busy ? <Spinner /> : null} Save</Button>
  const detailValue = (detail: Detail) => detail === 'page' ? page : chapter
  const setDetailValue = (detail: Detail) => detail === 'page' ? setPage : setChapter
  // Both are numbers, so phones show the number pad. The x clears the value; on phones Done closes the drawer.
  const detailField = (detail: Detail) => <div className="flex items-center gap-2">
    <InputGroup className="min-w-0 flex-1">
      <InputGroupInput aria-label={detail === 'page' ? 'Page number' : 'Chapter number'} type="text" inputMode="numeric" pattern="[0-9]*"
        maxLength={6} autoFocus className="tabular-nums"
        value={detailValue(detail)} onChange={event => setDetailValue(detail)(digitsOnly(event.target.value))}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); setOpenDetail(undefined) } }} />
      {detailValue(detail).trim() && <InputGroupAddon align="inline-end">
        <InputGroupButton size="icon-xs" aria-label={detail === 'page' ? 'Clear page' : 'Clear chapter'}
          onClick={() => setDetailValue(detail)('')}><XIcon /></InputGroupButton>
      </InputGroupAddon>}
    </InputGroup>
    {phone && <Button className="shrink-0" onClick={() => setOpenDetail(undefined)}>Done</Button>}
  </div>
  // Page and chapter look like the other buttons. On phones each opens a small drawer with the number pad. On larger
  // screens the button is itself the field: clicking it puts the cursor after "Page", so the number is typed straight in.
  const detailButton = (detail: Detail, Icon: typeof File, label: string) => phone
    ? <Button key={detail} variant="outline" size="sm" className="shrink-0" disabled={busy} onClick={() => setOpenDetail(detail)}><Icon /> {label}</Button>
    : <label key={detail} className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'shrink-0 cursor-text active:not-aria-[haspopup]:translate-y-0')}>
      <Icon aria-hidden="true" />{detail === 'page' ? 'Page' : 'Chapter'}
      {/* As wide as the digits typed, so an empty field adds nothing to the button. */}
      <input aria-label={detail === 'page' ? 'Page number' : 'Chapter number'} type="text" inputMode="numeric" pattern="[0-9]*"
        maxLength={6} disabled={busy}
        style={detailValue(detail) ? { width: detailValue(detail).length + 'ch' } : { width: 1, marginLeft: '-0.25rem' }}
        className="min-w-0 bg-transparent tabular-nums outline-none"
        value={detailValue(detail)} onChange={event => setDetailValue(detail)(digitsOnly(event.target.value))}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() } }} />
    </label>
  const detailEditor = phone && openDetail && <Modal drawer="mobile" compact title={openDetail === 'page' ? 'Page' : 'Chapter'}
    close={() => setOpenDetail(undefined)}>
    {detailField(openDetail)}
  </Modal>
  const bar = <div className="grid gap-3">
    {/* The reader's note sits just above the buttons, at the bottom like the bar itself. */}
    {noteShown && <Textarea ref={noteRef} aria-label="Your note on this passage" className="max-h-[30dvh] min-h-16"
      value={note} maxLength={notebookLimits.text} placeholder="Your note" onChange={event => setNote(event.target.value)} />}
    {/* One row that scrolls sideways when the labels get long. */}
    <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-0.5 [scrollbar-width:none]">
      <Button variant="outline" size="sm" className="shrink-0" disabled={busy || opening || reading} onClick={() => pickerRef.current?.click()}><ScanText /> Scan text</Button>
      {photo && !reading && <Button variant="outline" size="sm" className="shrink-0" disabled={busy} onClick={() => setConfirmAi(true)}><Sparkles /> Read with AI</Button>}
      {detailButton('page', File, page.trim() ? 'Page ' + page.trim() : 'Page')}
      {detailButton('chapter', BookOpen, chapter.trim() ? 'Chapter ' + chapter.trim() : 'Chapter')}
    </div>
  </div>
  // The text fills the form without a border; on phones the button bar floats above the keyboard.
  const writing = 'min-h-[40dvh] flex-1 resize-none rounded-none border-0 bg-transparent px-0 py-1 text-base shadow-none focus-visible:border-0 focus-visible:ring-0 dark:bg-transparent md:text-base'
  const form = <>
    <form id={formId} style={pageRoot ? { paddingBottom: barHeight + 16 } : undefined}
      className={cn('flex flex-1 flex-col gap-4 rounded-lg', dragging && 'outline-2 outline-offset-4 outline-primary outline-dashed')}
      onSubmit={event => void submit(event)}
      onDragOver={event => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDragging(true) } }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false) }}
      onDrop={event => {
        const image = firstImage(event.dataTransfer.files)
        setDragging(false)
        if (!image) return
        event.preventDefault()
        void openPhoto({ file: image, method: 'drop' })
      }}>
      {chooseBook && !editing && <BookPicker entries={entries} value={bookId} disabled={locked} change={setBookId} />}
      <PhotoInput inputRef={pickerRef} choose={source => void openPhoto(source)} />
      {/* The placeholders say what each box is for; the labels stay for screen readers. */}
      {/* While a photo is read, its progress sits in the middle of the passage area. */}
      <div className="relative flex flex-1 flex-col">
        <Textarea aria-label="Passage" className={cn(writing, 'font-serif placeholder:font-sans', (opening || reading) && 'invisible')} value={text}
          readOnly={opening || reading} maxLength={notebookLimits.text} placeholder="The author's words. Read from a photo, pasted, or typed."
          onChange={event => setText(event.target.value)} />
        {(opening || reading) && <div className="absolute inset-0 flex items-center justify-center">
          <div className="grid w-full max-w-64 justify-items-center gap-3 text-center" role="status" aria-live="polite">
            <p className="text-sm text-muted-foreground">{status}</p>
            {aiReading ? <Spinner /> : <Progress value={progress ? progress.progress * 100 : 0} aria-label="Text reading progress" />}
            <Button variant="outline" size="sm" onClick={() => reader.current?.abort()}>Cancel</Button>
          </div>
        </div>}
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {pageRoot ? <div ref={barRef} className="fixed inset-x-0 z-10 border-t bg-background/95 px-4 pt-3 backdrop-blur"
        style={{ bottom: visible?.below ?? 0, paddingBottom: visible?.below ? 12 : 'max(12px, env(safe-area-inset-bottom))' }}>{bar}</div>
        : bar}
    </form>
    {detailEditor}
    <AlertDialog open={confirmAi} onOpenChange={setConfirmAi}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Read this photo with AI?</AlertDialogTitle>
          <AlertDialogDescription>Folio sends the photo to Anthropic, whose AI reads its text in place of the reading done on this device.
            It costs about $0.001 and counts toward your monthly AI budget.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={() => void readWithAi()}>Send photo</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </>
  if (pageRoot) return createPortal(<section className="flex min-h-[calc(100dvh-7rem)] flex-col gap-4" aria-labelledby={formId + '-title'}>
    {/* Equal side columns keep the title centred between the close and save buttons. */}
    <div className="sticky top-0 z-10 -mx-4 -mt-[max(1.65rem,env(safe-area-inset-top))] grid grid-cols-[5rem_minmax(0,1fr)_5rem] items-center gap-2 border-b bg-background px-4 pt-[max(.5rem,env(safe-area-inset-top))] pb-2">
      <Button variant="ghost" size="icon" className="-ml-2" aria-label="Close" disabled={busy} onClick={cancel}><XIcon /></Button>
      <h1 id={formId + '-title'} className="truncate text-center font-serif text-lg font-normal leading-tight">{title}</h1>
      <span className="justify-self-end">{save}</span>
    </div>
    {description && <p className="-mt-2 text-center text-sm text-muted-foreground">{description}</p>}
    {form}
  </section>, pageRoot)
  return <Modal drawer="always" title={title} description={description} close={cancel}
    footer={<div className="flex w-full items-center gap-2">
      <Button variant="outline" className="ml-auto" disabled={busy} onClick={close}>Cancel</Button>
      {save}
    </div>}>
    {form}
  </Modal>
}

function BookPicker({ entries, value, disabled, change }: { entries: Entry[]; value: string; disabled: boolean; change: (id: string) => void }) {
  const [open, setOpen] = useState(false)
  const entry = entries.find(item => item.id === value)
  // No visible label: the cover and title say what it is; screen readers hear "Book".
  return <Popover modal open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      <Button variant="outline" aria-label={'Book: ' + (entry?.book.title ?? 'choose a book')} disabled={disabled} className="h-auto min-h-20 w-full justify-start gap-3 rounded-xl px-3 py-2 text-left">
        <span className="w-10 shrink-0" aria-hidden="true">
          {entry ? <Cover key={entry.id} book={entry.book} className="[&_.cover-art_small]:hidden [&_.cover-art_span]:hidden" />
            : <span className="flex aspect-[2/3] items-center justify-center rounded-sm bg-muted text-muted-foreground"><BookOpen /></span>}
        </span>
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="truncate font-medium">{entry?.book.title ?? 'Choose a book'}</span>
          {entry && entry.book.authors.length > 0 && <span className="truncate text-xs font-normal text-muted-foreground">{entry.book.authors.join(', ')}</span>}
        </span>
        <ChevronDown className="ml-auto size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </Button>
    </PopoverTrigger>
    <PopoverContent align="start" aria-label="Choose a book" className="w-(--radix-popover-trigger-width) p-0">
      <Command label="Book search">
        <CommandInput placeholder="Search by title or author…" />
        <CommandResults className="max-h-[min(18rem,calc(var(--radix-popover-content-available-height)-3rem))]">
          <CommandEmpty>No matching books</CommandEmpty>
          {entries.map(item => <CommandRow key={item.id} value={item.id} keywords={[item.book.title, ...item.book.authors]}
            data-checked={item.id === value} onSelect={() => { change(item.id); setOpen(false) }}>
            <BookOpen aria-hidden="true" />
            <span className="grid min-w-0">
              <span className="truncate font-medium">{item.book.title}</span>
              {item.book.authors.length > 0 && <small className="truncate text-xs text-muted-foreground">{item.book.authors.join(', ')}</small>}
            </span>
          </CommandRow>)}
        </CommandResults>
      </Command>
    </PopoverContent>
  </Popover>
}
