// Passage capture: snap a page, tap the paragraphs you want, then save them as a highlight (or ask about them).
// The page is read on the device as soon as the photo opens. The saved photo is cropped to the chosen
// paragraphs automatically; manual crop and rotation sit behind "Adjust photo" for when a reading fails.
import { Camera, ChevronDown, Crop as CropIcon, ImageUp, MessagesSquare, PenLine, RotateCcw, RotateCw, ScanText, Trash2 } from 'lucide-react'
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import type { Entry } from '@/library'
import type { NotebookRepository } from '@/notebook'
import { notebookLimits, type CaptureMethod, type NotebookEntry, type Passage } from '@/notebook/types'
import {
  clampCrop, cropAround, decode, firstImage, fullCrop, isFullCrop, previewEdge, render, renderForOcr, rotate, storedEdge, type Crop, type Rotation,
} from '@/capture/image'
import { combine, likelyNoise, OcrCancelledError, poorConfidence, recognize, type OcrProgress, type OcrResult } from '@/capture/ocr'
import { useCapturePreferences } from '@/capture/preferences'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { FormField, Modal } from './common'
import { cn } from '@/lib/utils'

export type PhotoSource = { file: File; method: Extract<CaptureMethod, 'camera' | 'upload' | 'drop' | 'paste-image'> }
export type CaptureStart = { photo?: PhotoSource; text?: string }
export type CapturedPassage = { entry: NotebookEntry; passage: Passage }
type Photo = { bitmap: ImageBitmap; method: PhotoSource['method']; serial: number }
// One reading of one photo at one rotation and crop.
type Reading = { key: string; crop: Crop; result: OcrResult; levelled: boolean }

const readingKey = (photo: Photo, rotation: Rotation, crop: Crop) =>
  [photo.serial, rotation, crop.x, crop.y, crop.width, crop.height].map(value => typeof value === 'number' ? value.toFixed(3) : value).join(':')
const seconds = (ms: number) => (ms / 1000).toFixed(1) + ' s'
let photoSerial = 0

const errorText = (cause: unknown, fallback: string) => cause instanceof Error ? cause.message : fallback

// Hidden file inputs for the camera and the photo library. `capture` opens the rear camera on phones.
export function PhotoInputs({ cameraRef, uploadRef, choose }: {
  cameraRef: React.RefObject<HTMLInputElement | null>; uploadRef: React.RefObject<HTMLInputElement | null>; choose: (source: PhotoSource) => void
}) {
  const pick = (method: PhotoSource['method']) => (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = firstImage(event.target.files)
    event.target.value = ''
    if (file) choose({ file, method })
  }
  return <>
    <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={pick('camera')} />
    <input ref={uploadRef} type="file" accept="image/*" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={pick('upload')} />
  </>
}

// The page of the newest passage or note captured in this book, as a starting suggestion.
async function lastPage(notebook: NotebookRepository, bookId: string) {
  const recent = (await notebook.listEntries(bookId)).slice(0, 10)
  const passages = new Map((await notebook.getPassages(recent.flatMap(entry => entry.passageIds))).map(passage => [passage.id, passage]))
  for (const entry of recent) {
    const page = entry.pageNumber ?? entry.passageIds.map(id => passages.get(id)?.pageNumber).find(Boolean)
    if (page) return page
  }
}

export function CaptureDialog({ notebook, book, start, close, saved, ask }: {
  notebook: NotebookRepository; book: Entry; start?: CaptureStart; close: () => void
  saved: (captured: CapturedPassage) => void
  // With `ask`, the reader can save the passage and go straight into a conversation about it.
  ask?: (captured: CapturedPassage) => void
}) {
  const formId = useId()
  const preferences = useCapturePreferences()
  const cameraRef = useRef<HTMLInputElement>(null)
  const uploadRef = useRef<HTMLInputElement>(null)
  const passageField = useRef<HTMLTextAreaElement>(null)
  const cropArea = useRef<HTMLDivElement>(null)
  const reader = useRef<AbortController | null>(null)
  const [photo, setPhoto] = useState<Photo | null>(null)
  const [opening, setOpening] = useState(Boolean(start?.photo))
  const [rotation, setRotation] = useState<Rotation>(0)
  const [crop, setCrop] = useState<Crop>(fullCrop)
  const [adjusting, setAdjusting] = useState(false)
  const [preview, setPreview] = useState<string>()
  const [ocr, setOcr] = useState<Reading | null>(null)
  const [selected, setSelected] = useState<number[]>([])
  const [progress, setProgress] = useState<OcrProgress | null>(null)
  // Typing mode: the passage is free text rather than the chosen paragraphs.
  const [typing, setTyping] = useState(!start?.photo)
  const [text, setText] = useState(start?.text ?? '')
  const [textMethod, setTextMethod] = useState<'manual' | 'paste-text'>(start?.text ? 'paste-text' : 'manual')
  const [page, setPage] = useState('')
  const [chapter, setChapter] = useState('')
  const [note, setNote] = useState('')
  const [keepPhoto, setKeepPhoto] = useState(preferences.keepPhotos)
  const [busy, setBusy] = useState<'save' | 'ask' | null>(null)
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState('')
  const locked = Boolean(busy) || opening
  const reading = progress !== null
  const stale = Boolean(photo && ocr && ocr.key !== readingKey(photo, rotation, crop))
  const paragraphs = ocr?.result.paragraphs ?? []
  const passageText = typing ? text : combine(selected.map(index => paragraphs[index]))
  const poor = Boolean(ocr && !stale && (!ocr.result.text || ocr.result.confidence < poorConfidence))

  useEffect(() => {
    let active = true
    lastPage(notebook, book.id).then(found => { if (active && found) setPage(current => current || String(found)) }, () => undefined)
    return () => { active = false }
  }, [notebook, book.id])

  async function usePhoto({ file, method }: PhotoSource) {
    setOpening(true); setError('')
    try {
      const bitmap = await decode(file)
      reader.current?.abort()
      setPhoto({ bitmap, method, serial: ++photoSerial })
      setRotation(0); setCrop(fullCrop); setAdjusting(false)
      setOcr(null); setSelected([])
      setTyping(false)
    } catch (cause) { setError(errorText(cause, 'Could not open the photo.')) }
    finally { setOpening(false) }
  }

  function removePhoto() {
    reader.current?.abort()
    setPhoto(null); setOcr(null); setAdjusting(false)
    setText(current => current || passageText)
    setTyping(true)
  }

  useEffect(() => { if (start?.photo) void usePhoto(start.photo) }, [])
  useEffect(() => () => reader.current?.abort(), [])
  // Releases each decoded photo once it is replaced, removed, or the dialog closes.
  useEffect(() => () => photo?.bitmap.close(), [photo])
  // Each new photo is read straight away. Reading is local and free.
  useEffect(() => { if (photo) void readText() }, [photo])

  // A rotated, display-sized copy of the photo for the thumbnail and the crop box.
  useEffect(() => {
    if (!photo) { setPreview(undefined); return }
    let active = true
    let url: string | undefined
    render(photo.bitmap, { rotation, crop: fullCrop, maxEdge: previewEdge, quality: 0.8 }).then(({ blob }) => {
      if (!active) return
      url = URL.createObjectURL(blob)
      setPreview(url)
    }, cause => { if (active) setError(errorText(cause, 'Could not show the photo.')) })
    return () => { active = false; if (url) URL.revokeObjectURL(url) }
  }, [photo, rotation])

  // Paste an image (or text, outside the text fields) anywhere in the dialog.
  useEffect(() => {
    function paste(event: ClipboardEvent) {
      const image = firstImage(event.clipboardData?.files)
      if (image) {
        event.preventDefault()
        void usePhoto({ file: image, method: 'paste-image' })
        return
      }
      const target = event.target as HTMLElement | null
      const pasted = event.clipboardData?.getData('text/plain')?.trim()
      if (pasted && !target?.closest('input, textarea')) {
        event.preventDefault()
        setText(current => current.trim() ? current.trimEnd() + '\n\n' + pasted : pasted)
        setTextMethod('paste-text')
        setTyping(true)
      }
    }
    window.addEventListener('paste', paste)
    return () => window.removeEventListener('paste', paste)
  }, [])

  async function readText() {
    if (!photo) return
    const key = readingKey(photo, rotation, crop)
    if (ocr?.key === key) return
    reader.current?.abort()
    const controller = new AbortController()
    reader.current = controller
    setError(''); setProgress({ stage: 'loading', progress: 0 })
    try {
      const prepared = await renderForOcr(photo.bitmap, rotation, crop)
      const result = await recognize(prepared.blob, { signal: controller.signal, onProgress: setProgress, size: prepared })
      setOcr({ key, crop, result, levelled: prepared.levelled })
      setSelected(result.paragraphs.flatMap((paragraph, index) => likelyNoise(paragraph) ? [] : [index]))
      if (!result.text) setTyping(true)
      else setAdjusting(false)
    } catch (cause) {
      if (!(cause instanceof OcrCancelledError)) setError(errorText(cause, 'Could not read the photo.'))
    } finally {
      if (reader.current === controller) { reader.current = null; setProgress(null) }
    }
  }

  function editText() {
    setText(passageText)
    setTyping(true)
    requestAnimationFrame(() => passageField.current?.focus())
  }

  function toggle(index: number) {
    setSelected(current => current.includes(index) ? current.filter(item => item !== index) : [...current, index].sort((a, b) => a - b))
  }

  // The crop saved with the passage: around the chosen paragraphs, unless the reader is typing.
  function storedCrop() {
    if (!ocr || stale || typing) return crop
    const boxes = selected.flatMap(index => paragraphs[index]?.box ?? [])
    return boxes.length === selected.length ? cropAround(boxes, ocr.crop) : ocr.crop
  }

  async function save(then: 'save' | 'ask') {
    if (locked || reading || !passageText.trim()) return
    setError(''); setBusy(then)
    let assetId: string | undefined
    try {
      if (photo && keepPhoto) {
        const stored = await render(photo.bitmap, { rotation, crop: storedCrop(), maxEdge: storedEdge })
        assetId = (await notebook.saveAsset(book.id, stored.blob, stored)).id
      }
      const passage = await notebook.createPassage({
        bookId: book.id, correctedText: passageText, captureMethod: photo ? photo.method : textMethod, assetId,
        originalOcrText: ocr?.result.text || undefined, pageNumber: page.trim() ? Number(page) : undefined, chapter: chapter.trim() || undefined,
        ...(ocr && { recognition: { engine: 'tesseract' as const, language: ocr.result.language, confidence: ocr.result.confidence,
          durationMs: ocr.result.durationMs } }),
      })
      assetId = undefined
      const entry = await notebook.createEntry({ bookId: book.id, type: 'highlight', content: note, passageIds: [passage.id] })
      if (then === 'ask' && ask) ask({ entry, passage })
      else saved({ entry, passage })
      close()
    } catch (cause) {
      if (assetId) void notebook.discardAsset(assetId).catch(() => undefined)
      setError(errorText(cause, 'Could not save the passage.'))
      setBusy(null)
    }
  }

  const canSave = !locked && !reading && Boolean(passageText.trim())
  return <Modal title="Capture a passage" description={book.book.title} close={() => { if (!busy) close() }}
    footer={<div className="flex w-full items-center gap-2">
      <span role="status" className="sr-only">{opening ? 'Opening photo…' : reading ? 'Reading text from photo…' : busy ? 'Saving…' : ''}</span>
      <Button type="submit" form={formId} variant={ask ? 'outline' : 'default'} className="flex-1 sm:flex-none" disabled={!canSave} aria-busy={busy === 'save'}>
        {busy === 'save' && <Spinner />} Save highlight
      </Button>
      {ask && <Button className="flex-1 sm:flex-none" disabled={!canSave} aria-busy={busy === 'ask'} onClick={() => void save('ask')}>
        {busy === 'ask' ? <Spinner /> : <MessagesSquare />} Ask
      </Button>}
    </div>}>
    <form id={formId} className={cn('grid gap-4 rounded-lg', dragging && 'outline-2 outline-offset-4 outline-primary outline-dashed')} onSubmit={(event: FormEvent) => { event.preventDefault(); void save('save') }}
      onDragOver={event => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDragging(true) } }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false) }}
      onDrop={event => {
        const image = firstImage(event.dataTransfer.files)
        setDragging(false)
        if (!image) return
        event.preventDefault()
        void usePhoto({ file: image, method: 'drop' })
      }}>
      <PhotoInputs cameraRef={cameraRef} uploadRef={uploadRef} choose={source => void usePhoto(source)} />

      <div className="flex items-end gap-3">
        {opening ? <span className="flex size-16 items-center justify-center rounded-md bg-muted" role="status" aria-label="Opening photo"><Spinner /></span>
          : photo && preview ? <button type="button" className="shrink-0 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            aria-label="Adjust photo" aria-expanded={adjusting} onClick={() => setAdjusting(value => !value)}>
            <img src={preview} alt="" className="size-16 rounded-md object-cover" />
          </button> : <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => cameraRef.current?.click()}><Camera /> Take a photo</Button>
            <Button variant="outline" size="icon" aria-label="Choose a photo" title="Choose a photo" onClick={() => uploadRef.current?.click()}><ImageUp /></Button>
          </div>}
        <FormField label="Page" className="ml-auto w-24">{id => <Input id={id} type="number" inputMode="numeric" min={1} max={notebookLimits.page} placeholder="—"
          className="tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          value={page} onChange={event => setPage(event.target.value)} />}</FormField>
      </div>

      {photo && preview && adjusting && <section aria-label="Adjust photo" className="grid gap-2">
        <CropArea ref={cropArea} src={preview} crop={crop} change={setCrop} disabled={locked} />
        <div className="flex flex-wrap items-center gap-1">
          <Button variant="ghost" size="icon-sm" aria-label="Rotate left" title="Rotate left" disabled={locked}
            onClick={() => { setRotation(value => rotate(value, -90)); setCrop(fullCrop) }}><RotateCcw /></Button>
          <Button variant="ghost" size="icon-sm" aria-label="Rotate right" title="Rotate right" disabled={locked}
            onClick={() => { setRotation(value => rotate(value, 90)); setCrop(fullCrop) }}><RotateCw /></Button>
          <Button variant="ghost" size="icon-sm" aria-label="Reset crop" title="Reset crop" disabled={locked || isFullCrop(crop)}
            onClick={() => setCrop(fullCrop)}><CropIcon /></Button>
          <Button variant="ghost" size="sm" disabled={locked} onClick={() => cameraRef.current?.click()}><Camera /> Retake</Button>
          <Button variant="ghost" size="sm" disabled={locked} onClick={() => uploadRef.current?.click()}><ImageUp /> Replace</Button>
          <Button variant="ghost" size="icon-sm" className="ml-auto" aria-label="Remove photo" title="Remove photo" disabled={locked}
            onClick={removePhoto}><Trash2 /></Button>
        </div>
        {stale && !reading && <Button variant="outline" disabled={locked} onClick={() => void readText()}><ScanText /> Read again</Button>}
      </section>}

      {reading && <div className="grid gap-2" role="status" aria-live="polite">
        <div className="flex items-center justify-between gap-2 text-sm">
          <span>{progress.stage === 'loading' ? 'Preparing the text reader…' : 'Reading the page…'} {Math.round(progress.progress * 100)}%</span>
          <Button variant="ghost" size="sm" onClick={() => reader.current?.abort()}>Cancel</Button>
        </div>
        <Progress value={progress.progress * 100} aria-label="Text reading progress" />
        {progress.stage === 'loading' && !ocr && <p className="text-xs text-muted-foreground">The first time, this downloads the English reading model (about 10 MB).</p>}
      </div>}

      {poor && !reading && <Alert>
        <AlertDescription className="grid gap-2">
          <p>{ocr?.result.text ? `This reading may contain mistakes (${ocr.result.confidence}% confidence).` : "Couldn't find text in this photo."} Try one of these:</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => cameraRef.current?.click()}><Camera /> Retake</Button>
            <Button variant="outline" size="sm" onClick={() => { setAdjusting(true); requestAnimationFrame(() => cropArea.current?.focus()) }}><CropIcon /> Adjust crop</Button>
            {!typing && <Button variant="outline" size="sm" onClick={editText}><PenLine /> Edit text</Button>}
          </div>
        </AlertDescription>
      </Alert>}

      {!typing && ocr && !stale && paragraphs.length > 0 && <section aria-label="Passage" className="grid gap-2">
        <p className="text-sm text-muted-foreground">{paragraphs.length > 1 ? 'Tap the paragraphs to keep.' : 'The passage from your photo.'}</p>
        <ul className="grid gap-2">
          {paragraphs.map((paragraph, index) => {
            const chosen = selected.includes(index)
            return <li key={index}><button type="button" aria-pressed={chosen} disabled={locked} onClick={() => toggle(index)}
              className={cn('preserve-lines w-full rounded-md border-l-2 py-2 pr-2 pl-3 text-left font-serif text-[1.05rem] leading-relaxed transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                chosen ? 'border-primary bg-accent text-foreground' : 'border-transparent text-muted-foreground hover:bg-muted')}>
              {paragraph.text}
            </button></li>
          })}
        </ul>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <button type="button" className="text-primary underline-offset-4 hover:underline" onClick={editText}>Edit text</button>
          {photo && !adjusting && <button type="button" className="text-primary underline-offset-4 hover:underline" onClick={() => setAdjusting(true)}>Adjust photo</button>}
        </div>
      </section>}

      {typing && <section aria-label="Passage" className="grid gap-2">
        <FormField label="Passage">{id => <Textarea id={id} ref={passageField} rows={8} className="max-h-[45dvh] min-h-36 font-serif" value={text}
          maxLength={notebookLimits.text} placeholder={photo ? "The author's words" : "Take a photo, or type or paste the author's words"} onChange={event => setText(event.target.value)} />}</FormField>
        {ocr && paragraphs.length > 0 && !stale && <button type="button" className="justify-self-start text-sm text-primary underline-offset-4 hover:underline"
          onClick={() => setTyping(false)}>Choose paragraphs instead (discards edits)</button>}
      </section>}

      {preferences.readingDetails && ocr && !stale && <p className="text-xs text-muted-foreground">
        Read on this device in {seconds(ocr.result.durationMs)}
        {ocr.result.loadMs !== undefined && ' (plus ' + seconds(ocr.result.loadMs) + ' to start the reader)'}
        {' · ' + ocr.result.confidence + '% confidence'}{ocr.levelled && ' · contrast enhanced'}
      </p>}

      <Collapsible className="grid gap-3">
        <CollapsibleTrigger asChild>
          <Button variant="ghost" size="sm" className="justify-self-start px-0 text-muted-foreground hover:bg-transparent [&[data-state=open]>svg]:rotate-180">
            More details <ChevronDown className="transition-transform" />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="grid gap-4">
          <FormField label="Chapter">{id => <Input id={id} value={chapter} maxLength={notebookLimits.chapter} placeholder="Optional"
            onChange={event => setChapter(event.target.value)} />}</FormField>
          <FormField label="Your note">{id => <Textarea id={id} rows={3} value={note} maxLength={notebookLimits.text} placeholder="Optional"
            onChange={event => setNote(event.target.value)} />}</FormField>
          {photo && <Field orientation="horizontal">
            <Checkbox id={formId + '-keep'} checked={keepPhoto} disabled={locked} onCheckedChange={value => setKeepPhoto(value === true)} />
            <FieldContent>
              <FieldLabel htmlFor={formId + '-keep'}>Keep the photo</FieldLabel>
              <FieldDescription>Cropped to the passage and {notebook.kind === 'cloud' ? 'synced to your account.' : 'saved in this browser only.'}</FieldDescription>
            </FieldContent>
          </Field>}
        </CollapsibleContent>
      </Collapsible>

      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </form>
  </Modal>
}

type Drag = { mode: 'move' | 'nw' | 'ne' | 'sw' | 'se'; x: number; y: number; start: Crop; rect: DOMRect }
const step = 0.02

function dragCrop({ mode, start }: Drag, dx: number, dy: number): Crop {
  if (mode === 'move') return clampCrop({ ...start, x: start.x + dx, y: start.y + dy })
  const right = start.x + start.width
  const bottom = start.y + start.height
  const min = 0.05
  const left = mode.includes('w') ? Math.min(right - min, Math.max(0, start.x + dx)) : start.x
  const top = mode.includes('n') ? Math.min(bottom - min, Math.max(0, start.y + dy)) : start.y
  const r = mode.includes('e') ? Math.max(left + min, Math.min(1, right + dx)) : right
  const b = mode.includes('s') ? Math.max(top + min, Math.min(1, bottom + dy)) : bottom
  return { x: left, y: top, width: r - left, height: b - top }
}

// The photo with a movable, resizable crop box. Arrow keys move it; Shift+arrow keys resize it.
function CropArea({ ref, src, crop, change, disabled }: {
  ref: React.Ref<HTMLDivElement>; src: string; crop: Crop; change: (crop: Crop) => void; disabled: boolean
}) {
  const frame = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)

  function begin(mode: Drag['mode']) {
    return (event: ReactPointerEvent) => {
      if (disabled || !frame.current) return
      event.preventDefault()
      event.stopPropagation()
      ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
      drag.current = { mode, x: event.clientX, y: event.clientY, start: crop, rect: frame.current.getBoundingClientRect() }
    }
  }
  function move(event: ReactPointerEvent) {
    const current = drag.current
    if (!current) return
    change(dragCrop(current, (event.clientX - current.x) / current.rect.width, (event.clientY - current.y) / current.rect.height))
  }
  const end = () => { drag.current = null }
  function key(event: KeyboardEvent) {
    const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key]
    if (!delta || disabled) return
    event.preventDefault()
    const [dx, dy] = delta
    change(event.shiftKey
      ? clampCrop({ ...crop, width: crop.width + dx, height: crop.height + dy })
      : clampCrop({ ...crop, x: crop.x + dx, y: crop.y + dy }))
  }

  const percent = (value: number) => value * 100 + '%'
  // Handles sit just inside each corner so the frame never clips them.
  const handles = [['nw', 'top-0 left-0 items-start justify-start cursor-nwse-resize'], ['ne', 'top-0 right-0 items-start justify-end cursor-nesw-resize'],
    ['sw', 'bottom-0 left-0 items-end justify-start cursor-nesw-resize'], ['se', 'right-0 bottom-0 items-end justify-end cursor-nwse-resize']] as const
  return <div className="flex justify-center rounded-xl bg-muted p-2">
    <div ref={frame} className="relative inline-block touch-none overflow-hidden rounded-md select-none">
      <img src={src} alt="Photo of the page" draggable={false} className="block max-h-[50dvh] w-auto max-w-full" />
      {/* The scrim outside the crop box dims what will be cut away, as photo editors do. */}
      <div ref={ref} role="group" tabIndex={disabled ? -1 : 0} aria-label="Crop area. Drag to move, drag a corner to resize. Arrow keys move it; Shift and arrow keys resize it."
        className="absolute cursor-move border-2 border-background shadow-[0_0_0_9999px_rgb(0_0_0/0.45)] outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        style={{ left: percent(crop.x), top: percent(crop.y), width: percent(crop.width), height: percent(crop.height) }}
        onPointerDown={begin('move')} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onKeyDown={key}>
        {handles.map(([mode, position]) => <span key={mode} aria-hidden="true" className={'absolute flex size-7 p-0.5 ' + position}
          onPointerDown={begin(mode)} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
          <span className="size-3 rounded-full border-2 border-primary bg-background" />
        </span>)}
      </div>
    </div>
  </div>
}
