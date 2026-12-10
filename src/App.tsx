import { BookOpen, ChartNoAxesColumn, Calendar, CalendarCheck, ChevronDown, ChevronsUpDown, Command as CommandIcon, Copy, Diameter, Download, Eye, FileUp, Grid2X2, House, LibraryBig, List, LogOut, NotebookPen, Pause, Pen, PenLine, Play, Plus, RefreshCw, Search, Settings, Settings2, Sparkles, Star, Trash2, X } from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import { blankReading, changeStatus, defaults, duplicate, emptyFilters, selectLibrary, sorts, statuses, type Entry, type Metadata, type Preferences, type Reading, type Sort, type Status } from './library'
import { createSyncHistory, needsSyncReview } from './book-sync-history'
import { exportCsv, exportJson, exportMarkdown } from './markdown'
import { createStore, supabase } from './store'
import { highlightStoreFrom, type NotebookMatch } from './highlights'
import { createNotebook } from './notebook'
import { setCapturePreferences, useCapturePreferences } from './capture/preferences'
import { Switch } from '@/components/ui/switch'
import { EntryEditor, NotebookView } from './components/notebook'
import { AddBook, Completion, errorMessage } from './components/book-forms'
import { statusIcons } from './components/status-icons'
import { BulkClassify, type AppliedClassification } from './components/bulk-classification'
import { Home } from './components/home'
import { BookDetail } from './components/detail'
import { ActiveLibraryFilters, LibraryFilterMenu, type FilterGroup } from './components/library-filters'
import { ExternalClassificationSettings } from './components/external-classification'
import { archetypes, classification, createAssessment, labels, matchesWeightBand, unclassified, weightBands, type Archetype, type ProfileData } from './insights/classification'
import { createProfileStore } from './insights/store'
import { datesMatch, defaultFinishedInsightFilters, type DateRange } from './insights/statistics'
import { emptyClassFilters, libraryDrillFilters, matchesClassFilters, type InsightDrill } from './insights/library-drill'
import { EnrichBooks } from './components/enrich'
import { fillBookMetadata, needsBookMetadata } from './open-library'
import { ImportBooks } from './components/import'
import { Progress, type JobStatus } from './components/progress'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Alert, AlertAction, AlertDescription } from '@/components/ui/alert'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Command, CommandEmpty, CommandInput } from '@/components/ui/command'
import { CommandPalette, CommandResults, CommandRow, CommandSection } from '@/components/command'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarHeader, SidebarInset, SidebarMenu,
  SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarRail, SidebarSeparator,
} from '@/components/ui/sidebar'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { toast } from 'sonner'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { BlankState, ConfirmDelete, Cover, FormField, Menu, Modal, Popover, SelectionCheckbox, Stars } from './components/common'

const BookSearch = lazy(() => import('./components/book-search'))
const Insights = lazy(() => import('./components/insights').then(module => ({ default: module.Insights })))

const libraryStatusViews = [
  { page: 'finished', label: statuses.finished },
  { page: 'reading', label: statuses.reading },
  { page: 'want', label: 'To read' },
] as const

const libraryGroupings = { auto: 'Automatic', none: 'None', status: 'Reading status', year: 'Year read' }
type LibraryGrouping = keyof typeof libraryGroupings

const readingEdits = {
  completion: { label: 'Completion year or date', icon: CalendarCheck },
  started: { label: 'Date started', icon: Calendar },
  rating: { label: 'Rating', icon: Star },
}
type ReadingEdit = keyof typeof readingEdits
const classificationSorts = { genre: 'Genre', subject: 'Subject', archetype: 'Archetype' } as const
type ClassificationSort = keyof typeof classificationSorts
const weightSorts: Record<Archetype, string> = { Artist: 'Artist weight', Warrior: 'Warrior weight', Philosopher: 'Philosopher weight' }
const emptyWeightFilters: Record<Archetype, string[]> = { Artist: [], Warrior: [], Philosopher: [] }
const classFields = { genre: 'genres', subject: 'subjects', archetype: 'archetypes' } as const
const emptyLibraryFilters = { ...emptyFilters, status: [] as Status[], author: [] as string[], year: [] as string[], rating: [] as string[] }
function toggleFilter<T>(values: T[], value: T, checked: boolean) {
  return checked ? values.includes(value) ? values : [...values, value] : values.filter(option => option !== value)
}

function useRoute() {
  const get = () => window.location.hash.slice(1) || 'home'
  const [route, setRoute] = useState(get)
  useEffect(() => {
    const update = () => setRoute(get())
    addEventListener('hashchange', update)
    return () => removeEventListener('hashchange', update)
  }, [])
  return route
}

function Theme({ value }: { value: Preferences['theme'] }) {
  useEffect(() => {
    const scheme = matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const dark = value === 'dark' || (value === 'system' && scheme.matches)
      document.documentElement.dataset.theme = dark ? 'dark' : 'light'
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#201f1c' : '#faf9f6')
    }
    apply()
    scheme.addEventListener('change', apply)
    return () => scheme.removeEventListener('change', apply)
  }, [value])
  return null
}

function Auth() {
  const [create, setCreate] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!supabase) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const result = create
        ? await supabase.auth.signUp({ email, password, options: { emailRedirectTo: window.location.origin + window.location.pathname } })
        : await supabase.auth.signInWithPassword({ email, password })
      if (result.error) throw result.error
      if (create && !result.data.session) setMessage('Check your email to confirm your account, then sign in.')
    } catch (cause) { setError(errorMessage(cause)) }
    finally { setBusy(false) }
  }
  return <div className="auth"><Theme value="system" /><Card className="auth-inner">
    <CardHeader><Brand /><CardTitle className="mt-4"><h1>{create ? 'Create your library' : 'Sign in to your library'}</h1></CardTitle></CardHeader>
    <CardContent>
    <form className="form-fields mt-0" onSubmit={submit}>
      <FormField label="Email">{id => <Input id={id} type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} />}</FormField>
      <FormField label="Password">{id => <Input id={id} type="password" minLength={create ? 6 : undefined} autoComplete={create ? 'new-password' : 'current-password'} required value={password} onChange={e => setPassword(e.target.value)} />}</FormField>
      {error && <p className="error" role="alert">{error}</p>}{message && <p role="status">{message}</p>}
      <Button type="submit" disabled={busy}>{busy ? 'Working…' : create ? 'Create account' : 'Sign in'}</Button>
    </form>
    <Button variant="ghost" className="mt-2 w-full" onClick={() => { setCreate(!create); setError(''); setMessage('') }}>{create ? 'Already have an account? Sign in' : 'Create an account'}</Button>
    </CardContent>
  </Card></div>
}

export function App() {
  const [session, setSession] = useState<Session | null | undefined>(supabase ? undefined : null)
  const [authError, setAuthError] = useState('')
  useEffect(() => {
    if (!supabase) return
    const { data } = supabase.auth.onAuthStateChange((_event, session) => setSession(session))
    supabase.auth.getSession().then(result => {
      if (result.error) setAuthError(result.error.message)
      setSession(result.data.session)
    }).catch(error => { setAuthError(errorMessage(error)); setSession(null) })
    return () => data.subscription.unsubscribe()
  }, [])
  if (session === undefined) return <main className="initial" role="status">Opening your library…</main>
  if (supabase && !session) return <>{authError && <Alert variant="destructive" className="auth-error"><AlertDescription>{authError}</AlertDescription></Alert>}<Auth /></>
  return <Workspace key={session?.user.id ?? 'demo'} session={session} />
}

function Brand() {
  return <a className="brand" href="#home" aria-label="Folio home"><span className="brand-icon"><Diameter size={20} strokeWidth={1.7} aria-hidden="true" /></span></a>
}

function JobActivity({ status, icon: Icon, collapsedLabel, open, compact = false }: {
  status: JobStatus; icon?: typeof FileUp; collapsedLabel?: string; open: () => void; compact?: boolean
}) {
  const content = <>
    {Icon && <Icon size={16} aria-hidden />}
    {collapsedLabel && <span className="job-activity-collapsed-label" aria-hidden="true">{collapsedLabel}</span>}
    <span className="job-activity-text">
      <strong>{status.label}</strong>
      {(status.running || status.total > 0 && status.done < status.total) && <>
        <Progress label={status.label} value={status.done} max={status.total} />
        <small>{status.done} of {status.total}{!compact && status.currentTitle && ' · ' + status.currentTitle}</small>
      </>}
      {!compact && status.message && <small>{status.message}</small>}
    </span>
  </>
  if (compact) return <Button variant="ghost" className="job-activity compact h-auto whitespace-normal" onClick={open}
    aria-label={status.label + ' · View details'} title={status.label}>{content}</Button>
  return <div className="job-activity">
    {content}
    {status.togglePause && <Button size="icon" variant="ghost" onClick={status.togglePause}
      aria-label={status.paused ? 'Resume job' : 'Pause job'} title={status.paused ? 'Resume' : 'Pause'}>
      {status.paused ? <Play size={17} /> : <Pause size={17} />}
    </Button>}
    <Button variant="outline" onClick={open} aria-label={'View details for ' + status.label}><Eye size={16} /> View details</Button>
  </div>
}

function accountName(user: Session['user']) {
  const metadata = user.user_metadata
  if (typeof metadata.display_name === 'string' && metadata.display_name.trim()) return metadata.display_name.trim()
  const firstName = [metadata.first_name, metadata.given_name, metadata.full_name, metadata.name]
    .find((value): value is string => typeof value === 'string' && Boolean(value.trim()))
  return firstName?.trim().split(/\s+/)[0]
}

function ChangeEmail({ currentEmail, close }: { currentEmail?: string; close: () => void }) {
  const formId = useId()
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const nextEmail = email.trim()
  const unchanged = nextEmail.toLowerCase() === currentEmail?.toLowerCase()

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!supabase || busy || !nextEmail || unchanged) return
    setBusy(true)
    setError('')
    try {
      const { data, error } = await supabase.auth.updateUser({ email: nextEmail }, {
        emailRedirectTo: window.location.origin + window.location.pathname,
      })
      if (error) throw error
      setMessage(data.user?.email?.toLowerCase() === nextEmail.toLowerCase()
        ? 'Your email address was updated.'
        : 'Follow the confirmation links Supabase sends to complete the change. Check your new inbox and your current inbox.')
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  return <Modal title="Change email"
    close={() => { if (!busy) close() }}
    footer={message ? <Button onClick={close}>Done</Button> : <>
      <Button variant="outline" disabled={busy} onClick={close}>Cancel</Button>
      <Button type="submit" form={formId} disabled={busy || !nextEmail || unchanged}>
        {busy ? 'Sending…' : 'Send confirmation'}
      </Button>
    </>}>
    {message ? <p role="status" className="text-sm">{message}</p> :
      <form id={formId} className="grid gap-3" onSubmit={submit}>
        <FormField label="New email">{id => <Input id={id} type="email" autoComplete="email" required readOnly={busy}
          value={email} onChange={event => { setEmail(event.target.value); setError('') }} />}</FormField>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </form>}
  </Modal>
}

function AccountSettings({ user }: { user: Session['user'] }) {
  const { email } = user
  const [changingEmail, setChangingEmail] = useState(false)
  const nameId = useId()
  const emailName = email?.split('@')[0].split(/[._+-]/)[0] ?? ''
  const defaultName = accountName(user) ?? emailName.charAt(0).toUpperCase() + emailName.slice(1)
  const [name, setName] = useState(defaultName)
  const saved = useRef(name)
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState('')

  async function saveName() {
    const value = name.trim()
    if (!supabase || saving || value === saved.current) return
    if (!value) { setFeedback('Enter a name.'); return }
    setSaving(true)
    setFeedback('')
    try {
      const { error } = await supabase.auth.updateUser({ data: { display_name: value } })
      if (error) throw error
      saved.current = value
      setName(value)
    } catch (cause) {
      setFeedback(errorMessage(cause))
    } finally {
      setSaving(false)
    }
  }

  return <section>
    <h2>Account</h2>
    <div className="settings-data-rows">
      <dl><div className="settings-data-row">
        <dt className="text-sm font-medium">Email</dt>
        <dd className="flex min-w-0 max-w-[70vw] flex-wrap items-center justify-end gap-2 text-right text-sm text-muted-foreground">
          <span className="min-w-0 wrap-anywhere">{email}</span>
          <Button variant="outline" size="icon-sm" aria-label="Change email" title="Change email"
            onClick={() => setChangingEmail(true)}><Pen /></Button>
        </dd>
      </div></dl>
      <form onSubmit={event => { event.preventDefault(); void saveName() }}>
        <Field orientation="horizontal" className="settings-data-row">
          <FieldLabel htmlFor={nameId}>Name</FieldLabel>
          <Input id={nameId} value={name} autoComplete="given-name" maxLength={80} readOnly={saving} aria-busy={saving}
            className="w-[min(15rem,60vw)]" aria-invalid={Boolean(feedback)} aria-describedby={feedback ? nameId + '-error' : undefined}
            onChange={event => { setName(event.target.value); setFeedback('') }}
            onBlur={() => void saveName()} />
        </Field>
        {feedback && <p id={nameId + '-error'} role="alert" className="text-right text-sm text-destructive">{feedback}</p>}
      </form>
    </div>
    {changingEmail && <ChangeEmail currentEmail={email} close={() => setChangingEmail(false)} />}
  </section>
}

// Capture preferences apply to this device only, like the camera they describe.
function CaptureSettings() {
  const { keepPhotos, readingDetails } = useCapturePreferences()
  return <section>
    <h2>Capture</h2>
    <div className="settings-data-rows">
      <div className="settings-data-row">
        <div><h3><label htmlFor="keep-photos">Keep photos</label></h3><p>Save each photo, cropped to its passage, with the highlight. You can still choose for any single capture.</p></div>
        <Switch id="keep-photos" checked={keepPhotos} onCheckedChange={value => setCapturePreferences({ keepPhotos: value })} />
      </div>
      <div className="settings-data-row">
        <div><h3><label htmlFor="reading-details">Show reading details</label></h3><p>After reading a photo, show how long it took and how confident the reader was. Useful for testing on a phone.</p></div>
        <Switch id="reading-details" checked={readingDetails} onCheckedChange={value => setCapturePreferences({ readingDetails: value })} />
      </div>
    </div>
    <p className="muted mt-2 text-sm">These settings apply to this device.</p>
  </section>
}

function Workspace({ session }: { session: Session | null }) {
  const finishFormId = useId()
  const readingEditFormId = useId()
  const store = useMemo(() => createStore(session?.user.id), [session?.user.id])
  const notebook = useMemo(() => createNotebook(session?.user.id), [session?.user.id])
  const highlightStore = useMemo(() => highlightStoreFrom(notebook), [notebook])
  const account = session?.user.id ?? 'demo'
  const [entries, setEntries] = useState<Entry[]>([])
  const profileStore = useMemo(() => createProfileStore(account), [account])
  const [profile, setProfile] = useState(() => profileStore.load())
  const [insightFilters, setInsightFilters] = useState(defaultFinishedInsightFilters)
  const [classFilters, setClassFilters] = useState(emptyClassFilters)
  const [classSort, setClassSort] = useState<ClassificationSort | Archetype>()
  const [weightFilters, setWeightFilters] = useState(emptyWeightFilters)
  const [libraryPeriod, setLibraryPeriod] = useState<DateRange>()
  const [chartSelection, setChartSelection] = useState<{ label: string; ids: Set<string> }>()
  const applyingDrill = useRef(false)
  useEffect(() => {
    const refresh = (event: StorageEvent) => {
      if (event.key === profileStore.key || event.key === null) setProfile(profileStore.load())
    }
    addEventListener('storage', refresh)
    return () => removeEventListener('storage', refresh)
  }, [profileStore])
  const classes = useMemo(() => new Map(entries.map(entry => [entry.id, classification(entry, profile)])), [entries, profile])
  function updateProfile(change: (latest: ProfileData) => ProfileData) {
    setProfile(profileStore.update(change))
  }
  // Save a separate AI classification for each book (bulk AI classification, and later onboarding).
  // Never overwrites a book that gained a classification since the prompt was made (detail page, another tab).
  function classifyEach(results: AppliedClassification[]) {
    const unprocessed = results.filter(({ entry }) => !classification(entry, profile).classified)
    const skipped = results.length - unprocessed.length
    if (unprocessed.length) updateProfile(latest => {
      const books = { ...latest.books }
      const classificationUpdatedAt = new Date().toISOString()
      for (const { entry, weights, rationale, provider } of unprocessed) {
        if (classification(entry, latest).classified) continue
        books[entry.id] = { ...books[entry.id],
          assessment: { ...createAssessment(weights, 'external-ai', rationale, classificationUpdatedAt), provider } }
      }
      return { ...latest, books }
    })
    const saved = unprocessed.length + (unprocessed.length === 1 ? ' book classified.' : ' books classified.')
    if (skipped) toast.success(saved, { description: skipped + (skipped === 1 ? ' book was' : ' books were') + ' already classified and left unchanged.' })
    else toast.success(saved)
    return unprocessed.length
  }

  const syncHistory = useMemo(() => createSyncHistory(account), [account])
  const [, setSyncHistoryVersion] = useState(0)
  const updateSyncHistory = useCallback(() => setSyncHistoryVersion(version => version + 1), [])
  const currentEntries = useRef<Entry[]>([])
  currentEntries.current = entries
  const [prefs, setPrefs] = useState(defaults)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [error, setError] = useState('')
  const [dialog, setDialog] = useState<'add' | 'annotation' | null>(null)
  const [notebookRevision, setNotebookRevision] = useState(0)
  const [bookSearchOpen, setBookSearchOpen] = useState(false)
  const [notebookSearch, setNotebookSearch] = useState<{ entryId: string; match: NotebookMatch }>()
  useEffect(() => {
    if (!notebookSearch) return
    const dismiss = (event: PointerEvent) => {
      if (!(event.target instanceof Element && event.target.closest('[data-notebook-match]'))) setNotebookSearch(undefined)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [notebookSearch])
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
      event.preventDefault()
      setBookSearchOpen(true)
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [])
  const [enriching, setEnriching] = useState<Entry[] | null>(null)
  const [importing, setImporting] = useState(false)
  const [openJob, setOpenJob] = useState<'import' | 'metadata' | null>(null)
  const [importStatus, setImportStatus] = useState<JobStatus | null>(null)
  const [metadataStatus, setMetadataStatus] = useState<JobStatus | null>(null)
  const [finish, setFinish] = useState<{ items: Entry[]; reading: Reading; bulk?: boolean } | null>(null)
  const [bulkEdit, setBulkEdit] = useState<{ field: ReadingEdit; items: Entry[]; reading: Reading } | null>(null)
  const [deleting, setDeleting] = useState<Entry[] | 'library' | null>(null)
  const [modalError, setModalError] = useState('')
  const [busy, setBusy] = useState(false)
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('folio-sidebar') === 'collapsed')
  const sidebarDragStart = useRef<number | null>(null)
  const [grouping, setGrouping] = useState<LibraryGrouping>(() => {
    const stored = localStorage.getItem('folio-library-group')
    return stored && stored in libraryGroupings ? stored as LibraryGrouping : 'auto'
  })
  const [filters, setFilters] = useState(emptyLibraryFilters)
  const [selected, setSelected] = useState(() => new Set<string>())
  const selectionAnchor = useRef<string | null>(null)
  const route = useRoute()
  const isInsights = route === 'insights'
  const isHome = route === 'home'
  const isNotebook = route === 'notebook'
  const isImport = route === 'import'
  const isLibrary = route !== 'settings' && !isInsights && !isHome && !isNotebook && !isImport
  const view = libraryStatusViews.find(item => item.page === route)
  const previousRoute = useRef(route)
  const entry = route.startsWith('book/') ? entries.find(item => item.id === route.slice(5)) : undefined
  const bookHref = (id: string) => '#book/' + id
  const scope = view?.page ?? ''
  const filterSource = filters.needsReview
    ? syncHistory.load(entries).filter(item => needsSyncReview(item.result)).map(item => item.entry)
    : entries
  const filtered = selectLibrary(filterSource.filter(item => {
    if (chartSelection && !chartSelection.ids.has(item.id) || libraryPeriod && !datesMatch(item, libraryPeriod)) return false
    const current = classes.get(item.id)!
    if (!archetypes.every(name => !weightFilters[name].length ||
      weightFilters[name].some(minimum => matchesWeightBand(current.weights, name, minimum)))) return false
    return matchesClassFilters(current, classFilters)
  }), { ...filters, genre: '', status: scope || filters.status }, prefs.preferred_sort_order)
  if (classSort && classSort in weightSorts) {
    const name = classSort as Archetype
    const weight = (item: Entry) => classes.get(item.id)?.weights?.[name] ?? -1
    filtered.sort((a, b) => weight(b) - weight(a) || a.book.title.localeCompare(b.book.title))
  } else if (classSort) {
    const field = classFields[classSort as ClassificationSort]
    const first = (item: Entry) => [...classes.get(item.id)![field]].sort((a, b) => a.localeCompare(b))[0] ?? '\uffff'
    filtered.sort((a, b) => first(a).localeCompare(first(b)) || a.book.title.localeCompare(b.book.title))
  }
  const [bulkActionsOpen, setBulkActionsOpen] = useState(false)
  const selectedBooks = filtered.filter(item => selected.has(item.id))
  const hasFilters = Boolean(chartSelection || libraryPeriod) || filters.needsReview || [filters.status, filters.author, filters.year, filters.rating, ...Object.values(classFilters), ...Object.values(weightFilters)].some(values => values.length > 0)
  const reloadVersion = useRef(0)
  const reload = useCallback(async () => {
    const version = ++reloadVersion.current
    const snapshot = await store.load()
    if (version === reloadVersion.current) {
      currentEntries.current = snapshot.entries
      setEntries(snapshot.entries)
      setPrefs(snapshot.preferences)
    }
  }, [store])

  const initialize = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    try { await reload() }
    catch (cause) { setLoadError(errorMessage(cause)) }
    finally { setLoading(false) }
  }, [reload])
  useEffect(() => { void initialize() }, [initialize])
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') void reload().catch(cause => setError(errorMessage(cause)))
    }
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('storage', refresh)
    const interval = session ? window.setInterval(refresh, 60000) : undefined
    return () => {
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('storage', refresh)
      window.clearInterval(interval)
    }
  }, [reload, session])
  function clearLibraryFilters() {
    setFilters(emptyLibraryFilters)
    setClassFilters(emptyClassFilters)
    setWeightFilters(emptyWeightFilters)
    setLibraryPeriod(undefined)
    setChartSelection(undefined)
  }

  const openInsightBooks: InsightDrill = (label, ids, facets) => {
    const result = libraryDrillFilters(entries, classes, { ...insightFilters, status: 'finished' }, label, ids, facets)
    applyingDrill.current = true
    setFilters(result.basic)
    setClassFilters(result.classification)
    setWeightFilters(emptyWeightFilters)
    setLibraryPeriod(result.period.from || result.period.to ? result.period : undefined)
    setChartSelection(result.selection)
    window.location.hash = 'all'
  }

  useEffect(() => {
    const prior = previousRoute.current
    previousRoute.current = route
    if (applyingDrill.current && route === 'all') applyingDrill.current = false
    else if (!(route.startsWith('book/') || prior.startsWith('book/') && route === 'all')) clearLibraryFilters()
    setError('')
    window.scrollTo(0, 0)
  }, [route])
  useEffect(() => { setSelected(new Set()); selectionAnchor.current = null }, [route, filters])

  async function setPreferences(patch: Partial<Preferences>) {
    setError('')
    try { await store.preferences(patch); setPrefs(current => ({ ...current, ...patch })) }
    catch (cause) { setError(errorMessage(cause)) }
  }

  async function saveRefresh() {
    try { await reload() }
    catch (cause) { setError('Saved. Could not refresh the library. ' + errorMessage(cause)) }
  }

  async function add(book: Metadata, reading: Reading) {
    if (currentEntries.current.some(entry => duplicate(entry.book, book))) throw new Error('This book is already in your library.')
    const item = await store.add(book, reading)
    reloadVersion.current++
    currentEntries.current = [item, ...currentEntries.current.filter(entry => entry.id !== item.id)]
    setEntries(current => [item, ...current.filter(entry => entry.id !== item.id)])
  }

  useEffect(() => { if (isImport && !importing) setImporting(true) }, [isImport, importing])

  function startImport() {
    setImporting(true)
    window.location.hash = 'import'
  }

  function startMetadata(items: Entry[]) {
    if (!enriching) setEnriching(items)
    setOpenJob('metadata')
  }

  async function saveBookMetadata(item: Entry, found: Metadata) {
    const current = currentEntries.current.find(entry => entry.id === item.id)
    if (!current) throw new Error('This book is no longer in your library.')
    const metadata = fillBookMetadata(current.book, found)
    await store.updateBook(item.book_id, metadata)
    reloadVersion.current++
    setEntries(items => items.map(entry => entry.id === item.id ?
      { ...entry, book: { ...entry.book, ...metadata, updated_at: new Date().toISOString() } } : entry))
    return metadata
  }

  async function updateReading(item: Entry, reading: Partial<Reading>) {
    await store.updateReading(item.id, reading)
    reloadVersion.current++
    setEntries(current => current.map(entry => entry.id === item.id ? { ...entry, ...reading, updated_at: new Date().toISOString() } : entry))
  }

  function toggleBooks(ids: string[]) {
    setSelected(current => {
      const next = new Set(current)
      const remove = ids.every(id => current.has(id))
      for (const id of ids) {
        if (remove) next.delete(id)
        else next.add(id)
      }
      return next
    })
  }

  function clearSelection() {
    setBulkActionsOpen(false)
    selectionAnchor.current = null
    setSelected(new Set())
  }

  function selectBook(id: string, extend: boolean) {
    if (extend && selectionAnchor.current) {
      const start = displayOrder.findIndex(item => item.id === selectionAnchor.current)
      const end = displayOrder.findIndex(item => item.id === id)
      if (start >= 0 && end >= 0) {
        const range = displayOrder.slice(Math.min(start, end), Math.max(start, end) + 1)
        setSelected(current => new Set([...current, ...range.map(item => item.id)]))
        return
      }
    }
    selectionAnchor.current = id
    toggleBooks([id])
  }

  async function updateBooksReading(items: Entry[], reading: Partial<Reading>) {
    if (items.length === 1) return updateReading(items[0], reading)
    const ids = new Set(items.map(item => item.id))
    try {
      await store.updateReadingMany([...ids], reading)
    } catch (cause) {
      await reload().catch(() => {})
      throw cause
    }
    reloadVersion.current++
    const updated_at = new Date().toISOString()
    setEntries(current => current.map(item => ids.has(item.id) ? { ...item, ...reading, updated_at } : item))
  }

  async function changeSelectedStatus(status: Status) {
    const items = selectedBooks.filter(item => item.status !== status)
    if (!items.length) return
    const reading = changeStatus(items[0], status)
    if (status === 'finished') {
      setModalError('')
      setFinish({ items, reading, bulk: true })
      return
    }
    setBusy(true)
    setError('')
    try {
      await updateBooksReading(items, { status, finished_at: null, finished_year: null })
      clearSelection()
      toast.success(items.length + (items.length === 1 ? ' book updated.' : ' books updated.'))
    } catch (cause) { setError(errorMessage(cause)) }
    finally { setBusy(false) }
  }

  async function saveFinish(e: FormEvent) {
    e.preventDefault()
    if (!finish) return
    const { status, finished_at, finished_year } = finish.reading
    setBusy(true)
    setModalError('')
    try {
      await updateBooksReading(finish.items, { status, finished_at, finished_year })
      setFinish(null)
      if (finish.bulk) {
        clearSelection()
        toast.success(finish.items.length + (finish.items.length === 1 ? ' book updated.' : ' books updated.'))
      }
    } catch (cause) { setModalError(errorMessage(cause)) }
    finally { setBusy(false) }
  }

  function openReadingEdit(field: ReadingEdit) {
    const items = field === 'completion' ? selectedBooks.filter(item => item.status === 'finished') : selectedBooks
    if (!items.length) return
    setModalError('')
    setBulkEdit({ field, items, reading: { ...blankReading, status: field === 'completion' ? 'finished' : 'want' } })
  }

  function changeReadingEdit(patch: Partial<Reading>) {
    setBulkEdit(current => current && { ...current, reading: { ...current.reading, ...patch } })
  }

  async function saveReadingEdit(clear = false) {
    if (!bulkEdit) return
    const { reading, field, items } = bulkEdit
    const patch = field === 'started' ? { started_at: clear ? null : reading.started_at }
      : field === 'rating' ? { rating: clear ? null : reading.rating }
      : { finished_at: clear ? null : reading.finished_at, finished_year: clear ? null : reading.finished_year }
    setBusy(true)
    setModalError('')
    try {
      await updateBooksReading(items, patch)
      setBulkEdit(null)
      toast.success(items.length + (items.length === 1 ? ' book updated.' : ' books updated.'))
    } catch (cause) { setModalError(errorMessage(cause)) }
    finally { setBusy(false) }
  }

  function askDelete(items: Entry[]) { setModalError(''); setDeleting(items) }
  async function remove() {
    if (!deleting) return
    setBusy(true)
    setModalError('')
    try {
      const removedIds = (deleting === 'library' ? currentEntries.current : deleting).map(item => item.id)
      await notebook.deleteBooks(removedIds, async () => {
        if (deleting === 'library') await store.clear()
        else if (deleting.length === 1) await store.remove(deleting[0])
        else await store.removeMany(deleting)
      })
      reloadVersion.current++
      const ids = new Set((deleting === 'library' ? currentEntries.current : deleting).map(item => item.id))
      const remaining = deleting === 'library' ? [] : currentEntries.current.filter(item => !ids.has(item.id))
      currentEntries.current = remaining
      setEntries(remaining)
      if (entry && ids.has(entry.id)) window.location.hash = 'all'
      setSelected(current => new Set([...current].filter(id => !ids.has(id))))
      setDeleting(null)
      try {
        updateProfile(latest => ({
          ...latest,
          books: deleting === 'library' ? {} : Object.fromEntries(Object.entries(latest.books).filter(([id]) => !ids.has(id))),
          authors: deleting === 'library' ? {} : Object.fromEntries(Object.entries(latest.authors).filter(([id]) => !ids.has(id.split(':', 1)[0]))),
        }))
      } catch { setError('The books were deleted, but Folio could not clear the associated local classification data.') }
      if (deleting === 'library') toast.success('Library deleted.')
      else if (deleting.length === 1) toast.success(deleting[0].book.title, { description: 'Removed from your library' })
      else toast.success(deleting.length + ' books removed from your library')
    } catch (cause) {
      if (deleting !== 'library' && deleting.length > 1) await reload().catch(() => {})
      setModalError(errorMessage(cause))
    }
    finally { setBusy(false) }
  }

  async function signOut() {
    try {
      const result = await supabase?.auth.signOut()
      if (result?.error) throw result.error
      window.location.hash = 'all'
    } catch (cause) { setError(errorMessage(cause)) }
  }

  function download(format: 'md' | 'json' | 'csv') {
    const content = format === 'md' ? exportMarkdown(entries, false, profile) : format === 'json' ? exportJson(entries, profile) : exportCsv(entries)
    const mime = { md: 'text/markdown', json: 'application/json', csv: 'text/csv' }[format]
    const url = URL.createObjectURL(new Blob([content], { type: mime + ';charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'folio-reading-list.' + format
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const [copyText, setCopyText] = useState('')
  const [bulkClassifyOpen, setBulkClassifyOpen] = useState(false)
  async function copyContext() {
    const context = exportMarkdown(entries, true)
    try { await navigator.clipboard.writeText(context); toast.success('Reading context copied.') }
    catch { setCopyText(context) }
  }

  const theme = prefs.theme
  const setTheme = (value: Preferences['theme']) => void setPreferences({ theme: value })
  const years = [...new Set(entries.flatMap(item => item.finished_year == null ? [] : [item.finished_year]))].sort((a, b) => b - a)
  const filterGroups: FilterGroup[] = [
    ...(!scope ? [{
      label: 'Reading status', values: filters.status, options: Object.entries(statuses),
      change: (value: string, checked: boolean) => setFilters(current => ({ ...current, status: toggleFilter(current.status, value as Status, checked) })),
    }] : []),
    { label: 'Author', searchPlaceholder: 'Search authors', values: filters.author, options: [...new Set(entries.flatMap(item => item.book.authors))].sort().map(name => [name, name]),
      change: (value, checked) => setFilters(current => ({ ...current, author: toggleFilter(current.author, value, checked) })) },
    { label: 'Year read', values: filters.year, options: [...years.map(year => [String(year), String(year)] as [string, string]), ['unknown', 'Unknown year']],
      change: (value, checked) => setFilters(current => ({ ...current, year: toggleFilter(current.year, value, checked) })) },
    { label: 'Rating', values: filters.rating, options: [5, 4, 3, 2, 1].map(n => [String(n), n + (n === 1 ? ' star' : ' stars')]),
      change: (value, checked) => setFilters(current => ({ ...current, rating: toggleFilter(current.rating, value, checked) })) },
    ...(Object.keys(classFields) as ClassificationSort[]).map((key): FilterGroup => ({
      label: classificationSorts[key],
      searchPlaceholder: key === 'genre' ? 'Search genres' : key === 'subject' ? 'Search subjects' : undefined,
      values: classFilters[key],
      options: key === 'archetype' ? [...archetypes.map((name): [string, string] => [name, name]), [unclassified, 'Unclassified']]
        : labels([...classes.values()].flatMap(value => [...value[classFields[key]]])).sort().map(label => [label, label]),
      change: (value, checked) => setClassFilters(current => ({ ...current, [key]: toggleFilter(current[key], value, checked) })),
    })),
    ...archetypes.map((name): FilterGroup => ({
      label: weightSorts[name],
      values: weightFilters[name],
      options: weightBands.map(({ min, max }) => [String(min), min === 0 ? '0%' : min === 1 ? 'Above 0% to under 25%' : max === 100 ? '75–100%' : min + '% to under ' + (max + 1) + '%']),
      change: (value, checked) => setWeightFilters(current => ({ ...current, [name]: toggleFilter(current[name], value, checked) })),
    })),
  ]
  const activeFilterGroups: FilterGroup[] = [...filterGroups]
  if (libraryPeriod) {
    const { from, to } = libraryPeriod
    const dateLabel = from && to ? from + ' – ' + to : from ? 'From ' + from : 'Through ' + to
    activeFilterGroups.push({ label: 'Period', values: ['range'], options: [['range', dateLabel]], change: () => setLibraryPeriod(undefined) })
  }
  if (chartSelection) {
    activeFilterGroups.push({ label: 'Matching books', values: ['selection'], options: [['selection', chartSelection.label]],
      change: () => setChartSelection(undefined) })
  }
  const changeReview = (needsReview: boolean) => setFilters(current => ({ ...current, needsReview }))

  // "Automatic" keeps the original behaviour: group the Read view by year when sorted by date.
  const effectiveGrouping = grouping !== 'auto' ? grouping
    : scope === 'finished' && filters.year.length !== 1 && !classSort &&
      (prefs.preferred_sort_order === 'added' || prefs.preferred_sort_order === 'finished') ? 'year' : 'none'
  const groups = effectiveGrouping === 'year'
    ? [...years, null].map(year => ({
      key: String(year), label: year ? String(year) : scope === 'finished' ? 'Unknown year' : 'No year read',
      items: filtered.filter(item => item.finished_year === year),
    }))
    : effectiveGrouping === 'status'
      ? (Object.keys(statuses) as Status[]).map(status => ({ key: status, label: statuses[status], items: filtered.filter(item => item.status === status) }))
      : []
  const visibleGroups = groups.filter(group => group.items.length > 0)
  const displayOrder = visibleGroups.length ? visibleGroups.flatMap(group => group.items) : filtered

  const isGridView = prefs.preferred_library_view === 'grid'
  const grid = (items: Entry[]) => <div className={'books ' + prefs.preferred_library_view}>{items.map(item => {
    const href = bookHref(item.id)
    const cover = <Cover book={item.book} index={entries.indexOf(item)} />
    const authors = item.book.authors.join(', ')
    const selection = <div className="book-selection" data-selected={selected.has(item.id)}>
      <SelectionCheckbox label={'Select ' + item.book.title} ids={[item.id]} selected={selected} disabled={busy} toggle={([id], extend) => selectBook(id, extend)} />
    </div>
    const rating = <Stars rating={item.rating} />

    return <article key={item.id} className={isGridView ? 'book-item @container' : 'book-item'}>
      {selection}
      {isGridView ? <Card
        className="h-full min-h-[115cqw] bg-transparent pt-[clamp(1rem,15cqw,2.5rem)] pb-[clamp(1rem,11cqw,2rem)] text-center transition-colors hover:bg-card active:bg-card">
        <CardContent>
          <a href={href} className="grid justify-items-center gap-[clamp(0.75rem,9cqw,1.75rem)] after:absolute after:inset-0 after:rounded-xl focus-visible:outline-hidden focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring">
            <div className="w-[min(40cqw,9rem,calc(100cqw-4.5rem))]">{cover}</div>
            <div className="min-w-0">
              <CardTitle className="book-title">{item.book.title}</CardTitle>
              {authors && <div className="mt-2 text-[0.81rem] break-words text-muted-foreground">{authors}</div>}
            </div>
          </a>
        </CardContent>
        {item.rating != null && <CardContent className="mt-auto">{rating}</CardContent>}
      </Card> : <>
        <a className="book-cover-link" href={href} aria-label={'Open ' + item.book.title}>{cover}</a>
        <div className="book-text"><a className="book-title" href={href}>{item.book.title}</a>{authors && <div className="book-author">{authors}</div>}</div>
        <div className="book-rating">{rating}</div>
      </>}
    </article>
  })}</div>

  const compactJobActivity = <>
    {importStatus && <JobActivity status={importStatus} icon={FileUp} compact open={() => { window.location.hash = 'import' }} />}
    {metadataStatus && <JobActivity status={metadataStatus} collapsedLabel="Sync" compact open={() => setOpenJob('metadata')} />}
  </>

  function setSidebarOpen(open: boolean) {
    localStorage.setItem('folio-sidebar', open ? 'expanded' : 'collapsed')
    setCollapsed(!open)
  }

  const accountLabel = session ? accountName(session.user) ?? session.user.email ?? 'Account' : 'Demo account'
  const libraryMenuItems = <>
    <DropdownMenuItem asChild><a href="#all" aria-current={route === 'all' ? 'page' : undefined}>All books</a></DropdownMenuItem>
    <DropdownMenuSeparator />
    {libraryStatusViews.map(({ page, label }) => {
      const Icon = statusIcons[page]
      return <DropdownMenuItem key={page} asChild>
        <a href={'#' + page} aria-current={route === page ? 'page' : undefined}><Icon />{label}</a>
      </DropdownMenuItem>
    })}
  </>
  return <TooltipProvider><SidebarProvider className="workspace" open={!collapsed} onOpenChange={setSidebarOpen}>
    <Theme value={theme} />
    <Sidebar collapsible="icon">
      <SidebarHeader className="flex-row items-center justify-between gap-2 pt-5 group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:pt-3">
        <Brand />
        <div className="flex items-center gap-y-1 gap-x-[2px] group-data-[collapsible=icon]:flex-col">
          <Button variant="ghost" size="icon" aria-label="Search library" title="Search library"
            className="hover:bg-sidebar-accent hover:text-sidebar-accent-foreground dark:hover:bg-sidebar-accent"
            onClick={() => setBookSearchOpen(true)}><Search /></Button>
          <Button variant="outline" size="icon" aria-label="Add to notebook" title="Add to notebook"
            disabled={!entries.length} onClick={() => setDialog('annotation')}><PenLine /></Button>
        </div>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup><SidebarGroupContent>
          <nav aria-label="Primary navigation" className="flex flex-col gap-4"><SidebarMenu className="gap-px">
            <SidebarMenuItem><SidebarMenuButton asChild tooltip="Home" isActive={isHome}>
              <a href="#home" aria-current={isHome ? 'page' : undefined}><House /><span>Home</span></a>
            </SidebarMenuButton></SidebarMenuItem>
            <SidebarMenuItem><SidebarMenuButton asChild tooltip="Notebook" isActive={isNotebook}>
              <a href="#notebook" aria-current={isNotebook ? 'page' : undefined}><NotebookPen /><span>Notebook</span></a>
            </SidebarMenuButton></SidebarMenuItem>
            <SidebarMenuItem><SidebarMenuButton asChild tooltip="Insights" isActive={isInsights}>
              <a href="#insights" aria-current={isInsights ? 'page' : undefined}><ChartNoAxesColumn /><span>Insights</span></a>
            </SidebarMenuButton></SidebarMenuItem>
          </SidebarMenu><SidebarMenu className="gap-px">
            <SidebarMenuItem>
              {collapsed ? <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <SidebarMenuButton tooltip="Library" aria-label="Library" isActive={isLibrary} className="justify-center">
                    <span aria-hidden="true">L</span>
                  </SidebarMenuButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent side="right" align="start">{libraryMenuItems}</DropdownMenuContent>
              </DropdownMenu> : <SidebarMenuButton asChild tooltip="Library" isActive={isLibrary && !view}>
                <a href="#all" aria-current={route === 'all' ? 'page' : undefined}><span>Library</span></a>
              </SidebarMenuButton>}
            </SidebarMenuItem>
            {!collapsed && libraryStatusViews.map(({ page, label }) => {
              const Icon = statusIcons[page]
              return <SidebarMenuItem key={page}>
                <SidebarMenuButton asChild isActive={route === page}>
                  <a href={'#' + page} aria-current={route === page ? 'page' : undefined}><Icon /><span>{label}</span></a>
                </SidebarMenuButton>
              </SidebarMenuItem>
            })}
          </SidebarMenu></nav>
        </SidebarGroupContent></SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        {(importStatus || metadataStatus) && <>
          <div className="sidebar-jobs">{compactJobActivity}</div>
          <SidebarSeparator className="mx-0" />
        </>}
        <SidebarMenu><SidebarMenuItem>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <SidebarMenuButton size="lg" tooltip={accountLabel} aria-label={accountLabel + ' menu'}
                className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground">
                <Avatar size="sm" aria-hidden="true" className="rounded-md after:rounded-md group-data-[collapsible=icon]:size-4!">
                  <AvatarFallback className="rounded-md bg-sidebar-accent text-sidebar-accent-foreground group-data-[collapsible=icon]:text-[0.625rem]">
                    {Array.from(accountLabel)[0]?.toLocaleUpperCase()}
                  </AvatarFallback>
                </Avatar>
                <span className="min-w-0 flex-1 truncate font-medium">{accountLabel}</span>
                <ChevronsUpDown className="ml-auto size-4 text-muted-foreground group-data-[collapsible=icon]:hidden" aria-hidden="true" />
              </SidebarMenuButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent side={collapsed ? 'right' : 'top'} align="end" className="min-w-44">
              <DropdownMenuItem asChild><a href="#settings"><Settings /> Settings</a></DropdownMenuItem>
              {session && <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => void signOut()}><LogOut /> Sign out</DropdownMenuItem>
              </>}
            </DropdownMenuContent>
          </DropdownMenu>
        </SidebarMenuItem></SidebarMenu>
      </SidebarFooter>
      <SidebarRail type="button" tabIndex={0} aria-expanded={!collapsed}
        aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        title={collapsed ? 'Drag right to expand sidebar' : 'Drag left to collapse sidebar'}
        className="touch-none active:after:bg-sidebar-border focus-visible:after:bg-ring"
        onClick={event => { if (event.detail === 0) setSidebarOpen(collapsed) }}
        onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0) return
          sidebarDragStart.current = event.clientX
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerUp={event => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId) || sidebarDragStart.current === null) return
          const distance = event.clientX - sidebarDragStart.current
          if (collapsed ? distance >= 24 : distance <= -24) setSidebarOpen(collapsed)
        }}
        onLostPointerCapture={() => { sidebarDragStart.current = null }}
      />
    </Sidebar>
    <SidebarInset>
    <header className="mobile-header"><Brand />
      <div className="mobile-header-actions">
        {(importStatus || metadataStatus) && <div className="mobile-jobs">{compactJobActivity}</div>}
        <Button variant="outline" size="icon" aria-label="Add to notebook" disabled={!entries.length} onClick={() => setDialog('annotation')}><PenLine /></Button>
        <Button variant="ghost" size="icon" aria-label="Search library" onClick={() => setBookSearchOpen(true)}><Search size={19} /></Button>
      </div>
    </header>
    <div className="main-content">
      {error && <Alert variant="destructive" className="mb-4"><AlertDescription>{error}</AlertDescription>
        <AlertAction><Button variant="ghost" size="sm" onClick={() => setError('')}>Dismiss</Button></AlertAction></Alert>}
      {loading ? <p role="status" className="muted">Loading library…</p> : loadError ? <BlankState role="alert" title="Couldn't load your library" description={loadError}>
          <Button variant="outline" onClick={() => void initialize()}>Retry</Button>
        </BlankState> :
        isImport ? null :
        isHome ? <Home entries={entries} addBook={() => setDialog('add')} importLibrary={startImport} /> :
        isNotebook ? <div className="notebook-page mx-auto flex w-full max-w-4xl flex-1 flex-col">
          <header className="page-heading flex-wrap">
            <h1>Notebook</h1>
            <Button variant="outline" disabled={!entries.length} onClick={() => setDialog('annotation')}><PenLine /> Add to notebook</Button>
          </header>
          <NotebookView revision={notebookRevision} library={entries} notebook={notebook} />
        </div> :
        isInsights ? <Suspense fallback={<p role="status" className="muted">Loading insights…</p>}><Insights entries={entries} profile={profile} filters={insightFilters} setFilters={setInsightFilters}
          drill={openInsightBooks} /></Suspense> :
        route === 'settings' ? <div className="settings-page">
          <header className="page-heading"><div><h1>Settings</h1><p>Manage your account, appearance, and reading data.</p></div></header>
          {session && <AccountSettings user={session.user} />}
          <section>
            <h2>Appearance</h2>
            <div className="settings-data-rows">
              <div className="settings-data-row">
                <div><h3>Theme</h3><p>Select your app color scheme.</p></div>
                <NativeSelect aria-label="Theme" value={theme} onChange={e => setTheme(e.target.value as Preferences['theme'])}>
                  <NativeSelectOption value="system">System</NativeSelectOption><NativeSelectOption value="light">Light</NativeSelectOption><NativeSelectOption value="dark">Dark</NativeSelectOption>
                </NativeSelect>
              </div>
            </div>
          </section>
          <CaptureSettings />
          <section>
            <h2>AI</h2>
            <div className="settings-data-rows">
              <ExternalClassificationSettings preferences={profile.external} save={external => updateProfile(latest => ({ ...latest, external }))} />
              <div className="settings-data-row">
                <div><h3>Classify books</h3><p>Get a prompt for your AI provider that classifies your books in batches, then paste the replies back to save them.</p></div>
                <Button variant="outline" disabled={!entries.length} onClick={() => setBulkClassifyOpen(true)}><Sparkles /> Classify books</Button>
              </div>
            </div>
          </section>
          <section>
            <h2>Reading data</h2>
            <div className="settings-data-rows">
              <div className="settings-data-row">
                <div><h3>Import</h3><p>Bring books and reading history in from a Markdown list.</p></div>
                <Button variant="outline" onClick={startImport}><FileUp size={16} /> {importing ? 'Open import' : 'Import library'}</Button>
              </div>
              <div className="settings-data-row">
                <div><h3>Sync book details</h3><p>Fill in missing covers and book information from Open Library.</p></div>
                {!metadataStatus && <Button variant="outline" disabled={!enriching && !entries.some(item => needsBookMetadata(item.book))}
                  onClick={() => startMetadata(entries.filter(item => needsBookMetadata(item.book)))}>
                  <RefreshCw size={16} /> Sync
                </Button>}
                {metadataStatus && <div className="settings-data-status">
                  <JobActivity status={metadataStatus} open={() => setOpenJob('metadata')} />
                </div>}
              </div>
            </div>
          </section>
          {importStatus && <section><h2>Activity</h2><JobActivity status={importStatus} icon={FileUp} open={() => { window.location.hash = 'import' }} /></section>}
          <section>
            <h2>Export library</h2>
            <div className="settings-data-rows">
              <div className="settings-data-row">
                <div><h3>Export</h3><p>Save your books and reading history. Markdown and JSON also include your reading profile.</p></div>
                <Menu trigger={<><Download size={15} /> Export <ChevronDown size={14} /></>} label="Export library" textTrigger>
                  <DropdownMenuItem onSelect={() => download('md')}>Markdown</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => download('json')}>JSON</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => download('csv')}>CSV</DropdownMenuItem>
                </Menu>
              </div>
              <div className="settings-data-row">
                <div><h3>Reading context</h3><p>Copy a short Markdown summary of titles, authors, and ratings for pasting elsewhere.</p></div>
                <Button variant="outline" onClick={() => void copyContext()}><Copy size={16} /> Copy context</Button>
              </div>
            </div>
          </section>
          <section>
            <div className="settings-data-row settings-standalone-row">
              <div><h2>Delete library</h2><p>Permanently remove all books, notes, ratings, and reading history. Your account and preferences stay intact.</p></div>
              <Button variant="destructive" disabled={!entries.length} onClick={() => { setModalError(''); setDeleting('library') }}><Trash2 size={16} /> Delete library</Button>
            </div>
          </section>
        </div> : entry ? <BookDetail key={entry.id} entry={entry} notebook={notebook} notebookRevision={notebookRevision}
          notebookMatch={notebookSearch?.entryId === entry.id ? notebookSearch.match : undefined}
          back={() => { window.location.hash = 'all' }} classifiedMetadata={classes.get(entry.id)}
          remove={() => askDelete([entry])} updateReading={reading => updateReading(entry, reading)} /> :
        route.startsWith('book/') ? <BlankState icon={<BookOpen />} title="Book not found">
          <Button variant="outline" asChild><a href="#all">Back to library</a></Button>
        </BlankState> :
        <>
          <header className="page-heading flex-wrap">
            <h1>{view?.label ?? 'Library'}</h1>
            <Button onClick={() => setDialog('add')}><Plus /> Add book</Button>
          </header>
          <div className="library-toolbar">
            <span aria-live="polite" className="text-sm text-muted-foreground">{filtered.length} {filtered.length === 1 ? 'book' : 'books'}</span>
            <div className="library-toolbar-actions">
              <LibraryFilterMenu groups={filterGroups} needsReview={filters.needsReview} changeReview={changeReview} />
              <Popover label="Library display settings" tooltip="Display options" trigger={<Settings2 size={19} aria-hidden="true" />}>
                <div className="library-display-row">
                  <span id="library-view-label">View</span>
                  <ToggleGroup type="single" variant="outline" size="sm" aria-labelledby="library-view-label" className="justify-self-end"
                    value={prefs.preferred_library_view} onValueChange={view => { if (view) void setPreferences({ preferred_library_view: view as 'grid' | 'list' }) }}>
                    {([['grid', Grid2X2], ['list', List]] as const).map(([view, Icon]) =>
                      <ToggleGroupItem key={view} value={view} aria-label={view === 'grid' ? 'Grid view' : 'List view'}><Icon /></ToggleGroupItem>)}
                  </ToggleGroup>
                </div>
                <div className="library-display-row"><Label htmlFor="library-group">Group by</Label>
                  <NativeSelect id="library-group" size="sm" className="justify-self-end" value={grouping} onChange={event => {
                    const value = event.target.value as LibraryGrouping
                    localStorage.setItem('folio-library-group', value); setGrouping(value)
                  }}>
                    {Object.entries(libraryGroupings).map(([value, title]) => <NativeSelectOption key={value} value={value}>{title}</NativeSelectOption>)}
                  </NativeSelect>
                </div>
                <div className="library-display-row"><Label htmlFor="library-sort">Sort by</Label>
                  <NativeSelect id="library-sort" size="sm" className="justify-self-end" value={classSort ?? prefs.preferred_sort_order} onChange={event => {
                    const value = event.target.value
                    if (value in classificationSorts || value in weightSorts) setClassSort(value as ClassificationSort | Archetype)
                    else { setClassSort(undefined); void setPreferences({ preferred_sort_order: value as Sort }) }
                  }}>
                    {Object.entries({ ...sorts, ...classificationSorts, ...weightSorts }).map(([value, title]) =>
                      <NativeSelectOption key={value} value={value}>{title}</NativeSelectOption>)}
                  </NativeSelect>
                </div>
              </Popover>
            </div>
          </div>
          <ActiveLibraryFilters groups={activeFilterGroups} needsReview={filters.needsReview}
            clearReview={() => changeReview(false)} clearAll={clearLibraryFilters} />
          {selectedBooks.length > 0 && <div className="library-selection" role="group" aria-label="Bulk actions for selected books">
              <span role="status" className="muted">{selectedBooks.length} selected</span>
              <Button variant="outline" disabled={busy} aria-haspopup="dialog" onClick={() => setBulkActionsOpen(true)}>
                <CommandIcon /> Actions
              </Button>
              {bulkActionsOpen && <CommandPalette open onOpenChange={open => { if (!open) setBulkActionsOpen(false) }}
                title="Library actions" description="Choose an action for the selected books.">
                <Command label="Search library actions">
                  <CommandInput placeholder="Search actions…" autoFocus />
                  <CommandResults>
                    <CommandEmpty>No matching actions</CommandEmpty>
                    <CommandSection heading="Status">
                      {(Object.entries(statuses) as [Status, string][]).map(([value, label]) => {
                        const Icon = statusIcons[value]
                        return <CommandRow key={value} value={label} keywords={['reading status']}
                          disabled={selectedBooks.every(item => item.status === value)}
                          onSelect={() => { setBulkActionsOpen(false); void changeSelectedStatus(value) }}>
                          <Icon />{label}
                        </CommandRow>
                      })}
                    </CommandSection>
                    <CommandSection heading="Details">
                      {(Object.keys(readingEdits) as ReadingEdit[]).map(field => {
                        const { label, icon: Icon } = readingEdits[field]
                        return <CommandRow key={field} value={label} keywords={['reading details']}
                          disabled={field === 'completion' && !selectedBooks.some(item => item.status === 'finished')}
                          onSelect={() => { setBulkActionsOpen(false); openReadingEdit(field) }}>
                          <Icon />{label}
                        </CommandRow>
                      })}
                    </CommandSection>
                    <CommandSection heading="Library">
                      <CommandRow value="Remove from library" variant="destructive"
                        onSelect={() => { setBulkActionsOpen(false); askDelete(selectedBooks) }}>
                        <Trash2 /> Remove from library
                      </CommandRow>
                    </CommandSection>
                  </CommandResults>
                </Command>
              </CommandPalette>}
              <Button size="icon" variant="ghost" aria-label="Clear selection" title="Clear selection" disabled={busy} onClick={clearSelection}><X size={19} /></Button>
          </div>}
          {!filtered.length ? <BlankState icon={<BookOpen />}
            title={hasFilters ? 'No matching books' : entries.length ? 'No books here yet' : 'Your library is empty'}
            description={hasFilters ? 'Try a different search or clear your filters.' : 'Add a book or bring in your reading list.'}>
            {!hasFilters && <><Button onClick={() => setDialog('add')}><Plus /> Add book</Button>
              <Button variant="outline" onClick={startImport}>Import list</Button></>}
          </BlankState> : visibleGroups.length ? <div className="year-groups">{visibleGroups.map(({ key, label, items }) => (
            <section key={key}><h2>{label} <span className="text-base text-muted-foreground tabular-nums">{items.length}</span></h2>{grid(items)}</section>
          ))}</div> : grid(filtered)}
        </>}
      {/* The import page stays mounted (hidden) while an import is open, so leaving the page doesn't stop it. */}
      {importing && !loading && <div hidden={!isImport} className="contents">
        <ImportBooks entries={entries} add={add} report={setImportStatus}
          close={() => { setImportStatus(null); setImporting(false); window.location.hash = 'all' }}
          done={() => { setImportStatus(null); setImporting(false); window.location.hash = 'all' }} />
      </div>}
    </div>
    {bookSearchOpen && <Suspense fallback={<Modal title="Search library" description="Search book details, notes, and highlights in your library."
      close={() => setBookSearchOpen(false)}>
      <div role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner />Loading book search…</div>
    </Modal>}><BookSearch entries={entries} classifications={classes} store={highlightStore} loading={loading} close={() => setBookSearchOpen(false)} openBook={(id, match) => {
      setNotebookSearch(match ? { entryId: id, match } : undefined)
      setBookSearchOpen(false)
      window.location.hash = 'book/' + id
    }} /></Suspense>}
    <Toaster theme={theme} position="bottom-right" duration={3500}
      mobileOffset={{ bottom: 'calc(4.5rem + env(safe-area-inset-bottom))' }} />
    {dialog === 'annotation' && <EntryEditor entries={entries} chooseBook initialBookId={entry?.id}
      notebook={notebook} close={() => setDialog(null)}
      saved={item => {
        setNotebookRevision(value => value + 1)
        toast.success(item.type === 'note' ? 'Note saved' : 'Highlight saved')
      }} />}
    {dialog === 'add' && <AddBook entries={entries} add={async (book, reading) => { await add(book, reading); toast.success(book.title, { description: 'Added to your library' }) }} close={() => setDialog(null)} />}
    {enriching && <EnrichBooks entries={enriching} account={account} save={saveBookMetadata} onHistoryChange={updateSyncHistory} open={openJob === 'metadata'}
      report={setMetadataStatus} background={() => setOpenJob(null)}
      close={() => { setOpenJob(null); setMetadataStatus(null); setEnriching(null) }} />}
    {finish && <Modal title="Mark as read"
      description={finish.items.length === 1 ? finish.items[0].book.title : 'Set a completion date or year for ' + finish.items.length + ' books.'}
      close={() => { if (!busy) setFinish(null) }}
      footer={<>
        <Button variant="outline" onClick={() => setFinish(null)} disabled={busy}>Cancel</Button>
        <Button type="submit" form={finishFormId} disabled={busy}>{busy ? 'Saving…' : 'Mark as read'}</Button>
      </>}>
      <form id={finishFormId} className="grid gap-4" onSubmit={saveFinish}>
        <Completion reading={finish.reading} change={patch => setFinish({ ...finish, reading: { ...finish.reading, ...patch } })} />
        {modalError && <p role="alert" className="text-destructive">{modalError}</p>}
      </form>
    </Modal>}
    {bulkEdit && <Modal title={readingEdits[bulkEdit.field].label}
      description={'Applies to ' + bulkEdit.items.length + ' selected ' + (bulkEdit.items.length === 1 ? 'book' : 'books') + (bulkEdit.field === 'completion' ? ' marked Read.' : '.')}
      close={() => { if (!busy) setBulkEdit(null) }}
      footer={<>
        <Button variant="outline" disabled={busy} onClick={() => setBulkEdit(null)}>Cancel</Button>
        <Button variant="outline" disabled={busy} onClick={() => void saveReadingEdit(true)}>{bulkEdit.field === 'rating' ? 'Clear rating' : 'Clear date'}</Button>
        <Button type="submit" form={readingEditFormId} disabled={busy || (bulkEdit.field === 'started' ? !bulkEdit.reading.started_at : bulkEdit.field === 'rating' ? !bulkEdit.reading.rating : !bulkEdit.reading.finished_year)}>
          {busy ? 'Saving…' : 'Save'}
        </Button>
      </>}>
      <form id={readingEditFormId} className="grid gap-4" onSubmit={e => { e.preventDefault(); void saveReadingEdit() }}>
        {bulkEdit.field === 'started' && <FormField label="Date started">{id => <Input id={id} type="date" min="0001-01-01" max="9999-12-31" value={bulkEdit.reading.started_at ?? ''} onChange={e => changeReadingEdit({ started_at: e.target.value || null })} />}</FormField>}
        {bulkEdit.field === 'completion' && <Completion reading={bulkEdit.reading} change={changeReadingEdit} />}
        {bulkEdit.field === 'rating' && <FormField label="Rating">{id => <NativeSelect id={id} className="w-full" value={bulkEdit.reading.rating ?? ''} onChange={e => changeReadingEdit({ rating: Number(e.target.value) || null })}>
          <NativeSelectOption value="">Choose a rating</NativeSelectOption>
          {[1, 2, 3, 4, 5].map(rating => <NativeSelectOption key={rating} value={rating}>{rating} {rating === 1 ? 'star' : 'stars'}</NativeSelectOption>)}
        </NativeSelect>}</FormField>}
        {modalError && <p role="alert" className="error">{modalError}</p>}
      </form>
    </Modal>}
    {deleting && <ConfirmDelete
      title={deleting === 'library' ? 'Delete your entire library?' : deleting.length === 1 ? 'Remove from library?' : 'Remove ' + deleting.length + ' books from library?'}
      description={deleting === 'library' ? 'This permanently deletes every book and all reading history, notes, and ratings. This action cannot be undone.' : deleting.length === 1 ? 'Remove ' + deleting[0].book.title + ' and its reading information from your library.' : 'Permanently remove the selected books and their reading information.'}
      action={deleting === 'library' ? 'Delete library' : 'Remove from library'} busyLabel={deleting === 'library' ? 'Deleting…' : 'Removing…'}
      busy={busy} error={modalError} close={() => setDeleting(null)} confirm={() => void remove()}
    />}
    {bulkClassifyOpen && <Modal wide title="Classify books with AI"
      description="Send each batch to your AI provider, then paste the reply to save it and continue." close={() => setBulkClassifyOpen(false)}>
      <BulkClassify entries={entries} profile={profile} apply={classifyEach} />
    </Modal>}
    {copyText && <Modal title="Reading context" description="Select the text below to copy your reading context." close={() => setCopyText('')}><Textarea className="copy-text" aria-label="Reading context" rows={10} readOnly value={copyText} onFocus={e => e.target.select()} /></Modal>}
    <nav className="mobile-bar" aria-label="Mobile navigation">
      <Button variant="ghost" asChild><a href="#home" aria-current={isHome ? 'page' : undefined}><House />Home</a></Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" data-active={isLibrary} className="data-[active=true]:font-semibold data-[active=true]:text-primary"><LibraryBig />Library</Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start">{libraryMenuItems}</DropdownMenuContent>
      </DropdownMenu>
      <Button variant="ghost" asChild><a href="#notebook" aria-current={isNotebook ? 'page' : undefined}><NotebookPen />Notebook</a></Button>
      <Button variant="ghost" asChild><a href="#insights" aria-current={isInsights ? 'page' : undefined}><ChartNoAxesColumn />Insights</a></Button>
      <Button variant="ghost" onClick={() => setDialog('add')}><Plus />Add book</Button>
      <Button variant="ghost" asChild><a href="#settings" aria-current={route === 'settings' ? 'page' : undefined}><Settings />Settings</a></Button>
    </nav>
    </SidebarInset>
  </SidebarProvider></TooltipProvider>
}
