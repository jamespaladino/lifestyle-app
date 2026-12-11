import { ArrowLeft, File, MessageCircle, MoreHorizontal, Plus, Star, Trash2 } from 'lucide-react'
import { collectNotebook, fileName, notebookMarkdown, saveFile } from '@/notebook/backup'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { changeStatus, readingFields, statuses, type Entry, type Reading, type Status } from '../library'
import { zeroWeights, type classification } from '../insights/classification'
import { ArchetypeWeightRows } from './archetype-weights'
import { Completion, errorMessage } from './book-forms'
import { Button } from '@/components/ui/button'
import { DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Card, CardContent } from '@/components/ui/card'
import { Textarea } from '@/components/ui/textarea'
import { legacyNoteId, type NotebookMatch } from '@/highlights'
import type { NotebookRepository } from '@/notebook'
import { NotebookText, NotebookView } from './notebook'
import { ConversationView } from './conversation-loader'
import { EntryDialog } from './capture'
import { statusIcons } from './status-icons'
import { Cover, FormField, Menu, MenuSub, Popover } from './common'

const ratings = [1, 2, 3, 4, 5] as const

// The Artist, Warrior and Philosopher percentages on a book's page are hidden for now; set to true to show them again.
const showArchetypeWeights = false

export function BookDetail({ entry, back, remove, updateReading, classifiedMetadata, notebook, notebookRevision, notebookMatch }: {
  classifiedMetadata?: Pick<ReturnType<typeof classification>, 'genres' | 'subjects' | 'weights'>; entry: Entry; notebook: NotebookRepository; notebookRevision: number; notebookMatch?: NotebookMatch; back: () => void; remove: () => void; updateReading: (reading: Partial<Reading>) => Promise<void>
}) {
  const [tab, setTab] = useState('notebook')
  useEffect(() => { if (notebookMatch) setTab('notebook') }, [notebookMatch])
  const [adding, setAdding] = useState(false)
  const [asking, setAsking] = useState(false)
  const [notebookVersion, setNotebookVersion] = useState(0)

  // Saves this book's Notebook as Markdown: highlights and notes, then conversations.
  async function exportNotebook() {
    try {
      const backup = await collectNotebook(notebook, [entry], { bookIds: [entry.id] })
      saveFile(fileName(entry.book.title) + '-notebook.md', notebookMarkdown(backup, backup.books[0]), 'text/markdown;charset=utf-8')
    } catch { toast.error('Could not export this notebook.') }
  }
  const [readingDraft, setReadingDraft] = useState<Partial<Reading>>({})
  const [readingSave, setReadingSave] = useState('')
  const [openStatus, setOpenStatus] = useState<Status>()
  const reading = { ...readingFields(entry), ...readingDraft }
  const queuedReading = useRef<Partial<Reading>>({})
  const savingReading = useRef(false)
  const hasLegacyNotes = useRef(Boolean(entry.notes))
  const [notes, setNotes] = useState(entry.notes)
  const [notesState, setNotesState] = useState('')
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

  const info = entry.book
  const { genres, subjects } = classifiedMetadata ?? info
  function selectStatus(status: Status) {
    if (reading.status === status) return
    const { finished_at, finished_year } = changeStatus(reading, status)
    changeReading({ status, finished_at, finished_year })
  }
  return <div className="detail-page">
    <div className="detail-top-bar">
      <Button variant="ghost" className="back-button" onClick={back}><ArrowLeft size={17} /> Library</Button>
      <div className="detail-title-actions">
        <Button variant="outline" onClick={() => setAsking(true)}><MessageCircle /> Ask</Button>
        <Button onClick={() => setAdding(true)}><Plus /> Add</Button>
        <Menu trigger={<MoreHorizontal size={20} />} label="Book actions">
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
          <DropdownMenuItem onSelect={() => void exportNotebook()}><File /> Export notebook</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={remove}><Trash2 /> Remove from library</DropdownMenuItem>
        </Menu>
      </div>
    </div>
    <div className="detail-layout">
      <header className="detail-header">
        <h1>{info.title}</h1>
        {info.subtitle && <p className="subtitle">{info.subtitle}</p>}
        <p className="muted">{[info.authors.join(', '), info.publication_year ? (info.publication_year < 0 ? Math.abs(info.publication_year) + ' BCE' : info.publication_year) : null].filter(Boolean).join(' · ')}</p>
        <section className="detail-section detail-reading" aria-label="Reading details">
          <div className="grid grid-cols-3 gap-2 *:h-auto *:w-full *:flex-col *:gap-1 *:py-2.5" role="group" aria-label="Reading status">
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
      </header>
      <div className="detail-sidebar">
        <Cover book={info} />
      </div>
      <div className="detail-body">
        {showArchetypeWeights && <section className="detail-section" aria-label="Archetype classification">
          <div className="classification-summary">
            <ArchetypeWeightRows weights={classifiedMetadata?.weights ?? zeroWeights()} />
          </div>
        </section>}
        <Tabs value={tab} className="detail-tabs" onValueChange={value => {
          setTab(value)
          if (value !== 'notebook' && notes !== persisted.current) void saveNotes(notes, true)
        }}>
          <TabsList variant="line" aria-label="Book detail tabs" className="detail-tab-list *:data-[slot=tabs-trigger]:flex-none">
            <TabsTrigger value="notebook">Notebook</TabsTrigger>
            <TabsTrigger value="info">Book info</TabsTrigger>
          </TabsList>
          <TabsContent value="notebook">
            <NotebookView revision={notebookRevision + notebookVersion} entry={entry} notebook={notebook} match={notebookMatch}>
              {hasLegacyNotes.current && <Card>
                <CardContent>
                  {notebookMatch?.id === legacyNoteId
                    ? <p className="preserve-lines text-sm"><NotebookText text={notes} term={notebookMatch.term} /></p>
                    : <FormField label="Book notes">{id => <Textarea id={id} rows={7} value={notes}
                    onChange={event => { setNotes(event.target.value); setNotesState('Waiting to save…') }} />}</FormField>}
                  <div className="notes-status" role="status">{notesState}{notesState.startsWith('Could') && <Button variant="outline" onClick={() => void saveNotes(notes, true)}>Retry</Button>}</div>
                </CardContent>
              </Card>}
            </NotebookView>
          </TabsContent>
          <TabsContent value="info">
            <div className="detail-metadata">
              {info.description && <BookDescription text={info.description} />}
              {(Boolean(info.isbn || info.page_count) || genres.length > 0 || subjects.length > 0) && <dl>
                {info.isbn && <div><dt>ISBN</dt><dd>{info.isbn}</dd></div>}
                {info.page_count && <div><dt>Pages</dt><dd>{info.page_count}</dd></div>}
                {genres.length > 0 && <div><dt>Genres</dt><dd>{genres.join(', ')}</dd></div>}
                {subjects.length > 0 && <div><dt>Subjects</dt><dd>{subjects.join(', ')}</dd></div>}
              </dl>}
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </div>
    {adding && <EntryDialog notebook={notebook} entries={[entry]} close={() => setAdding(false)}
      saved={item => {
        setNotebookVersion(version => version + 1)
        setTab('notebook')
        toast.success('Highlight saved')
      }} />}
    {asking && <ConversationView notebook={notebook} book={entry} close={() => setAsking(false)}
      changed={() => setNotebookVersion(version => version + 1)} />}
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
