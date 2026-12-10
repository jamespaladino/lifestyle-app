// Passage capture: photograph a page (or upload, drop or paste an image) and its text is read on the
// device, then correct the passage and save it as a highlight. Text-only capture uses the same form.
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import type { Entry } from '@/library'
import type { NotebookRepository } from '@/notebook'
import { notebookLimits, type CaptureMethod, type NotebookEntry, type Passage } from '@/notebook/types'
import { decode, firstImage, fullCrop, render, renderForOcr, storedEdge } from '@/capture/image'
import { combine, likelyNoise, OcrCancelledError, recognize, type OcrProgress, type OcrResult } from '@/capture/ocr'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { FormField, Modal } from './common'
import { cn } from '@/lib/utils'
import { Camera, Highlighter, NotebookPen, XIcon } from 'lucide-react'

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

export function CaptureDialog({ notebook, book, initial, close, saved }: {
  notebook: NotebookRepository; book: Entry; initial?: PhotoSource; close: () => void
  saved: (entry: NotebookEntry, passage?: Passage) => void
}) {
  const formId = useId()
  const reader = useRef<AbortController | null>(null)
  const pickerRef = useRef<HTMLInputElement>(null)
  const [photo, setPhoto] = useState<Photo | null>(null)
  const [opening, setOpening] = useState(Boolean(initial))
  const [thumbnail, setThumbnail] = useState<string>()
  const [progress, setProgress] = useState<OcrProgress | null>(null)
  const [ocr, setOcr] = useState<{ result: OcrResult; built: string } | null>(null)
  const [text, setText] = useState('')
  const [textMethod, setTextMethod] = useState<'manual' | 'paste-text'>('manual')
  const [type, setType] = useState<'highlight' | 'note'>('highlight')
  const isHighlight = type === 'highlight'
  const typeRef = useRef(type)
  typeRef.current = type
  const [note, setNote] = useState('')
  const [noteText, setNoteText] = useState('')
  const [page, setPage] = useState('')
  const [chapter, setChapter] = useState('')
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState('')
  const reading = progress !== null
  const locked = busy || opening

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

  // Each photo gets a thumbnail and is read straight away. Reading is local and free.
  useEffect(() => {
    if (!photo) { setThumbnail(undefined); return }
    let active = true
    let url: string | undefined
    render(photo.bitmap, { rotation: 0, crop: fullCrop, maxEdge: thumbnailEdge, quality: 0.8 }).then(({ blob }) => {
      if (!active) return
      url = URL.createObjectURL(blob)
      setThumbnail(url)
    }, () => undefined)
    void readText(photo)
    return () => { active = false; if (url) URL.revokeObjectURL(url) }
  }, [photo])

  // Paste an image (or text, outside the text fields) anywhere in the dialog.
  useEffect(() => {
    function paste(event: ClipboardEvent) {
      const image = firstImage(event.clipboardData?.files)
      if (image) {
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
  function removePhoto() {
    reader.current?.abort()
    setText(current => ocr && current === ocr.built ? '' : current)
    setOcr(null); setPhoto(null); setError('')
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
      // The reading replaces text from an earlier photo, and is added after anything typed.
      setText(previous => !previous.trim() || previous === ocr?.built ? built
        : built && !previous.includes(built) ? previous.trimEnd() + '\n\n' + built : previous)
      setOcr({ result, built })
    } catch (cause) {
      if (!(cause instanceof OcrCancelledError)) setError(errorText(cause, 'Could not read the photo.'))
    } finally {
      if (reader.current === controller) { reader.current = null; setProgress(null) }
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (locked || (isHighlight && reading)) return
    setError(''); setBusy(true)
    const place = { pageNumber: page.trim() ? Number(page) : undefined, chapter: chapter.trim() || undefined }
    if (!isHighlight) {
      try {
        saved(await notebook.createEntry({ bookId: book.id, type: 'note', content: noteText, ...place }))
        close()
      } catch (cause) {
        setError(errorText(cause, 'Could not save the note.'))
        setBusy(false)
      }
      return
    }
    let assetId: string | undefined
    try {
      if (photo) {
        const stored = await render(photo.bitmap, { rotation: 0, crop: fullCrop, maxEdge: storedEdge })
        assetId = (await notebook.saveAsset(book.id, stored.blob, stored)).id
      }
      const passage = await notebook.createPassage({
        bookId: book.id, correctedText: text, captureMethod: photo ? photo.method : textMethod, assetId,
        originalOcrText: ocr?.result.text || undefined, ...place,
        ...(ocr && { recognition: { engine: 'tesseract' as const, language: ocr.result.language, confidence: ocr.result.confidence,
          durationMs: ocr.result.durationMs } }),
      })
      assetId = undefined
      const entry = await notebook.createEntry({ bookId: book.id, type: 'highlight', content: note, passageIds: [passage.id] })
      saved(entry, passage)
      close()
    } catch (cause) {
      if (assetId) void notebook.discardAsset(assetId).catch(() => undefined)
      setError(errorText(cause, 'Could not save the passage.'))
      setBusy(false)
    }
  }

  const status = opening ? 'Opening photo…'
    : reading ? (progress.stage === 'loading' ? 'Preparing the text reader…' : 'Reading text…') + ' ' + Math.round(progress.progress * 100) + '%'
    : ''
  const canSave = isHighlight ? !reading && Boolean(text.trim()) : Boolean(noteText.trim())
  return <Modal title="Add to Notebook" description={book.book.title} close={() => { if (!busy) close() }}
    footer={<div className="flex w-full items-center gap-2">
      <Button variant="outline" className="ml-auto" disabled={busy} onClick={close}>Cancel</Button>
      <Button type="submit" form={formId} disabled={locked || !canSave} aria-busy={busy}>{busy ? <Spinner /> : null} Save {type}</Button>
    </div>}>
    <form id={formId} className={cn('grid gap-5 rounded-lg', dragging && 'outline-2 outline-offset-4 outline-primary outline-dashed')}
      onSubmit={event => void submit(event)}
      onDragOver={event => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDragging(true) } }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false) }}
      onDrop={event => {
        const image = firstImage(event.dataTransfer.files)
        setDragging(false)
        if (!image) return
        event.preventDefault()
        setType('highlight')
        void openPhoto({ file: image, method: 'drop' })
      }}>
      <Tabs value={type} onValueChange={value => { if (value === 'highlight' || value === 'note') { setType(value); setError('') } }}>
        <TabsList aria-label="Entry type" className="w-full">
          <TabsTrigger value="highlight" disabled={busy}><Highlighter /> Highlight</TabsTrigger>
          <TabsTrigger value="note" disabled={busy}><NotebookPen /> Note</TabsTrigger>
        </TabsList>
      </Tabs>
      <PhotoInput inputRef={pickerRef} choose={source => void openPhoto(source)} />
      {isHighlight && !photo && !opening && <Button variant="outline" className="w-full" disabled={busy}
        onClick={() => pickerRef.current?.click()}><Camera /> Capture</Button>}
      {isHighlight && (photo || opening) && <div className="flex items-center gap-3">
        <div className="relative shrink-0">
          {thumbnail ? <img src={thumbnail} alt="Photo of the page" className="h-20 w-16 rounded-md object-cover" />
            : <span className="flex h-20 w-16 items-center justify-center rounded-md bg-muted"><Spinner /></span>}
          {photo && <Button variant="secondary" size="icon-xs" className="absolute -top-2 -right-2 rounded-full shadow-sm" disabled={busy}
            aria-label="Remove photo" onClick={removePhoto}><XIcon /></Button>}
        </div>
        <div className="grid min-w-0 flex-1 gap-2" role="status" aria-live="polite">
          {status && <p className="text-sm">{status}</p>}
          {reading && <Progress value={progress.progress * 100} aria-label="Text reading progress" />}
          {reading && progress.stage === 'loading' && <p className="text-xs text-muted-foreground">The first time, this downloads the English reading model (about 10 MB).</p>}
        </div>
      </div>}
      {isHighlight ? <FormField label="Passage">{id => <Textarea id={id} rows={9} className="max-h-[50dvh] min-h-40 font-serif" value={text} disabled={reading}
        maxLength={notebookLimits.text} placeholder="The author's words. Read from a photo, pasted, or typed."
        onChange={event => setText(event.target.value)} />}</FormField>
      : <FormField label="Note">{id => <Textarea id={id} rows={9} className="max-h-[50dvh] min-h-40" value={noteText} maxLength={notebookLimits.text}
        placeholder="A reflection, question or idea" onChange={event => setNoteText(event.target.value)} />}</FormField>}
      <div className="grid grid-cols-[6rem_1fr] gap-3">
        <FormField label="Page">{id => <Input id={id} type="number" inputMode="numeric" min={1} max={notebookLimits.page} placeholder="—"
          className="tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          value={page} onChange={event => setPage(event.target.value)} />}</FormField>
        <FormField label="Chapter">{id => <Input id={id} value={chapter} maxLength={notebookLimits.chapter} placeholder="Optional"
          onChange={event => setChapter(event.target.value)} />}</FormField>
      </div>
      {isHighlight && <FormField label="Your note">{id => <Textarea id={id} rows={3} value={note} maxLength={notebookLimits.text} placeholder="Optional"
        onChange={event => setNote(event.target.value)} />}</FormField>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </form>
  </Modal>
}
