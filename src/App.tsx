import { ArrowDownUp, Palette, Book as BookIcon, BookOpen, ChartNoAxesColumn, Calendar, CalendarCheck, ChevronDown, Gauge, SunMoon, ChevronsUpDown, Command as CommandIcon, Copy, Diameter, Eye, File, ArrowDownToLine, LayoutGrid, MoreHorizontal, Rows3, House, LibraryBig, List, LogOut, Notebook, Pause, Pen, PenLine, Play, Plus, Search, Settings, Settings2, Star, Trash2, X, CircleCheck, ListChecks } from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import { blankReading, changeStatus, defaults, duplicate, emptyFilters, selectLibrary, sorts, statuses, type Entry, type Metadata, type Preferences, type Reading, type Sort, type Status } from './library'
import { exportCsv, exportJson, exportMarkdown } from './markdown'
import { createStore, supabase } from './store'
import { highlightStoreFrom, type NotebookMatch } from './highlights'
import { createNotebook } from './notebook'
import { NotebookView } from './components/notebook'
import { EntryDialog } from './components/capture'
import { AddBook, Completion, errorMessage } from './components/book-forms'
import { statusIcons } from './components/status-icons'
import { Home } from './components/home'
import { BookDetail } from './components/detail'
import { LibraryContext } from './library-context'
import { LibraryFilterMenu, type FilterGroup } from './components/library-filters'
import { AiSpendingSettings } from './components/ai-usage'
import { archetypes, classification, labels, unclassified, type Archetype, type ProfileData } from './insights/classification'
import { createProfileStore } from './insights/store'
import { createImportHistory } from './import-history'
import { createRecentBooks } from './recent-books'
import { datesMatch, defaultFinishedInsightFilters, type DateRange } from './insights/statistics'
import { emptyClassFilters, libraryDrillFilters, matchesClassFilters, type InsightDrill } from './insights/library-drill'
import { ImportBooks } from './components/import'
import { Progress, type JobStatus } from './components/progress'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { Alert, AlertAction, AlertDescription } from '@/components/ui/alert'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Command, CommandInput } from '@/components/ui/command'
import { CommandMessage, CommandPalette, CommandResults, CommandRow, CommandSection } from '@/components/command'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { BlankState, ConfirmDelete, Cover, FormField, Menu, MenuSub, Modal, Page, PageLoader, Popover, SelectionCheckbox, Stars, usePhone, WithTooltip } from './components/common'
import { PhoneSettings } from './components/settings-page'

const BookSearch = lazy(() => import('./components/book-search'))
const Insights = lazy(() => import('./components/insights').then(module => ({ default: module.Insights })))
const StylesPage = lazy(() => import('./components/styles-page').then(module => ({ default: module.StylesPage })))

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
const classFields = { genre: 'genres', subject: 'subjects', archetype: 'archetypes' } as const
const emptyLibraryFilters = { ...emptyFilters, status: [] as Status[], author: [] as string[], year: [] as string[], rating: [] as string[] }
function toggleFilter<T>(values: T[], value: T, checked: boolean) {
  return checked ? values.includes(value) ? values : [...values, value] : values.filter(option => option !== value)
}

// The account's initial in a round avatar: in the sidebar, the phone's bottom bar and on the profile page.
function AccountAvatar({ label, size, className, fallbackClassName }: { label: string; size?: 'sm' | 'default' | 'lg'; className?: string; fallbackClassName?: string }) {
  return <Avatar size={size} aria-hidden="true" className={className}>
    <AvatarFallback className={fallbackClassName}>{Array.from(label)[0]?.toLocaleUpperCase()}</AvatarFallback>
  </Avatar>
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
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#1a1817' : '#f6f5f4')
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

function JobActivity({ status, icon: Icon, open }: {
  status: JobStatus; icon?: typeof ArrowDownToLine; open: () => void
}) {
  const showProgress = status.running || status.total > 0 && status.done < status.total
  const content = <>
    {Icon && <Icon size={16} aria-hidden />}
    <span className="job-activity-text">
      <span className="flex min-w-0 items-baseline justify-between gap-2">
        <strong>{status.label}</strong>
        {showProgress && <small className="shrink-0 whitespace-nowrap tabular-nums">{status.done} of {status.total}</small>}
      </span>
      {showProgress && <Progress label={status.label} value={status.done} max={status.total} />}
      {showProgress && status.currentTitle && <small>{status.currentTitle}</small>}
      {status.message && <small>{status.message}</small>}
    </span>
  </>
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
  const importHistory = useMemo(() => createImportHistory(account), [account])
  const recentBooks = useMemo(() => createRecentBooks(account), [account])
  const [pastImports, setPastImports] = useState(() => importHistory.load())
  const [viewingImports, setViewingImports] = useState(false)
  useEffect(() => setPastImports(importHistory.load()), [importHistory])
  const [classFilters, setClassFilters] = useState(emptyClassFilters)
  const [classSort, setClassSort] = useState<ClassificationSort | Archetype>()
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

  const currentEntries = useRef<Entry[]>([])
  currentEntries.current = entries
  const [prefs, setPrefs] = useState(defaults)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [error, setError] = useState('')
  const [dialog, setDialog] = useState<'add' | 'highlight' | null>(null)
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
  const [importing, setImporting] = useState(false)
  const [importStatus, setImportStatus] = useState<JobStatus | null>(null)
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
  const isProfile = route === 'profile'
  // On phones, Settings is a full-screen page over the profile page, like Add to Notebook. Closing it goes back to
  // where it opened from, or to the profile page when the app opened on Settings.
  const phone = usePhone()
  const phoneSettings = route === 'settings' && phone
  const lastRoute = useRef<string>(undefined)
  const settingsHasBack = useRef(false)
  useEffect(() => {
    if (route === 'settings' && lastRoute.current !== 'settings') settingsHasBack.current = lastRoute.current !== undefined
    lastRoute.current = route
  }, [route])
  const closeSettings = () => { if (settingsHasBack.current) history.back(); else window.location.hash = 'profile' }
  const isLibrary = route !== 'settings' && !isProfile && !isInsights && !isHome && !isNotebook && !isImport && route !== 'styles'
  const view = libraryStatusViews.find(item => item.page === route)
  const previousRoute = useRef(route)
  const entry = route.startsWith('book/') ? entries.find(item => item.id === route.slice(5)) : undefined
  // Opening a book's page makes it the most recent, for Search library.
  useEffect(() => { if (entry) recentBooks.add(entry.id) }, [entry?.id, recentBooks])
  const bookHref = (id: string) => '#book/' + id
  const scope = view?.page ?? ''
  const filtered = selectLibrary(entries.filter(item => {
    if (chartSelection && !chartSelection.ids.has(item.id) || libraryPeriod && !datesMatch(item, libraryPeriod)) return false
    const current = classes.get(item.id)!
    return matchesClassFilters(current, classFilters)
  }), { ...filters, genre: '', status: scope }, prefs.preferred_sort_order)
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
  const hasFilters = Boolean(chartSelection || libraryPeriod) || [filters.author, filters.year, filters.rating, ...Object.values(classFilters)].some(values => values.length > 0)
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
    setLibraryPeriod(undefined)
    setChartSelection(undefined)
  }

  const openInsightBooks: InsightDrill = (label, ids, facets) => {
    const result = libraryDrillFilters(entries, classes, { ...defaultFinishedInsightFilters, status: 'finished' }, label, ids, facets)
    applyingDrill.current = true
    // Status isn't a Library filter: a drill into one status opens that status's view instead.
    const [status, ...others] = result.basic.status
    setFilters({ ...result.basic, status: [] })
    setClassFilters(result.classification)
    setLibraryPeriod(result.period.from || result.period.to ? result.period : undefined)
    setChartSelection(result.selection)
    window.location.hash = status && !others.length ? status : 'all'
  }

  useEffect(() => {
    const prior = previousRoute.current
    previousRoute.current = route
    if (applyingDrill.current && (route === 'all' || libraryStatusViews.some(item => item.page === route))) applyingDrill.current = false
    else if (!(route.startsWith('book/') || prior.startsWith('book/') && route === 'all')) clearLibraryFilters()
    setError('')
    window.scrollTo(0, 0)
  }, [route])
  useEffect(() => { setSelected(new Set()); selectionAnchor.current = null }, [route, filters])
  // On phones, the checkboxes show only while selecting, chosen from the Library's ⋯ menu.
  const [selectMode, setSelectMode] = useState(false)
  useEffect(() => { setSelectMode(false) }, [route])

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

  // Cancelling an import returns to the page it was started from (Settings, or Home when the library is empty).
  const importReturn = useRef('settings')
  function startImport() {
    if (route !== 'import') importReturn.current = route || 'settings'
    setImporting(true)
    window.location.hash = 'import'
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
  async function copyContext() {
    const context = exportMarkdown(entries, true)
    try { await navigator.clipboard.writeText(context); toast.success('Reading context copied.') }
    catch { setCopyText(context) }
  }

  const theme = prefs.theme
  const setTheme = (value: Preferences['theme']) => void setPreferences({ theme: value })
  const years = [...new Set(entries.flatMap(item => item.finished_year == null ? [] : [item.finished_year]))].sort((a, b) => b - a)
  // Archetype isn't offered in the filter menu, but Insights can still open the Library filtered by it, so it still
  // counts in the filter menu's summary, and Clear filters removes it.
  const drillOnlyGroups: FilterGroup[] = [
    { label: classificationSorts.archetype, values: classFilters.archetype,
      options: [...archetypes.map((name): [string, string] => [name, name]), [unclassified, 'Unclassified']],
      change: (value, checked) => setClassFilters(current => ({ ...current, archetype: toggleFilter(current.archetype, value, checked) })) },
  ]
  const filterGroups: FilterGroup[] = [
    { label: 'Author', searchPlaceholder: 'Search authors', values: filters.author, options: [...new Set(entries.flatMap(item => item.book.authors))].sort().map(name => [name, name]),
      change: (value, checked) => setFilters(current => ({ ...current, author: toggleFilter(current.author, value, checked) })) },
    { label: 'Year read', values: filters.year, options: [...years.map(year => [String(year), String(year)] as [string, string]), ['unknown', 'Unknown year']],
      change: (value, checked) => setFilters(current => ({ ...current, year: toggleFilter(current.year, value, checked) })) },
    { label: 'Rating', values: filters.rating, options: [5, 4, 3, 2, 1].map(n => [String(n), n + (n === 1 ? ' star' : ' stars')]),
      change: (value, checked) => setFilters(current => ({ ...current, rating: toggleFilter(current.rating, value, checked) })) },
    ...(['genre', 'subject'] as const).map((key): FilterGroup => ({
      label: classificationSorts[key],
      searchPlaceholder: key === 'genre' ? 'Search genres' : 'Search subjects',
      values: classFilters[key],
      options: labels([...classes.values()].flatMap(value => [...value[classFields[key]]])).sort().map(label => [label, label]),
      change: (value, checked) => setClassFilters(current => ({ ...current, [key]: toggleFilter(current[key], value, checked) })),
    })),
  ]
  const activeFilterGroups: FilterGroup[] = [...drillOnlyGroups, ...filterGroups]
  if (libraryPeriod) {
    const { from, to } = libraryPeriod
    const dateLabel = from && to ? from + ' – ' + to : from ? 'From ' + from : 'Through ' + to
    activeFilterGroups.push({ label: 'Period', values: ['range'], options: [['range', dateLabel]], change: () => setLibraryPeriod(undefined) })
  }
  if (chartSelection) {
    activeFilterGroups.push({ label: 'Matching books', values: ['selection'], options: [['selection', chartSelection.label]],
      change: () => setChartSelection(undefined) })
  }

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
  const grid = (items: Entry[]) => <div className={cn('books', prefs.preferred_library_view, selectMode && 'selecting')}>{items.map(item => {
    const href = bookHref(item.id)
    // While selecting on a phone, tapping a book selects it rather than opening it.
    const open = selectMode ? (event: React.MouseEvent) => { event.preventDefault(); selectBook(item.id, false) } : undefined
    const StatusIcon = statusIcons[item.status]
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
          <a href={href} onClick={open} className="grid justify-items-center gap-[clamp(0.75rem,9cqw,1.75rem)] after:absolute after:inset-0 after:rounded-xl focus-visible:outline-hidden focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring">
            <div className="w-[min(40cqw,9rem,calc(100cqw-4.5rem))]">{cover}</div>
            <div className="min-w-0">
              <CardTitle className="book-title">{item.book.title}</CardTitle>
              {authors && <div className="mt-2 text-[0.81rem] break-words text-muted-foreground">{authors}</div>}
            </div>
          </a>
        </CardContent>
        {item.rating != null && <CardContent className="mt-auto">{rating}</CardContent>}
      </Card> : <>
        <a className="book-cover-link" href={href} onClick={open} aria-label={'Open ' + item.book.title}>{cover}</a>
        <div className="book-text"><a className="book-title" href={href} onClick={open}>{item.book.title}</a>{authors && <div className="book-author">{authors}</div>}</div>
        <div className="book-rating">{rating}</div>
        <span className="book-status text-muted-foreground/50" title={statuses[item.status]}>
          <StatusIcon className="size-4" aria-hidden="true" /><span className="sr-only">{statuses[item.status]}</span>
        </span>
      </>}
    </article>
  })}</div>

  function setSidebarOpen(open: boolean) {
    localStorage.setItem('folio-sidebar', open ? 'expanded' : 'collapsed')
    setCollapsed(!open)
  }

  const accountLabel = session ? accountName(session.user) ?? session.user.email ?? 'Account' : 'Demo account'
  // Settings' sections, shared by the Settings page and, on phones, the settings drawer.
  const appearanceSettings = <section>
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
  const dataSettings = <>
    <section>
      <h2>Import & Export</h2>
      <div className="settings-data-rows">
        <div className="settings-data-row">
          <div><h3>Import</h3><p>Bring books and reading history in from a Markdown list.</p></div>
          <Button variant="outline" onClick={startImport}><ArrowDownToLine size={16} /> Import</Button>
        </div>
        {pastImports.length > 0 && <div className="settings-data-row">
          <div><h3>Previous imports</h3><p>{pastImports.length === 1 ? '1 import' : pastImports.length + ' imports'}</p></div>
          <Button variant="outline" onClick={() => setViewingImports(true)}>View imports</Button>
        </div>}
        <div className="settings-data-row">
          <div><h3>Export</h3><p>Save your books and reading history. Markdown and JSON also include your reading profile.</p></div>
          <Menu trigger={<><File size={15} /> Export <ChevronDown size={14} /></>} label="Export library" textTrigger>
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
    {viewingImports && <Modal title="Previous imports" close={() => setViewingImports(false)}>
      <Table>
        <TableHeader><TableRow><TableHead>Date</TableHead><TableHead className="text-right">Imported</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
        <TableBody>
          {pastImports.map(record => <TableRow key={record.at}>
            <TableCell>{new Date(record.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}</TableCell>
            <TableCell className="text-right tabular-nums">{record.imported}</TableCell>
            <TableCell>{record.failed ? record.failed + ' failed' : 'Complete'}</TableCell>
          </TableRow>)}
        </TableBody>
      </Table>
    </Modal>}
  </>
  const activitySettings = importStatus && <section><h2>Activity</h2><JobActivity status={importStatus} icon={ArrowDownToLine} open={() => { window.location.hash = 'import' }} /></section>
  const deleteSettings = <section>
    <div className="settings-data-row settings-standalone-row">
      <div><h2>Delete library</h2><p>Permanently remove all books, highlights, ratings, and reading history. Your account and preferences stay intact.</p></div>
      <Button variant="destructive" disabled={!entries.length} onClick={() => { setModalError(''); setDeleting('library') }}><Trash2 size={16} /> Delete library</Button>
    </div>
  </section>
  const themeLabel = { system: 'System', light: 'Light', dark: 'Dark' }[theme]
  // The library's display choices, shared by the display popover and the phone's menu.
  const gridView = prefs.preferred_library_view !== 'list'
  const sortValue = classSort ?? prefs.preferred_sort_order
  function changeSort(value: string) {
    if (value in classificationSorts || value in weightSorts) setClassSort(value as ClassificationSort | Archetype)
    else { setClassSort(undefined); void setPreferences({ preferred_sort_order: value as Sort }) }
  }
  function changeGrouping(value: string) {
    localStorage.setItem('folio-library-group', value); setGrouping(value as LibraryGrouping)
  }
  const accountEmail = session?.user.email !== accountLabel ? session?.user.email : undefined

  // The Add menu in the sidebar and on the Library page: a note for any book, or a new book.
  const addMenuItems = <>
    <DropdownMenuItem disabled={!entries.length} onSelect={() => setDialog('highlight')}><PenLine /> Note</DropdownMenuItem>
    <DropdownMenuItem onSelect={() => setDialog('add')}><BookIcon /> Book</DropdownMenuItem>
  </>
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
  return <LibraryContext.Provider value={entries}><TooltipProvider><SidebarProvider className="workspace" open={!collapsed} onOpenChange={setSidebarOpen}>
    <Theme value={theme} />
    <Sidebar collapsible="icon">
      <SidebarHeader className="flex-row items-center justify-between gap-2 pt-5 group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:pt-3">
        <Brand />
        <div className="flex items-center gap-y-1 gap-x-[2px] group-data-[collapsible=icon]:flex-col">
          <Button variant="ghost" size="icon" aria-label="Search library" title="Search library"
            className="hover:bg-sidebar-accent hover:text-sidebar-accent-foreground dark:hover:bg-sidebar-accent"
            onClick={() => setBookSearchOpen(true)}><Search /></Button>
          <Menu label="Add" tooltip="Add" trigger={<Plus />} align="start"
            triggerClassName="hover:bg-sidebar-accent hover:text-sidebar-accent-foreground dark:hover:bg-sidebar-accent">{addMenuItems}</Menu>
        </div>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup><SidebarGroupContent>
          <nav aria-label="Primary navigation" className="flex flex-col gap-4"><SidebarMenu className="gap-px">
            <SidebarMenuItem><SidebarMenuButton asChild tooltip="Home" isActive={isHome}>
              <a href="#home" aria-current={isHome ? 'page' : undefined}><House /><span>Home</span></a>
            </SidebarMenuButton></SidebarMenuItem>
            <SidebarMenuItem><SidebarMenuButton asChild tooltip="Notebook" isActive={isNotebook}>
              <a href="#notebook" aria-current={isNotebook ? 'page' : undefined}><Notebook /><span>Notebook</span></a>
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
          </SidebarMenu><SidebarMenu className="gap-px">
            <SidebarMenuItem><SidebarMenuButton asChild tooltip="Styles" isActive={route === 'styles'}>
              <a href="#styles" aria-current={route === 'styles' ? 'page' : undefined}><Palette /><span>Styles</span></a>
            </SidebarMenuButton></SidebarMenuItem>
          </SidebarMenu></nav>
        </SidebarGroupContent></SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu><SidebarMenuItem>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <SidebarMenuButton size="lg" tooltip={accountLabel} aria-label={accountLabel + ' menu'}
                className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground">
                <AccountAvatar label={accountLabel} size="sm" className="group-data-[collapsible=icon]:size-4!"
                  fallbackClassName="bg-sidebar-accent text-sidebar-accent-foreground group-data-[collapsible=icon]:text-[0.625rem]" />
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
    <div className="main-content">
      {/* On phones, the Add to notebook form opens here as a page, in place of the current page. */}
      <div id="entry-page-root" />
      {error && <Alert variant="destructive" className="mb-4"><AlertDescription>{error}</AlertDescription>
        <AlertAction><Button variant="ghost" size="sm" onClick={() => setError('')}>Dismiss</Button></AlertAction></Alert>}
      {loading ? <PageLoader label="Loading library…" /> : loadError ? <BlankState role="alert" title="Couldn't load your library" description={loadError}>
          <Button variant="outline" onClick={() => void initialize()}>Retry</Button>
        </BlankState> :
        isImport ? null :
        isHome ? <Home entries={entries} addBook={() => setDialog('add')} importLibrary={startImport} /> :
        // A column, so the Notebook's loading and empty states centre in the space below the header.
        isNotebook ? <Page title="Notebook" width="narrow" className="flex flex-1 flex-col" actions={
          // As in the Library, Add is just its icon on phones.
          <Button className="max-md:w-8 max-md:px-0" aria-label="Add" disabled={!entries.length} onClick={() => setDialog('highlight')}>
            <Plus /><span className="max-md:hidden">Add</span>
          </Button>}>
          <NotebookView revision={notebookRevision} library={entries} notebook={notebook} />
        </Page> :
        isInsights ? <Page title="Insights">
          <Suspense fallback={<PageLoader label="Loading insights…" />}><Insights entries={entries} profile={profile} drill={openInsightBooks} /></Suspense>
        </Page> :
        isProfile || phoneSettings ? <Page title={accountLabel} description={accountEmail} size="sm"
          media={<AccountAvatar label={accountLabel} size="lg" fallbackClassName="text-base" />}
          actions={<Button variant="ghost" size="icon" asChild>
            <a href="#settings" aria-label="Settings" title="Settings"><Settings className="size-5" /></a>
          </Button>}>
          <Suspense fallback={<PageLoader label="Loading insights…" />}>
            <Insights entries={entries} profile={profile} drill={openInsightBooks} />
          </Suspense>
        </Page> :
        route === 'styles' ? <Suspense fallback={<PageLoader label="Loading styles…" />}><StylesPage book={entries.find(item => item.book.cover_url)?.book} /></Suspense> :
        route === 'settings' ? <Page title="Settings" description="Manage your account, appearance, and reading data." width="narrow" className="settings-page">
          {session && <AccountSettings user={session.user} />}
          {appearanceSettings}
          <AiSpendingSettings />
          {dataSettings}
          {activitySettings}
          {deleteSettings}
        </Page> : entry ? <BookDetail key={entry.id} entry={entry} notebook={notebook} notebookRevision={notebookRevision}
          notebookMatch={notebookSearch?.entryId === entry.id ? notebookSearch.match : undefined}
          back={() => { window.location.hash = 'all' }} classifiedMetadata={classes.get(entry.id)}
          remove={() => askDelete([entry])} updateReading={reading => updateReading(entry, reading)} /> :
        route.startsWith('book/') ? <BlankState icon={<BookOpen />} title="Book not found">
          <Button variant="outline" asChild><a href="#all">Back to library</a></Button>
        </BlankState> :
        // The header, toolbar, filters and group headings line up with the list rows' covers and status icons.
        // With no books to show, the page becomes a column so the empty state centres in the space below the toolbar.
        <Page title={view?.label ?? 'Library'} className={cn('library-page', !filtered.length && 'flex flex-1 flex-col')} actions={<>
              {/* On phones, Add is just its icon, with a menu beside it for sorting, grouping and selecting. While selecting,
                  Done takes Add's place. */}
              {selectMode
                ? <Button onClick={() => { setSelectMode(false); clearSelection() }}>Done</Button>
                : <Menu label="Add" primary triggerClassName="max-md:w-8 max-md:px-0" trigger={<><Plus /><span className="max-md:hidden">Add</span></>}>{addMenuItems}</Menu>}
              <Menu label="More library actions" trigger={<MoreHorizontal />} triggerClassName="md:hidden">
                {!selectMode && <DropdownMenuItem disabled={!filtered.length} onSelect={() => setSelectMode(true)}><CircleCheck /> Select</DropdownMenuItem>}
                {/* Selects every book the current view and filters show, and starts selecting if it hadn't. */}
                <DropdownMenuItem disabled={!filtered.length || filtered.every(item => selected.has(item.id))}
                  onSelect={() => { setSelectMode(true); setSelected(new Set(filtered.map(item => item.id))) }}>
                  <ListChecks /> Select all
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <MenuSub label="Sort by" icon={<ArrowDownUp />}>
                  <DropdownMenuRadioGroup value={sortValue} onValueChange={changeSort}>
                    {Object.entries({ ...sorts, ...classificationSorts, ...weightSorts }).map(([value, title]) =>
                      <DropdownMenuRadioItem key={value} value={value}>{title}</DropdownMenuRadioItem>)}
                  </DropdownMenuRadioGroup>
                </MenuSub>
                <MenuSub label="Group by" icon={<Rows3 />}>
                  <DropdownMenuRadioGroup value={grouping} onValueChange={changeGrouping}>
                    {Object.entries(libraryGroupings).map(([value, title]) => <DropdownMenuRadioItem key={value} value={value}>{title}</DropdownMenuRadioItem>)}
                  </DropdownMenuRadioGroup>
                </MenuSub>
              </Menu>
          </>}>
          <div className="library-toolbar">
            {/* The count, on larger screens. On phones it is announced as it changes but not shown. */}
            <span aria-live="polite" className="text-sm text-muted-foreground max-md:sr-only">{filtered.length} {filtered.length === 1 ? 'book' : 'books'}</span>
            {/* Phones have no sidebar, so the reading statuses are buttons here, on the same line as filter and display. */}
            {/* On the narrowest phones they scroll sideways rather than run into the buttons on the right. */}
            <nav aria-label="Library views" className="flex min-w-0 gap-1 overflow-x-auto [scrollbar-width:none] md:hidden">
              {[{ page: 'all', label: 'All' }, ...libraryStatusViews].map(({ page, label }) => {
                const current = (view?.page ?? 'all') === page
                return <Button key={page} variant={current ? 'secondary' : 'ghost'} asChild
                  className={cn('shrink-0 max-[359px]:px-1.5', !current && 'text-muted-foreground')}>
                  <a href={'#' + page} aria-current={current ? 'page' : undefined}>{label}</a>
                </Button>
              })}
            </nav>
            <div className="library-toolbar-actions ml-auto">
              <LibraryFilterMenu groups={filterGroups} active={activeFilterGroups} clear={clearLibraryFilters} />
              {/* Shows the current view; pressing it switches to the other. */}
              <WithTooltip text={gridView ? 'Grid view' : 'List view'}>
                <Button variant="ghost" size="icon" aria-label={gridView ? 'Grid view. Switch to list view' : 'List view. Switch to grid view'}
                  onClick={() => void setPreferences({ preferred_library_view: gridView ? 'list' : 'grid' })}>
                  {gridView ? <LayoutGrid /> : <List />}
                </Button>
              </WithTooltip>
              {/* On phones, sorting and grouping are in the menu beside Add. */}
              <Popover label="Library display settings" tooltip="Display options" triggerClassName="max-md:hidden" trigger={<Settings2 size={19} aria-hidden="true" />}>
                <div className="library-display-row"><Label htmlFor="library-sort">Sort by</Label>
                  <NativeSelect id="library-sort" size="sm" className="w-40 justify-self-end" value={sortValue} onChange={event => changeSort(event.target.value)}>
                    {Object.entries({ ...sorts, ...classificationSorts, ...weightSorts }).map(([value, title]) =>
                      <NativeSelectOption key={value} value={value}>{title}</NativeSelectOption>)}
                  </NativeSelect>
                </div>
                <div className="library-display-row"><Label htmlFor="library-group">Group by</Label>
                  <NativeSelect id="library-group" size="sm" className="w-40 justify-self-end" value={grouping} onChange={event => changeGrouping(event.target.value)}>
                    {Object.entries(libraryGroupings).map(([value, title]) => <NativeSelectOption key={value} value={value}>{title}</NativeSelectOption>)}
                  </NativeSelect>
                </div>
              </Popover>
            </div>
          </div>
          {selectedBooks.length > 0 && <div className="library-selection" role="group" aria-label="Bulk actions for selected books">
              <span role="status" className="muted mr-2">{selectedBooks.length} selected</span>
              <Button variant="outline" disabled={busy} aria-haspopup="dialog" onClick={() => setBulkActionsOpen(true)}>
                <CommandIcon /> Actions
              </Button>
              {bulkActionsOpen && <CommandPalette open onOpenChange={open => { if (!open) setBulkActionsOpen(false) }}
                title="Library actions" description="Choose an action for the selected books.">
                {/* No search field: the root takes focus, so the arrow keys still move through the actions. */}
                <Command label="Library actions" tabIndex={0} className="outline-none">
                  <CommandResults className="pt-1">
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
            {hasFilters && <Button variant="outline" onClick={clearLibraryFilters}>Clear filters</Button>}
            {!hasFilters && <><Button onClick={() => setDialog('add')}><Plus /> Add book</Button>
              <Button variant="outline" onClick={startImport}>Import list</Button></>}
          </BlankState> : visibleGroups.length ? <div className="year-groups">{visibleGroups.map(({ key, label, items }) => (
            <section key={key}><h2>{label} <span className="text-base text-muted-foreground tabular-nums">{items.length}</span></h2>{grid(items)}</section>
          ))}</div> : grid(filtered)}
        </Page>}
      {/* The import page stays mounted (hidden) while an import is open, so leaving the page doesn't stop it. */}
      {importing && !loading && <div hidden={!isImport} className="contents">
        <ImportBooks entries={entries} add={add} report={setImportStatus}
          finished={(imported, failed) => setPastImports(importHistory.add({ at: new Date().toISOString(), imported, failed }))}
          close={() => { setImportStatus(null); setImporting(false); window.location.hash = importReturn.current }}
          done={() => { setImportStatus(null); setImporting(false); window.location.hash = 'all' }} />
      </div>}
    </div>
    {/* While search loads, the same palette at its full height, so it doesn't change size when search is ready. */}
    {bookSearchOpen && <Suspense fallback={<CommandPalette open onOpenChange={open => { if (!open) setBookSearchOpen(false) }} title="Search library"
      description="Search book details and highlights in your library.">
      <Command label="Search library">
        <CommandInput placeholder="Search books and notes…" disabled />
        <CommandResults fixed><CommandMessage role="status"><Spinner />Loading search…</CommandMessage></CommandResults>
      </Command>
    </CommandPalette>}><BookSearch entries={entries} recent={recentBooks.load()} classifications={classes} store={highlightStore} loading={loading} close={() => setBookSearchOpen(false)} openBook={(id, match) => {
      setNotebookSearch(match ? { entryId: id, match } : undefined)
      setBookSearchOpen(false)
      window.location.hash = 'book/' + id
    }} /></Suspense>}
    <Toaster theme={theme} position="bottom-right" duration={3500}
      mobileOffset={{ bottom: 'calc(4.5rem + env(safe-area-inset-bottom))' }} />
    {dialog === 'highlight' && <EntryDialog entries={entries} chooseBook initialBookId={entry?.id}
      notebook={notebook} close={() => setDialog(null)}
      saved={item => {
        setNotebookRevision(value => value + 1)
        toast.success('Note saved')
      }} />}
    {dialog === 'add' && <AddBook entries={entries} status={view?.page} add={async (book, reading) => { await add(book, reading); toast.success(book.title, { description: 'Added to your library' }) }} close={() => setDialog(null)} />}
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
      description={deleting === 'library' ? 'This permanently deletes every book and all reading history, highlights, and ratings. This action cannot be undone.' : deleting.length === 1 ? 'Remove ' + deleting[0].book.title + ' and its reading information from your library.' : 'Permanently remove the selected books and their reading information.'}
      action={deleting === 'library' ? 'Delete library' : 'Remove from library'} busyLabel={deleting === 'library' ? 'Deleting…' : 'Removing…'}
      busy={busy} error={modalError} close={() => setDeleting(null)} confirm={() => void remove()}
    />}
    {copyText && <Modal title="Reading context" description="Select the text below to copy your reading context." close={() => setCopyText('')}><Textarea className="copy-text" aria-label="Reading context" rows={10} readOnly value={copyText} onFocus={e => e.target.select()} /></Modal>}
    {/* Icons only; each keeps its name for screen readers and as a tooltip. The current page's is dark, the rest muted. */}
    {/* Hidden during import, which has its own bar of buttons at the top. */}
    {phoneSettings && <PhoneSettings name={accountLabel} email={accountEmail} close={closeSettings}
      avatar={<AccountAvatar label={accountLabel} size="lg" fallbackClassName="text-base" />}
      account={session && <AccountSettings user={session.user} />}
      groups={[
        [{ id: 'appearance', label: 'Appearance', icon: SunMoon, value: themeLabel, content: appearanceSettings },
          { id: 'usage', label: 'Usage', icon: Gauge, content: <AiSpendingSettings /> },
          { id: 'data', label: 'Import & export', icon: ArrowDownUp, content: dataSettings },
          ...activitySettings ? [{ id: 'activity', label: 'Activity', icon: ArrowDownToLine, content: activitySettings }] : []],
        [{ id: 'delete', label: 'Delete library', icon: Trash2, destructive: true, content: deleteSettings }],
      ]} />}
    {!isImport && <nav className="mobile-bar" aria-label="Mobile navigation">
      <Button variant="ghost" className="text-muted-foreground" asChild><a href="#home" aria-label="Home" title="Home" aria-current={isHome ? 'page' : undefined}><House className="size-5" /></a></Button>
      <Button variant="ghost" className="text-muted-foreground" asChild><a href="#all" aria-label="Library" title="Library" aria-current={isLibrary ? 'page' : undefined}><LibraryBig className="size-5" /></a></Button>
      <Button variant="ghost" className="text-muted-foreground" asChild><a href="#notebook" aria-label="Notebook" title="Notebook" aria-current={isNotebook ? 'page' : undefined}><Notebook className="size-5" /></a></Button>
      <Button variant="ghost" className="text-muted-foreground" aria-label="Search" title="Search" onClick={() => setBookSearchOpen(true)}><Search className="size-5" /></Button>
      {/* Profile, with Insights and the way to Settings. Its avatar is filled dark on those pages, muted elsewhere. */}
      <Button variant="ghost" asChild><a href="#profile" aria-label="Profile" title="Profile" aria-current={isProfile || route === 'settings' ? 'page' : undefined}>
        <AccountAvatar label={accountLabel} size="sm" className="after:border-0"
          fallbackClassName={isProfile || route === 'settings' ? 'bg-primary text-primary-foreground' : 'bg-muted-foreground/15 text-muted-foreground'} /></a></Button>
    </nav>}
    </SidebarInset>
  </SidebarProvider></TooltipProvider></LibraryContext.Provider>
}
