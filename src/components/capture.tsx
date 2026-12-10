// The one dialog for adding and editing Notebook highlights and notes. A highlight's passage can be captured
// from a photo (taken, chosen, dropped or pasted), whose text is read on the device, or pasted or typed.
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import type { Entry } from '@/library'
import type { NotebookRepository } from '@/notebook'
import { deriveTitle } from '@/notebook/repository'
import { notebookLimits, type CaptureMethod, type NotebookEntry, type Passage } from '@/notebook/types'
import { decode, firstImage, fullCrop, render, renderForOcr, storedEdge } from '@/capture/image'
import { combine, likelyNoise, OcrCancelledError, recognize, type OcrProgress, type OcrResult } from '@/capture/ocr'
import { Button, buttonVariants } from '@/components/ui/button'
import { Command, CommandEmpty, CommandInput } from '@/components/ui/command'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Progress } from '@/components/ui/progress'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { CommandResults, CommandRow } from './command'
import { Cover, FormField, Modal, usePhone, useVisibleArea } from './common'
import { cn } from '@/lib/utils'
import { BookOpen, ChevronDown, File, Highlighter, NotebookPen, PenLine, ScanText, XIcon } from 'lucide-react'

export type PhotoSource = { file: File; method: Extract<CaptureMethod, 'camera' | 'upload' | 'drop' | 'paste-image'> }
type Photo = { bitmap: ImageBitmap; method: PhotoSource['method'] }

const thumbnailEdge = 400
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

export type EntryKind = 'highlight' | 'note'
type Detail = 'page' | 'chapter'

// Whether an entry's title was generated from its text rather than set by the reader.
export function isDerivedTitle(item: NotebookEntry, passage?: Passage) {
  return item.title === deriveTitle(passage ? passage.correctedText : item.content)
}

// Adds a highlight or note to `entries[0]`, or to a book the reader chooses with `chooseBook`. With `editing`,
// changes that entry instead (its type is fixed).
export function EntryDialog({ notebook, entries, chooseBook = false, initialBookId, initialType = 'highlight', initial, editing, passage, close, saved }: {
  notebook: NotebookRepository; entries: Entry[]; chooseBook?: boolean; initialBookId?: string; initialType?: EntryKind
  initial?: PhotoSource; editing?: NotebookEntry; passage?: Passage; close: () => void
  saved: (entry: NotebookEntry, passage?: Passage) => void
}) {
  const formId = useId()
  const reader = useRef<AbortController | null>(null)
  const pickerRef = useRef<HTMLInputElement>(null)
  const [bookId, setBookId] = useState(() => editing?.bookId ?? initialBookId
    ?? (chooseBook ? entries.find(entry => entry.status === 'reading')?.id : entries[0]?.id) ?? '')
  const book = entries.find(item => item.id === bookId)
  const [type, setType] = useState<EntryKind>(editing ? (editing.type === 'note' ? 'note' : 'highlight') : initialType)
  const isHighlight = type === 'highlight'
  const typeRef = useRef(type)
  typeRef.current = type
  const [photo, setPhoto] = useState<Photo | null>(null)
  // A photo already saved with the passage being edited, until it is removed.
  const [savedAssetId, setSavedAssetId] = useState(passage?.assetId)
  const [opening, setOpening] = useState(Boolean(initial))
  const [thumbnail, setThumbnail] = useState<string>()
  const [progress, setProgress] = useState<OcrProgress | null>(null)
  const [ocr, setOcr] = useState<{ result: OcrResult; built: string } | null>(null)
  const [text, setText] = useState(passage?.correctedText ?? '')
  const textRef = useRef(text)
  textRef.current = text
  const [textMethod, setTextMethod] = useState<'manual' | 'paste-text'>('manual')
  const [note, setNote] = useState(editing?.type === 'highlight' ? editing.content : '')
  const [noteText, setNoteText] = useState(editing?.type === 'note' ? editing.content : '')
  const located = editing?.type === 'note' ? editing : passage
  const [page, setPage] = useState(located?.pageNumber ? String(located.pageNumber) : '')
  const [chapter, setChapter] = useState(located?.chapter ?? '')
  // Page and chapter are set in a small drawer (a dialog on larger screens) from the floating button bar.
  const [openDetail, setOpenDetail] = useState<Detail>()
  // A highlight's own note is written under the passage once the reader asks for it.
  const [noteShown, setNoteShown] = useState(() => Boolean(editing?.type === 'highlight' && editing.content))
  const [focusNote, setFocusNote] = useState(false)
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
  const reading = progress !== null
  const locked = busy || opening

  // On phones the form is a page in the main content rather than a drawer, so typing works like any page.
  const phone = usePhone()
  const pageRoot = phone && typeof document !== 'undefined' ? document.getElementById('entry-page-root') : null
  const visible = useVisibleArea(Boolean(pageRoot))
  // On phones the bar floats over the page, so the form keeps room for it at the bottom.
  const barRef = useRef<HTMLDivElement>(null)
  const [barHeight, setBarHeight] = useState(128)
  useEffect(() => {
    const bar = barRef.current
    if (!bar) return
    const observer = new ResizeObserver(() => setBarHeight(bar.offsetHeight))
    observer.observe(bar)
    return () => observer.disconnect()
  }, [pageRoot])
  const closeRef = useRef(close)
  closeRef.current = close
  // As a page, the phone's back gesture closes the form instead of leaving the book.
  useEffect(() => {
    if (!pageRoot) return
    const scrolled = window.scrollY
    document.body.dataset.entryPage = ''
    window.scrollTo(0, 0)
    // Again once the page underneath is hidden, so the form starts at its top.
    const frame = requestAnimationFrame(() => window.scrollTo(0, 0))
    history.pushState({ folioEntryPage: true }, '')
    const back = () => closeRef.current()
    window.addEventListener('popstate', back)
    return () => {
      window.removeEventListener('popstate', back)
      cancelAnimationFrame(frame)
      delete document.body.dataset.entryPage
      // Back on the page underneath, where the reader left it: after the history step, which may restore scroll itself.
      const restore = () => requestAnimationFrame(() => window.scrollTo(0, scrolled))
      if (history.state?.folioEntryPage) {
        window.addEventListener('popstate', restore, { once: true })
        history.back()
      } else restore()
    }
  }, [pageRoot])

  async function openPhoto({ file, method }: PhotoSource) {
    setOpening(true); setError('')
    try {
      const bitmap = await decode(file)
      reader.current?.abort()
      setPhoto({ bitmap, method })
    } catch (cause) { setError(errorText(cause, 'Could not open the photo.')) }
    finally { setOpening(false) }
  }

  useEffect(() => { if (initial) void openPhoto(initial) }, [])
  // Closing the dialog cancels a reading in progress.
  useEffect(() => () => reader.current?.abort(), [])
  // Releases each decoded photo once it is replaced or the dialog closes.
  useEffect(() => () => photo?.bitmap.close(), [photo])

  // A new photo gets a thumbnail and, unless the passage already has text, is read straight away (locally, free).
  // Otherwise the thumbnail is the photo already saved with the passage.
  useEffect(() => {
    let active = true
    let url: string | undefined
    const show = (blob: Blob | undefined) => {
      if (!active || !blob) return
      url = URL.createObjectURL(blob)
      setThumbnail(url)
    }
    setThumbnail(undefined)
    if (photo) {
      render(photo.bitmap, { rotation: 0, crop: fullCrop, maxEdge: thumbnailEdge, quality: 0.8 }).then(({ blob }) => show(blob), () => undefined)
      if (!textRef.current.trim() || textRef.current === ocr?.built) void readText(photo)
    } else if (savedAssetId) {
      notebook.getAssetBlob(savedAssetId).then(show, () => undefined)
    }
    return () => { active = false; if (url) URL.revokeObjectURL(url) }
  }, [photo, savedAssetId])

  // Paste an image (or text, outside the text fields) anywhere in the dialog.
  useEffect(() => {
    function paste(event: ClipboardEvent) {
      const image = firstImage(event.clipboardData?.files)
      if (image && (!editing || editing.type === 'highlight')) {
        event.preventDefault()
        setType('highlight')
        void openPhoto({ file: image, method: 'paste-image' })
        return
      }
      const target = event.target as HTMLElement | null
      const pasted = event.clipboardData?.getData('text/plain')?.trim()
      if (pasted && !target?.closest('input, textarea')) {
        event.preventDefault()
        const add = (current: string) => current.trim() ? current.trimEnd() + '\n\n' + pasted : pasted
        if (typeRef.current === 'note') { setNoteText(add); return }
        setText(add)
        setTextMethod('paste-text')
      }
    }
    window.addEventListener('paste', paste)
    return () => window.removeEventListener('paste', paste)
  }, [])

  // Removes the photo and any text read from it, so another can be taken or chosen.
  // Removes the photo, and the text read from it unless the reader has since changed that text.
  function removePhoto() {
    reader.current?.abort()
    setText(current => ocr && current === ocr.built ? '' : current)
    setOcr(null); setPhoto(null); setSavedAssetId(undefined); setError('')
  }

  async function readText(current: Photo) {
    reader.current?.abort()
    const controller = new AbortController()
    reader.current = controller
    setError(''); setOcr(null); setProgress({ stage: 'loading', progress: 0 })
    try {
      const prepared = await renderForOcr(current.bitmap, 0, fullCrop)
      const result = await recognize(prepared.blob, { signal: controller.signal, onProgress: setProgress })
      // Stray marks from the page edge or gutter are left out of the passage.
      const built = combine(result.paragraphs.filter(paragraph => !likelyNoise(paragraph)))
      if (!built) setError("Couldn't find text in this photo. Type the passage instead, or try another photo.")
      // The reading fills an empty passage or replaces text read from an earlier photo.
      setText(previous => !previous.trim() || previous === ocr?.built ? built : previous)
      setOcr({ result, built })
    } catch (cause) {
      if (!(cause instanceof OcrCancelledError)) setError(errorText(cause, 'Could not read the photo.'))
    } finally {
      if (reader.current === controller) { reader.current = null; setProgress(null) }
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (locked || !bookId || (isHighlight && reading)) return
    setError(''); setBusy(true)
    const place = { pageNumber: page.trim() ? Number(page) : undefined, chapter: chapter.trim() || undefined }
    // A title the reader set is kept; a generated one follows the text.
    const title = (content: string) => editing && !isDerivedTitle(editing, passage) ? editing.title : deriveTitle(content)
    let assetId: string | undefined
    try {
      if (!isHighlight) {
        saved(editing ? await notebook.updateEntry(editing.id, { content: noteText, ...place, title: title(noteText) })
          : await notebook.createEntry({ bookId, type: 'note', content: noteText, ...place }))
        close()
        return
      }
      if (photo) {
        const stored = await render(photo.bitmap, { rotation: 0, crop: fullCrop, maxEdge: storedEdge })
        assetId = (await notebook.saveAsset(bookId, stored.blob, stored)).id
      }
      const recognition = ocr && { originalOcrText: ocr.result.text || undefined, recognition: { engine: 'tesseract' as const,
        language: ocr.result.language, confidence: ocr.result.confidence, durationMs: ocr.result.durationMs } }
      if (editing && !passage) {
        saved(await notebook.updateEntry(editing.id, { content: note }))
      } else if (editing && passage) {
        const nextPassage = await notebook.updatePassage(passage.id, { correctedText: text, ...place, ...recognition,
          ...(photo ? { assetId } : !savedAssetId && passage.assetId ? { assetId: undefined } : {}) })
        assetId = undefined
        saved(await notebook.updateEntry(editing.id, { content: note, title: title(text) }), nextPassage)
      } else {
        const created = await notebook.createPassage({ bookId, correctedText: text, captureMethod: photo ? photo.method : textMethod,
          assetId, ...place, ...recognition })
        assetId = undefined
        saved(await notebook.createEntry({ bookId, type: 'highlight', content: note, passageIds: [created.id] }), created)
      }
      close()
    } catch (cause) {
      if (assetId) void notebook.discardAsset(assetId).catch(() => undefined)
      setError(errorText(cause, `Could not save the ${type}.`))
      setBusy(false)
    }
  }

  const status = opening ? 'Opening photo…'
    : reading ? (progress.stage === 'loading' ? 'Preparing the text reader…' : 'Reading text…') + ' ' + Math.round(progress.progress * 100) + '%'
    : ''
  const hasPhoto = Boolean(photo || savedAssetId)
  const showCapture = isHighlight && !hasPhoto && !opening
  const canSave = Boolean(bookId) && (isHighlight ? !reading && Boolean(text.trim()) : Boolean(noteText.trim()))
  // Adding is headed by the book alone; editing says what is being edited, with the book below.
  const title = editing ? 'Edit ' + type : book?.book.title ?? 'Choose a book'
  const description = editing ? book?.book.title : undefined
  const cancel = () => { if (!busy) close() }
  const save = <Button type="submit" form={formId} disabled={locked || !canSave} aria-busy={busy}>{busy ? <Spinner /> : null} Save</Button>
  const detailValue = (detail: Detail) => detail === 'page' ? page : chapter
  const setDetailValue = (detail: Detail) => detail === 'page' ? setPage : setChapter
  // Both are numbers, so phones show the number pad. The x clears the value; on phones Done closes the drawer.
  const detailField = (detail: Detail) => <div className="flex items-center gap-2">
    <InputGroup className="min-w-0 flex-1">
      <InputGroupInput aria-label={detail === 'page' ? 'Page number' : 'Chapter number'} type="number" inputMode="numeric"
        min={1} max={detail === 'page' ? notebookLimits.page : undefined} autoFocus
        className="tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        value={detailValue(detail)} onChange={event => setDetailValue(detail)(event.target.value)}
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
    : <label key={detail} className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'shrink-0 cursor-text focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50')}>
      <Icon aria-hidden="true" />{detail === 'page' ? 'Page' : 'Chapter'}
      <input aria-label={detail === 'page' ? 'Page number' : 'Chapter number'} type="number" inputMode="numeric" min={1}
        max={detail === 'page' ? notebookLimits.page : undefined} disabled={busy}
        style={{ width: Math.max(1, detailValue(detail).length) + 1 + 'ch' }}
        className="min-w-0 bg-transparent tabular-nums outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        value={detailValue(detail)} onChange={event => setDetailValue(detail)(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() } }} />
    </label>
  const detailEditor = phone && openDetail && <Modal drawer="mobile" compact title={openDetail === 'page' ? 'Page' : 'Chapter'}
    close={() => setOpenDetail(undefined)}>
    {detailField(openDetail)}
  </Modal>
  const bar = <div className="grid gap-3">
    {isHighlight && (hasPhoto || opening) && <div className="flex items-center gap-3">
      <div className="relative shrink-0">
        {thumbnail ? <img src={thumbnail} alt="Photo of the page" className="h-14 w-11 rounded-md object-cover" />
          : <span className="flex h-14 w-11 items-center justify-center rounded-md bg-muted"><Spinner /></span>}
        {hasPhoto && <Button variant="secondary" size="icon-xs" className="absolute -top-2 -right-2 rounded-full shadow-sm" disabled={busy}
          aria-label="Remove photo" onClick={removePhoto}><XIcon /></Button>}
      </div>
      <div className="grid min-w-0 flex-1 gap-2" role="status" aria-live="polite">
        {status && <p className="text-sm">{status}</p>}
        {reading && <Progress value={progress.progress * 100} aria-label="Text reading progress" />}
      </div>
    </div>}
    {/* The highlight's note sits just above the buttons, at the bottom like the bar itself. */}
    {isHighlight && noteShown && <Textarea ref={noteRef} aria-label="Your note on this passage" autoFocus={focusNote} className="max-h-[30dvh] min-h-16"
      value={note} maxLength={notebookLimits.text} placeholder="Your note" onChange={event => setNote(event.target.value)} />}
    {/* One row that scrolls sideways when the labels get long. */}
    <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-0.5 [scrollbar-width:none]">
      {showCapture && <Button variant="outline" size="sm" className="shrink-0" disabled={busy} onClick={() => pickerRef.current?.click()}><ScanText /> Scan text</Button>}
      {detailButton('page', File, page.trim() ? 'Page ' + page.trim() : 'Page')}
      {detailButton('chapter', BookOpen, chapter.trim() ? 'Chapter ' + chapter.trim() : 'Chapter')}
      {isHighlight && !noteShown && <Button variant="outline" size="sm" className="shrink-0" disabled={busy}
        onClick={() => { setNoteShown(true); setFocusNote(true) }}><PenLine /> Note</Button>}
    </div>
  </div>
  // The text fills the form without a border; on phones the button bar floats above the keyboard.
  const writing = 'min-h-[40dvh] flex-1 resize-none rounded-none border-0 bg-transparent px-0 py-1 text-base shadow-none focus-visible:border-0 focus-visible:ring-0 dark:bg-transparent md:text-base'
  const form = <>
    <form id={formId} style={pageRoot ? { paddingBottom: barHeight + 16 } : undefined}
      className={cn('flex flex-1 flex-col gap-4 rounded-lg', dragging && 'outline-2 outline-offset-4 outline-primary outline-dashed')}
      onSubmit={event => void submit(event)}
      onDragOver={event => { if (isHighlight && event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDragging(true) } }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false) }}
      onDrop={event => {
        const image = firstImage(event.dataTransfer.files)
        setDragging(false)
        if (!image || !isHighlight) return
        event.preventDefault()
        void openPhoto({ file: image, method: 'drop' })
      }}>
      {!editing && <Tabs value={type} onValueChange={value => { if (value === 'highlight' || value === 'note') { setType(value); setError('') } }}>
        <TabsList aria-label="Entry type" className="w-full">
          <TabsTrigger value="highlight" disabled={busy}><Highlighter /> Highlight</TabsTrigger>
          <TabsTrigger value="note" disabled={busy}><NotebookPen /> Note</TabsTrigger>
        </TabsList>
      </Tabs>}
      {chooseBook && !editing && <BookPicker entries={entries} value={bookId} disabled={locked} change={setBookId} />}
      <PhotoInput inputRef={pickerRef} choose={source => void openPhoto(source)} />
      {/* The placeholders say what each box is for; the labels stay for screen readers. */}
      {isHighlight ? <Textarea aria-label="Passage" className={cn(writing, 'font-serif placeholder:font-sans')} value={text} disabled={reading}
        maxLength={notebookLimits.text} placeholder="The author's words. Read from a photo, pasted, or typed."
        onChange={event => setText(event.target.value)} />
      : <Textarea aria-label="Note" className={writing} value={noteText} maxLength={notebookLimits.text}
        placeholder="A reflection, question or idea" onChange={event => setNoteText(event.target.value)} />}
      {/* The reader's own note sits in a card, apart from the author's words. */}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {pageRoot ? <div ref={barRef} className="fixed inset-x-0 z-10 border-t bg-background/95 px-4 pt-3 backdrop-blur"
        style={{ bottom: visible?.below ?? 0, paddingBottom: visible?.below ? 12 : 'max(12px, env(safe-area-inset-bottom))' }}>{bar}</div>
        : bar}
    </form>
    {detailEditor}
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
  return <FormField label="Book">{id => <Popover modal open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      <Button id={id} variant="outline" disabled={disabled} className="h-auto min-h-20 w-full justify-start gap-3 rounded-xl px-3 py-2 text-left">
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
  </Popover>}</FormField>
}
