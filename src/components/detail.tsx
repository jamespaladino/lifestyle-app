import { ChevronLeft, Barcode, Calendar, FileText, Hash, MessageCircle, MoreHorizontal, PenLine, Star, Tag, Trash2 } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { changeStatus, readingFields, statuses, type Entry, type Reading, type Status } from '../library'
import { zeroWeights, type classification } from '../insights/classification'
import { ArchetypeWeightRows } from './archetype-weights'
import { Completion, errorMessage } from './book-forms'
import { Button } from '@/components/ui/button'
import { DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { Field, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { NotebookMatch } from '@/highlights'
import type { NotebookRepository } from '@/notebook'
import { NotebookView } from './notebook'
import { ConversationView } from './conversation-loader'
import { EntryDialog } from './capture'
import { statusIcons } from './status-icons'
import { Cover, FormField, Menu, MenuSub, Popover } from './common'

const ratings = [1, 2, 3, 4, 5] as const

// The book page's main actions: the whole tile is the button, with the icon in a card and the label below it.
const tile = 'h-auto w-24 flex-col gap-1.5 p-0 hover:bg-transparent aria-expanded:bg-transparent focus-visible:border-transparent dark:hover:bg-transparent'
const tileCard = 'flex h-14 w-24 items-center justify-center rounded-xl border transition-colors group-focus-visible/button:border-ring'
const outlineCard = tileCard + ' border-border bg-card group-hover/button:bg-muted group-aria-expanded/button:bg-muted'
const filledCard = tileCard + ' border-primary bg-primary text-primary-foreground group-hover/button:bg-primary/80'

function TileContent({ icon, label, filled = false }: { icon: ReactNode; label: string; filled?: boolean }) {
  return <><span className={filled ? filledCard : outlineCard}>{icon}</span><span className="font-normal">{label}</span></>
}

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
  const [readingDraft, setReadingDraft] = useState<Partial<Reading>>({})
  const [readingSave, setReadingSave] = useState('')
  const reading = { ...readingFields(entry), ...readingDraft }
  const queuedReading = useRef<Partial<Reading>>({})
  const savingReading = useRef(false)
  const updateRef = useRef(updateReading)
  updateRef.current = updateReading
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
  // Genres are drawn from the same Open Library subjects, so list only the subjects that aren't already a genre.
  const genreKeys = new Set(genres.map(genre => genre.toLowerCase()))
  const topics = subjects.filter(subject => !genreKeys.has(subject.toLowerCase()))
  const statusId = useId()
  const StatusIcon = statusIcons[reading.status]
  function selectStatus(status: Status) {
    if (reading.status === status) return
    const { finished_at, finished_year } = changeStatus(reading, status)
    changeReading({ status, finished_at, finished_year })
  }
  return <div className="detail-page">
    <div className="detail-top-bar">
      <Button variant="ghost" className="back-button" onClick={back}><ChevronLeft size={17} /> Library</Button>
      <div className="detail-title-actions">
        {readingSave && !readingSave.startsWith('Could') && <p className="text-sm text-muted-foreground" role="status">{readingSave}</p>}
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
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={remove}><Trash2 /> Remove from library</DropdownMenuItem>
        </Menu>
      </div>
    </div>
    <div className="detail-layout">
      <header className="detail-header">
        <h1>{info.title}</h1>
        {info.subtitle && <p className="subtitle">{info.subtitle}</p>}
        {info.authors.length > 0 && <p className="muted">{info.authors.join(', ')}</p>}
        <section className="detail-section detail-reading" aria-label="Reading details">
          <div className="flex justify-center gap-4 md:@xl/detail:justify-start md:@xl/detail:gap-6" role="group" aria-label="Status, notes and questions">
            <Popover label={`Status: ${statuses[reading.status]}`} align="start" textTrigger triggerVariant="ghost" triggerClassName={tile}
              trigger={<TileContent filled icon={<StatusIcon className="size-5" aria-hidden="true" />} label={statuses[reading.status]} />}>
              <div className="form-fields detail-status-fields">
                <FieldSet>
                  <FieldLegend variant="label">Status</FieldLegend>
                  <RadioGroup value={reading.status} onValueChange={value => selectStatus(value as Status)}>
                    {(Object.entries(statuses) as [Status, string][]).map(([status, label]) => {
                      const Icon = statusIcons[status]
                      return <Field key={status} orientation="horizontal">
                        <RadioGroupItem id={`${statusId}-${status}`} value={status} />
                        <FieldLabel htmlFor={`${statusId}-${status}`} className="font-normal"><Icon size={16} aria-hidden="true" />{label}</FieldLabel>
                      </Field>
                    })}
                  </RadioGroup>
                </FieldSet>
                <Completion reading={reading} change={changeReading} />
                {reading.status !== 'want' && <FormField label="Date started">{id => <Input id={id} type="date" min="0001-01-01" max="9999-12-31" value={reading.started_at ?? ''}
                  onChange={event => {
                    if (event.target.validity.valid) changeReading({ started_at: event.target.value || null })
                  }} />}</FormField>}
              </div>
            </Popover>
            <Button variant="ghost" className={tile} onClick={() => setAdding(true)}>
              <TileContent icon={<PenLine className="size-5 text-muted-foreground" aria-hidden="true" />} label="Note" />
            </Button>
            <Button variant="ghost" className={tile} onClick={() => setAsking(true)}>
              <TileContent icon={<MessageCircle className="size-5 text-muted-foreground" aria-hidden="true" />} label="Ask" />
            </Button>
          </div>
          {readingSave.startsWith('Could') && <div className="notes-status">
            <p className="error" role="alert">{readingSave}</p><Button variant="outline" onClick={() => void saveReading()}>Retry</Button>
          </div>}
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
        <Tabs value={tab} className="detail-tabs" onValueChange={setTab}>
          <TabsList variant="line" aria-label="Book detail tabs" className="detail-tab-list *:data-[slot=tabs-trigger]:flex-none">
            <TabsTrigger value="notebook">Notebook</TabsTrigger>
            <TabsTrigger value="info">Book info</TabsTrigger>
          </TabsList>
          <TabsContent value="notebook">
            <NotebookView revision={notebookRevision + notebookVersion} entry={entry} notebook={notebook} match={notebookMatch} />
          </TabsContent>
          <TabsContent value="info">
            <div className="detail-metadata">
              {info.description && <BookDescription text={info.description} />}
              {(Boolean(info.publication_year || info.isbn || info.page_count) || genres.length > 0 || topics.length > 0) && <dl>
                {info.publication_year ? <div><dt><Calendar aria-hidden="true" />Published</dt><dd>{info.publication_year < 0 ? Math.abs(info.publication_year) + ' BCE' : info.publication_year}</dd></div> : null}
                {info.isbn && <div><dt><Barcode aria-hidden="true" />ISBN</dt><dd>{info.isbn}</dd></div>}
                {info.page_count && <div><dt><FileText aria-hidden="true" />Pages</dt><dd>{info.page_count}</dd></div>}
                {genres.length > 0 && <div><dt><Tag aria-hidden="true" />Genres</dt><dd>{genres.join(', ')}</dd></div>}
                {topics.length > 0 && <div><dt><Hash aria-hidden="true" />Subjects</dt><dd><Subjects subjects={topics} /></dd></div>}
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

// The Show more / Show less link under long text on the book page.
function ShowMore({ controls, expanded, toggle, more = 'Show more' }: { controls: string; expanded: boolean; toggle: () => void; more?: string }) {
  return <Button variant="link" className="h-auto self-start p-0 align-baseline text-[length:inherit]"
    aria-controls={controls} aria-expanded={expanded} onClick={toggle}>{expanded ? 'Show less' : more}</Button>
}

// The first few subjects, with the rest behind Show more; Open Library lists can run to dozens of catalog headings.
const subjectsShown = 6
function Subjects({ subjects }: { subjects: string[] }) {
  const id = useId()
  const [expanded, setExpanded] = useState(false)
  const hidden = subjects.length - subjectsShown
  return <>
    <span id={id}>{(expanded || hidden <= 0 ? subjects : subjects.slice(0, subjectsShown)).join(', ')}</span>
    {hidden > 0 && <>{expanded ? ' ' : '… '}<ShowMore controls={id} expanded={expanded} toggle={() => setExpanded(!expanded)} more={`Show ${hidden} more`} /></>}
  </>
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
    {(truncated || expanded) && <ShowMore controls={id} expanded={expanded} toggle={() => setExpanded(!expanded)} />}
  </div>
}
