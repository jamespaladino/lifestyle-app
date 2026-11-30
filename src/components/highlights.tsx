// Highlights tab on the book detail page: saved passages, plus a dialog to add one by pasting or from a photo.
import { Camera, Highlighter, Minus, MoreHorizontal, Plus, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { Entry } from '@/library'
import { highlightLimits, validateHighlight, type Highlight, type HighlightStore } from '@/highlights'
import { Button } from '@/components/ui/button'
import { ButtonGroup } from '@/components/ui/button-group'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from '@/components/ui/input-group'
import { Spinner } from '@/components/ui/spinner'
import { ConfirmDelete, FormField, Menu, Modal } from './common'

const errorText = (cause: unknown, fallback: string) => cause instanceof Error ? cause.message : fallback

export function HighlightsPanel({ entry, store }: { entry: Entry; store: HighlightStore }) {
  const [items, setItems] = useState<Highlight[] | null>(null)
  const [loadError, setLoadError] = useState('')
  const [adding, setAdding] = useState(false)
  const [deleting, setDeleting] = useState<Highlight | null>(null)
  const [busy, setBusy] = useState(false)
  const [deleteError, setDeleteError] = useState('')

  async function load() {
    setLoadError('')
    try { setItems(await store.list(entry.id)) }
    catch (cause) { setLoadError(errorText(cause, 'Could not load highlights.')) }
  }
  useEffect(() => { setItems(null); void load() }, [entry.id, store])

  async function remove() {
    if (!deleting) return
    setBusy(true); setDeleteError('')
    try {
      await store.remove(deleting.id)
      setItems(current => current?.filter(item => item.id !== deleting.id) ?? null)
      setDeleting(null)
    } catch (cause) { setDeleteError(errorText(cause, 'Could not delete the highlight.')) }
    finally { setBusy(false) }
  }

  const dialogs = <>
    {adding && <AddHighlight entry={entry} store={store} close={() => setAdding(false)}
      added={item => setItems(current => [item, ...(current ?? [])])} />}
    {deleting && <ConfirmDelete title="Delete highlight?" description="This passage will be removed from the book."
      action="Delete highlight" busy={busy} error={deleteError} close={() => setDeleting(null)} confirm={() => void remove()} />}
  </>

  if (loadError) return <Empty className="border border-dashed">
    <EmptyHeader><EmptyTitle>Couldn't load highlights</EmptyTitle><EmptyDescription>{loadError}</EmptyDescription></EmptyHeader>
    <EmptyContent><Button variant="outline" onClick={() => void load()}>Retry</Button></EmptyContent>
  </Empty>
  if (!items) return <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner /> Loading highlights…</p>

  if (!items.length) return <>
    <Empty className="border border-dashed">
      <EmptyHeader>
        <EmptyMedia variant="icon"><Highlighter /></EmptyMedia>
        <EmptyTitle>No highlights yet</EmptyTitle>
        <EmptyDescription>Save passages you want to remember. Paste them in or take a photo of the page.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent><Button onClick={() => setAdding(true)}><Plus /> Add highlight</Button></EmptyContent>
    </Empty>
    {dialogs}
  </>

  return <div className="grid gap-4">
    <div className="flex items-center justify-between gap-3">
      <p className="text-sm text-muted-foreground">{items.length} {items.length === 1 ? 'highlight' : 'highlights'}</p>
      <Button variant="outline" size="sm" onClick={() => setAdding(true)}><Plus /> Add highlight</Button>
    </div>
    <ul className="grid gap-3" aria-label={'Highlights from ' + entry.book.title}>
      {items.map(item => <HighlightCard key={item.id} item={item} remove={() => { setDeleteError(''); setDeleting(item) }} />)}
    </ul>
    {dialogs}
  </div>
}

function HighlightCard({ item, remove }: { item: Highlight; remove: () => void }) {
  const date = new Date(item.created_at).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
  return <li className="relative rounded-xl border bg-card p-4 pr-12">
    <blockquote className="preserve-lines border-l-2 border-primary/40 pl-3 font-serif text-[1.05rem] leading-relaxed">{item.text}</blockquote>
    <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      {item.page && <span>Page {item.page}</span>}
      {item.page && <span aria-hidden="true">·</span>}
      <span>{date}</span>
    </div>
    <div className="absolute top-2 right-2">
      <Menu label="Highlight actions" trigger={<MoreHorizontal />}>
        <DropdownMenuItem variant="destructive" onSelect={remove}><Trash2 /> Delete highlight</DropdownMenuItem>
      </Menu>
    </div>
  </li>
}

// Text recognition runs in the browser; Tesseract downloads its English model on first use.
async function readTextFromPhoto(file: File) {
  const { createWorker } = await import('tesseract.js')
  const worker = await createWorker('eng')
  try {
    const { data } = await worker.recognize(file)
    return data.text
      .replace(/-\n(?=\p{Ll})/gu, '')        // re-join words hyphenated across lines
      .replace(/([^\n])\n(?!\n)/g, '$1 ')     // single line breaks are just wrapping
      .replace(/[ \t]+/g, ' ')
      .trim()
  } finally { await worker.terminate() }
}

function AddHighlight({ entry, store, close, added }: {
  entry: Entry; store: HighlightStore; close: () => void; added: (item: Highlight) => void
}) {
  const [text, setText] = useState('')
  const [page, setPage] = useState('')
  const [busy, setBusy] = useState(false)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState('')
  const photo = useRef<HTMLInputElement>(null)
  const pageNumber = page ? Number(page) : null

  async function usePhoto(file: File | undefined) {
    if (!file) return
    setReading(true); setError('')
    try {
      const found = await readTextFromPhoto(file)
      if (!found) setError("Couldn't find any text in that photo. Try a sharper, well-lit photo of the page.")
      else setText(current => current.trim() ? current.trimEnd() + '\n\n' + found : found)
    } catch (cause) { setError(errorText(cause, 'Could not read the photo.')) }
    finally { setReading(false); if (photo.current) photo.current.value = '' }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError('')
    let highlight
    try { highlight = validateHighlight({ text, page: pageNumber }) }
    catch (cause) { setError(errorText(cause, 'Check the highlight and try again.')); return }
    setBusy(true)
    try { added(await store.add(entry.id, highlight)); close() }
    catch (cause) { setError(errorText(cause, 'Could not save the highlight.')); setBusy(false) }
  }

  const step = (delta: number) => setPage(String(Math.min(highlightLimits.page, Math.max(1, (pageNumber ?? 0) + delta))))

  return <Modal title={entry.book.title} description="Save a passage from this book." close={() => { if (!busy && !reading) close() }}>
    <form className="grid gap-5" onSubmit={event => void submit(event)}>
      <FormField label="New highlight">{id => <InputGroup>
        <InputGroupTextarea id={id} rows={8} className="max-h-80 min-h-40" value={text} disabled={reading}
          maxLength={highlightLimits.text} placeholder="Paste your highlight or take a photo" onChange={event => setText(event.target.value)} />
        <InputGroupAddon align="block-end" className="justify-center border-t">
          <InputGroupButton type="button" size="sm" disabled={reading || busy} onClick={() => photo.current?.click()}>
            {reading ? <><Spinner /> Reading text from photo…</> : <><Camera /> Use a photo</>}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>}</FormField>
      <input ref={photo} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} aria-hidden="true"
        onChange={event => void usePhoto(event.target.files?.[0])} />

      <FormField label="Page (optional)">{id => <ButtonGroup className="w-full">
        <Button type="button" variant="outline" size="icon" aria-label="Previous page" disabled={!pageNumber || pageNumber <= 1} onClick={() => step(-1)}><Minus /></Button>
        <Input id={id} type="number" inputMode="numeric" min={1} max={highlightLimits.page} placeholder="—" className="text-center tabular-nums"
          value={page} onChange={event => setPage(event.target.value.replace(/\D/g, ''))} />
        <Button type="button" variant="outline" size="icon" aria-label="Next page" onClick={() => step(1)}><Plus /></Button>
      </ButtonGroup>}</FormField>

      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="grid grid-cols-2 gap-2">
        <Button type="button" variant="outline" disabled={busy || reading} onClick={close}>Cancel</Button>
        <Button type="submit" disabled={busy || reading || !text.trim()}>{busy ? 'Saving…' : 'Save highlight'}</Button>
      </div>
    </form>
  </Modal>
}
