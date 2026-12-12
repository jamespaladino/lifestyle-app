import { ChevronLeft, Barcode, Calendar, FileText, Hash, MessageCircle, MoreHorizontal, PenLine, Star, Tag, Trash2 } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { changeStatus, readingFields, statuses, type Entry, type Reading, type Status } from '../library'
import { zeroWeights, type classification } from '../insights/classification'
import { ArchetypeWeightRows } from './archetype-weights'
import { Completion, errorMessage } from './book-forms'
import { Button } from '@/components/ui/button'
import { DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { PopoverAnchor } from '@/components/ui/popover'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { NotebookMatch } from '@/highlights'
import type { NotebookRepository } from '@/notebook'
import { NotebookView } from './notebook'
import { ConversationView } from './conversation-loader'
import { EntryDialog } from './capture'
import { statusIcons } from './status-icons'
import { BookInfo, ChoicePicker, Cover, FormField, Menu, MenuSub } from './common'

const ratings = [1, 2, 3, 4, 5] as const

// The book page's main actions: the whole tile is the button, with the icon in a card and the label below it.
const tile = 'h-auto w-24 flex-col gap-1.5 p-0 hover:bg-transparent aria-expanded:bg-transparent focus-visible:border-transparent dark:hover:bg-transparent'
const tileCard = 'flex h-14 w-24 items-center justify-center rounded-xl border transition-colors group-focus-visible/button:border-ring'
const outlineCard = tileCard + ' border-border bg-card group-hover/button:bg-muted group-aria-expanded/button:bg-muted'
const filledCard = tileCard + ' border-primary bg-primary text-primary-foreground group-hover/button:bg-primary/80'

// A tile: its card, with the label under it. With `anchor`, a popover the tile opens is placed against the card, not
// the whole tile with its label.
function TileContent({ icon, label, filled = false, anchor = false }: { icon: ReactNode; label: string; filled?: boolean; anchor?: boolean }) {
  const card = <span className={filled ? filledCard : outlineCard}>{icon}</span>
  return <>{anchor ? <PopoverAnchor asChild>{card}</PopoverAnchor> : card}<span className="font-normal">{label}</span></>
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
            {/* The same status picker as Add book: radio rows, with the completion date under Read. */}
            <ChoicePicker label="Status" value={reading.status} options={statuses} icons={statusIcons} change={selectStatus}
              trigger={<Button variant="ghost" className={tile} aria-label={`Status: ${statuses[reading.status]}`}>
                <TileContent filled anchor icon={<StatusIcon className="size-5" aria-hidden="true" />} label={statuses[reading.status]} />
              </Button>}
              details={{ finished: <Completion reading={reading} change={changeReading} /> }} />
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
            <BookInfo book={info} genres={genres} subjects={subjects} />
          </TabsContent>
        </Tabs>
      </div>
    </div>
    {adding && <EntryDialog notebook={notebook} entries={[entry]} close={() => setAdding(false)}
      saved={item => {
        setNotebookVersion(version => version + 1)
        setTab('notebook')
        toast.success('Note saved')
      }} />}
    {asking && <ConversationView notebook={notebook} book={entry} close={() => setAsking(false)}
      changed={() => setNotebookVersion(version => version + 1)} />}
  </div>
}

