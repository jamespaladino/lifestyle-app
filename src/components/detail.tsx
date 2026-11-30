import { ArrowLeft, MoreHorizontal, Pencil, Star, Trash2 } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { changeStatus, readingFields, statuses, type Entry, type Metadata, type Reading, type Status } from '../library'
import { Completion, errorMessage, MetadataFields } from './book-forms'
import { Button } from '@/components/ui/button'
import { DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import type { HighlightStore } from '@/highlights'
import { HighlightsPanel } from './highlights'
import { statusIcons } from './book-row-controls'
import { Cover, FormField, Menu, MenuSub, Modal, Popover } from './common'

const ratings = [1, 2, 3, 4, 5] as const

export function BookDetail({ entry, back, remove, editBook, updateReading, classification, classifiedMetadata, highlights }: {
  classifiedMetadata?: Pick<Metadata, 'genres' | 'subjects'>; classification?: ReactNode; entry: Entry; highlights: HighlightStore; back: () => void; remove: () => void; editBook: (book: Metadata) => Promise<void>; updateReading: (reading: Partial<Reading>) => Promise<void>
}) {
  const [book, setBook] = useState<Metadata | null>(null)
  const [readingDraft, setReadingDraft] = useState<Partial<Reading>>({})
  const [readingSave, setReadingSave] = useState('')
  const [openStatus, setOpenStatus] = useState<Status>()
  const reading = { ...readingFields(entry), ...readingDraft }
  const queuedReading = useRef<Partial<Reading>>({})
  const savingReading = useRef(false)
  const [notes, setNotes] = useState(entry.notes)
  const [notesState, setNotesState] = useState('')
  const [metadataError, setMetadataError] = useState('')
  const [busy, setBusy] = useState(false)
  const notesRequest = useRef(Promise.resolve())
  const persisted = useRef(entry.notes)
  const latest = useRef(notes)
  const updateRef = useRef(updateReading)
  updateRef.current = updateReading
  latest.current = notes

  function saveNotes(value: string, report: boolean) {
    return notesRequest.current = notesRequest.current.then(async () => {
      if (value === persisted.current) {
        if (report && latest.current === value) setNotesState('Saved')
        return
      }
      if (report) setNotesState('Saving…')
      try {
        await updateRef.current({ notes: value })
        persisted.current = value
        if (report && latest.current === value) setNotesState('Saved')
      } catch {
        if (report && latest.current === value) setNotesState('Could not save notes. Retry.')
      }
    })
  }

  useEffect(() => {
    if (notes === persisted.current && !notesState) return
    const timer = setTimeout(() => { void saveNotes(notes, true) }, 600)
    return () => clearTimeout(timer)
  }, [notes])
  useEffect(() => () => { void saveNotes(latest.current, false) }, [])
  async function saveReading() {
    if (savingReading.current || !Object.keys(queuedReading.current).length) return
    savingReading.current = true
    setReadingSave('Saving…')
    try {
      while (Object.keys(queuedReading.current).length) {
        const patch = queuedReading.current
        queuedReading.current = {}
        try { await updateRef.current(patch) }
        catch (cause) {
          queuedReading.current = { ...patch, ...queuedReading.current }
          throw cause
        }
      }
      setReadingDraft({})
      setReadingSave('')
    } catch (cause) {
      setReadingSave('Could not save reading details. ' + errorMessage(cause))
    } finally { savingReading.current = false }
  }

  function changeReading(patch: Partial<Reading>) {
    if (patch.finished_at && !/^\d{4}-\d{2}-\d{2}$/.test(patch.finished_at)) return
    if (patch.finished_year != null && (!Number.isInteger(patch.finished_year) || patch.finished_year < 1 || patch.finished_year > 9999)) return
    setReadingDraft(current => ({ ...current, ...patch }))
    queuedReading.current = { ...queuedReading.current, ...patch }
    void saveReading()
  }

  async function saveBook(e: FormEvent) {
    e.preventDefault()
    if (!book?.title.trim()) return setMetadataError('Enter a book title.')
    setBusy(true)
    setMetadataError('')
    try { await editBook({ ...book, title: book.title.trim() }); setBook(null) }
    catch (error) { setMetadataError(errorMessage(error)) }
    finally { setBusy(false) }
  }

  const info = entry.book
  const { genres, subjects } = classifiedMetadata ?? info
  function selectStatus(status: Status) {
    if (reading.status === status) return
    const { finished_at, finished_year } = changeStatus(reading, status)
    changeReading({ status, finished_at, finished_year })
  }
  return <div className="detail-page">
    <Button variant="ghost" className="back-button" onClick={back}><ArrowLeft size={17} /> Back to library</Button>
    <div className="detail-layout">
      <Cover book={info} />
      <div className="detail-body">
        <header>
          <div className="detail-title-row">
            <h1>{info.title}</h1>
            <div className="detail-title-actions">
              <Menu trigger={<MoreHorizontal size={20} />} label="Book actions" disabled={busy}>
                <DropdownMenuItem onSelect={() => { setBook({ ...info, genres, subjects }); setMetadataError('') }}>
                  <Pencil /> Edit book information
                </DropdownMenuItem>
                <MenuSub icon={<Star />} label={reading.rating ? `Rating · ${reading.rating}/5` : 'Rating'}>
                  <DropdownMenuRadioGroup value={String(reading.rating ?? 0)} onValueChange={value => changeReading({ rating: Number(value) || null })}>
                    {ratings.map(rating => <DropdownMenuRadioItem key={rating} value={String(rating)}
                      aria-label={rating + ' out of 5 stars'}>
                      <span className="detail-rating-stars" aria-hidden="true">
                        {ratings.map(star => <Star key={star} size={14} fill={star <= rating ? 'currentColor' : 'none'} />)}
                      </span>
                      <span>{rating}</span>
                    </DropdownMenuRadioItem>)}
                    <DropdownMenuSeparator />
                    <DropdownMenuRadioItem value="0">Clear rating</DropdownMenuRadioItem>
                  </DropdownMenuRadioGroup>
                </MenuSub>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={remove}><Trash2 /> Delete book</DropdownMenuItem>
              </Menu>
            </div>
          </div>
          {info.subtitle && <p className="subtitle">{info.subtitle}</p>}
          <p className="muted">{[info.authors.join(', '), info.publication_year ? (info.publication_year < 0 ? Math.abs(info.publication_year) + ' BCE' : info.publication_year) : null].filter(Boolean).join(' · ')}</p>
        </header>
        <section className="detail-section detail-reading" aria-label="Reading details">
          <div className="detail-status-buttons" role="group" aria-label="Reading status">
            {(Object.entries(statuses) as [Status, string][]).map(([status, label]) => {
              const Icon = statusIcons[status]
              const current = reading.status === status
              if (status === 'want') return <Button key={status} variant={current ? 'default' : 'outline'} aria-pressed={current}
                onClick={() => { setOpenStatus(undefined); selectStatus(status) }}>
                <Icon size={16} aria-hidden="true" />{label}
              </Button>
              return <Popover key={status} label={label} align="start" textTrigger pressed={current} open={openStatus === status}
                onOpenChange={open => {
                  if (open) { setOpenStatus(status); selectStatus(status) }
                  else setOpenStatus(value => value === status ? undefined : value)
                }}
                trigger={<><Icon size={16} aria-hidden="true" />{label}</>}>
                <div className="form-fields detail-status-fields">
                  {status === 'finished' && <Completion reading={reading} change={changeReading} />}
                  <FormField label="Date started">{id => <Input id={id} type="date" min="0001-01-01" max="9999-12-31" value={reading.started_at ?? ''}
                    onChange={event => {
                      if (event.target.validity.valid) changeReading({ started_at: event.target.value || null })
                    }} />}</FormField>
                </div>
              </Popover>
            })}
          </div>
          {readingSave.startsWith('Could') ? <div className="notes-status">
            <p className="error" role="alert">{readingSave}</p><Button variant="outline" onClick={() => void saveReading()}>Retry</Button>
          </div> : readingSave && <p className="muted detail-save-status" role="status">{readingSave}</p>}
        </section>
        {classification}
        <Tabs defaultValue="info" className="detail-tabs" onValueChange={value => {
          if (value !== 'notes' && notes !== persisted.current) void saveNotes(notes, true)
        }}>
          <TabsList variant="line" aria-label="Book detail tabs" className="detail-tab-list *:data-[slot=tabs-trigger]:flex-none">
            <TabsTrigger value="info">Book info</TabsTrigger>
            <TabsTrigger value="notes">Notes</TabsTrigger>
            <TabsTrigger value="highlights">Highlights</TabsTrigger>
          </TabsList>
          <TabsContent value="info">
            <div className="detail-metadata">
              {info.description && <section className="book-info-section">
                <h2>Description</h2>
                <BookDescription text={info.description} />
              </section>}
              {(Boolean(info.isbn || info.page_count) || genres.length > 0 || subjects.length > 0) && <section className="book-info-section">
                <h2>Details</h2>
                <dl>
                  {info.isbn && <div><dt>ISBN</dt><dd>{info.isbn}</dd></div>}
                  {info.page_count && <div><dt>Pages</dt><dd>{info.page_count}</dd></div>}
                  {genres.length > 0 && <div><dt>Genres</dt><dd>{genres.join(', ')}</dd></div>}
                  {subjects.length > 0 && <div><dt>Subjects</dt><dd>{subjects.join(', ')}</dd></div>}
                </dl>
              </section>}
            </div>
          </TabsContent>
          <TabsContent value="notes">
            <Textarea aria-label="Personal notes" rows={7} placeholder="What stayed with you?" value={notes}
              onChange={event => { setNotes(event.target.value); setNotesState('Waiting to save…') }} />
            <div className="notes-status" role="status">{notesState}{notesState.startsWith('Could') && <Button variant="outline" onClick={() => void saveNotes(notes, true)}>Retry</Button>}</div>
          </TabsContent>
          <TabsContent value="highlights">
            <HighlightsPanel entry={entry} store={highlights} />
          </TabsContent>
        </Tabs>
      </div>
    </div>
    {book && <Modal title="Edit book information" description="Update the bibliographic details for your copy." close={() => { if (!busy) setBook(null) }}>
      <form onSubmit={saveBook} className="form-fields"><MetadataFields book={book} change={setBook} />{metadataError && <p className="error" role="alert">{metadataError}</p>}<div className="actions"><Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save book information'}</Button></div></form>
    </Modal>}
  </div>
}

function BookDescription({ text }: { text: string }) {
  const id = useId()
  const paragraph = useRef<HTMLParagraphElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [truncated, setTruncated] = useState(false)

  useLayoutEffect(() => {
    const node = paragraph.current
    if (!node || expanded) return
    const measure = () => setTruncated(node.scrollHeight > node.clientHeight + 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [text, expanded])

  return <div className="book-description">
    <p ref={paragraph} id={id} className={'preserve-lines' + (expanded ? '' : ' book-description-clamped')}>{text}</p>
    {(truncated || expanded) && <Button variant="ghost" className="book-description-toggle" aria-controls={id}
      aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? 'Read less' : 'Read more'}</Button>}
  </div>
}
