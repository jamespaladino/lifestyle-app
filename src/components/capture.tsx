// Passage capture: photograph a page (or upload, drop or paste an image), crop and rotate it,
// then correct the passage text and save it as a highlight. Text-only capture uses the same form.
import { Camera, Crop as CropIcon, ImageUp, RotateCcw, RotateCw, ScanText, Trash2 } from 'lucide-react'
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import type { Entry } from '@/library'
import type { NotebookRepository } from '@/notebook'
import { notebookLimits, type CaptureMethod, type NotebookEntry, type Passage } from '@/notebook/types'
import {
  clampCrop, decode, firstImage, fullCrop, isFullCrop, previewEdge, render, rotate, storedEdge, type Crop, type Rotation,
} from '@/capture/image'
import { recognize } from '@/capture/ocr'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { FormField, Modal } from './common'
import { cn } from '@/lib/utils'

export type PhotoSource = { file: File; method: Extract<CaptureMethod, 'camera' | 'upload' | 'drop' | 'paste-image'> }
type Photo = { bitmap: ImageBitmap; method: PhotoSource['method'] }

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

export function CaptureDialog({ notebook, book, initial, close, saved }: {
  notebook: NotebookRepository; book: Entry; initial?: PhotoSource; close: () => void
  saved: (entry: NotebookEntry, passage: Passage) => void
}) {
  const formId = useId()
  const cameraRef = useRef<HTMLInputElement>(null)
  const uploadRef = useRef<HTMLInputElement>(null)
  const [photo, setPhoto] = useState<Photo | null>(null)
  const [opening, setOpening] = useState(Boolean(initial))
  const [rotation, setRotation] = useState<Rotation>(0)
  const [crop, setCrop] = useState<Crop>(fullCrop)
  const [preview, setPreview] = useState<string>()
  const [keepPhoto, setKeepPhoto] = useState(true)
  const [text, setText] = useState('')
  const [textMethod, setTextMethod] = useState<'manual' | 'paste-text'>('manual')
  const [ocrText, setOcrText] = useState<string>()
  const [note, setNote] = useState('')
  const [page, setPage] = useState('')
  const [chapter, setChapter] = useState('')
  const [reading, setReading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState('')
  const locked = busy || opening

  async function usePhoto({ file, method }: PhotoSource) {
    setOpening(true); setError('')
    try {
      const bitmap = await decode(file)
      setPhoto({ bitmap, method })
      setRotation(0)
      setCrop(fullCrop)
      setKeepPhoto(true)
    } catch (cause) { setError(errorText(cause, 'Could not open the photo.')) }
    finally { setOpening(false) }
  }

  function removePhoto() {
    setPhoto(null)
    setCrop(fullCrop)
  }

  useEffect(() => { if (initial) void usePhoto(initial) }, [])
  // Releases each decoded photo once it is replaced, removed, or the dialog closes.
  useEffect(() => () => photo?.bitmap.close(), [photo])

  // A rotated, display-sized copy of the photo; the crop box sits over it.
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
      }
    }
    window.addEventListener('paste', paste)
    return () => window.removeEventListener('paste', paste)
  }, [])

  async function readText() {
    if (!photo) return
    setReading(true); setError('')
    try {
      const { blob } = await render(photo.bitmap, { rotation, crop, maxEdge: storedEdge, grayscale: true, type: 'image/png' })
      const found = await recognize(blob)
      if (!found) setError("Couldn't find any text. Try cropping closer to the passage, rotating it upright, or retaking the photo in better light.")
      else {
        setOcrText(found)
        setText(current => current.trim() ? current.trimEnd() + '\n\n' + found : found)
      }
    } catch (cause) { setError(errorText(cause, 'Could not read the photo.')) }
    finally { setReading(false) }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (locked || reading) return
    setError(''); setBusy(true)
    let assetId: string | undefined
    try {
      if (photo && keepPhoto) {
        const stored = await render(photo.bitmap, { rotation, crop, maxEdge: storedEdge })
        assetId = (await notebook.saveAsset(book.id, stored.blob, stored)).id
      }
      const passage = await notebook.createPassage({
        bookId: book.id, correctedText: text, captureMethod: photo ? photo.method : textMethod, assetId,
        originalOcrText: ocrText, pageNumber: page.trim() ? Number(page) : undefined, chapter: chapter.trim() || undefined,
        ...(ocrText && { recognition: { engine: 'tesseract' as const, language: 'eng' } }),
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

  return <Modal title="Capture a passage" description={book.book.title} wide close={() => { if (!busy) close() }}
    footer={<div className="flex w-full items-center gap-2">
      <span role="status" className="sr-only">{opening ? 'Opening photo…' : reading ? 'Reading text from photo…' : busy ? 'Saving…' : ''}</span>
      <Button variant="outline" className="ml-auto" disabled={busy} onClick={close}>Cancel</Button>
      <Button type="submit" form={formId} disabled={locked || reading || !text.trim()} aria-busy={busy}>{busy ? <Spinner /> : null} Save highlight</Button>
    </div>}>
    <form id={formId} className="grid gap-5 md:grid-cols-2" onSubmit={event => void submit(event)}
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
      <section aria-label="Photo" className="grid content-start gap-3">
        {photo && preview ? <>
          <CropArea src={preview} crop={crop} change={setCrop} disabled={locked} />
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
          <Button variant="outline" disabled={locked || reading} onClick={() => void readText()}>
            {reading ? <Spinner /> : <ScanText />} {reading ? 'Reading text…' : 'Read text from photo'}
          </Button>
          <Field orientation="horizontal">
            <Checkbox id={formId + '-keep'} checked={keepPhoto} disabled={locked} onCheckedChange={value => setKeepPhoto(value === true)} />
            <FieldContent>
              <FieldLabel htmlFor={formId + '-keep'}>Keep the photo with this passage</FieldLabel>
              <FieldDescription>{notebook.kind === 'cloud'
                ? 'Saved cropped and compressed to your account, so it appears on your other devices.'
                : 'Saved cropped and compressed in this browser only.'}</FieldDescription>
            </FieldContent>
          </Field>
        </> : <div className={cn('grid min-h-52 place-content-center justify-items-center gap-3 rounded-xl border border-dashed p-6 text-center',
          dragging && 'border-primary bg-accent')}>
          {opening ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner /> Opening photo…</p> : <>
            <Button onClick={() => cameraRef.current?.click()}><Camera /> Take a photo</Button>
            <Button variant="outline" onClick={() => uploadRef.current?.click()}><ImageUp /> Choose a photo</Button>
            <p className="max-w-60 text-sm text-muted-foreground">Or drop or paste an image here. To capture text only, type or paste it beside.</p>
          </>}
        </div>}
      </section>
      <section aria-label="Passage" className="grid content-start gap-4">
        <FormField label="Passage">{id => <Textarea id={id} rows={9} className="max-h-[50dvh] min-h-40 font-serif" value={text} disabled={reading}
          maxLength={notebookLimits.text} placeholder="The author's words. Read them from the photo, paste, or type."
          onChange={event => setText(event.target.value)} />}</FormField>
        <div className="grid grid-cols-[6rem_1fr] gap-3">
          <FormField label="Page">{id => <Input id={id} type="number" inputMode="numeric" min={1} max={notebookLimits.page} placeholder="—"
            className="tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            value={page} onChange={event => setPage(event.target.value)} />}</FormField>
          <FormField label="Chapter">{id => <Input id={id} value={chapter} maxLength={notebookLimits.chapter} placeholder="Optional"
            onChange={event => setChapter(event.target.value)} />}</FormField>
        </div>
        <FormField label="Your note">{id => <Textarea id={id} rows={3} value={note} maxLength={notebookLimits.text} placeholder="Optional"
          onChange={event => setNote(event.target.value)} />}</FormField>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </section>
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
function CropArea({ src, crop, change, disabled }: { src: string; crop: Crop; change: (crop: Crop) => void; disabled: boolean }) {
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
      <div role="group" tabIndex={disabled ? -1 : 0} aria-label="Crop area. Drag to move, drag a corner to resize. Arrow keys move it; Shift and arrow keys resize it."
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
