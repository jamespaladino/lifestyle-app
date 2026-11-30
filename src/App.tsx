import { BookOpen, ChartNoAxesColumn, Calendar, CalendarCheck, Check, ChevronDown, Copy, Download, Eye, FileUp, Grid2X2, LibraryBig, List, LogOut, MoreHorizontal, PanelLeftClose, PanelLeftOpen, Pause, Play, Plus, RefreshCw, Search, Settings, Settings2, Star, Trash2, UserRound, X } from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import { blankReading, changeStatus, defaults, duplicate, emptyFilters, selectLibrary, sorts, statuses, type Entry, type Metadata, type Preferences, type Reading, type Sort, type Status } from './library'
import { createSyncHistory, needsSyncReview } from './book-sync-history'
import { exportCsv, exportJson, exportMarkdown } from './markdown'
import { createStore, supabase } from './store'
import { AddBook, Completion, errorMessage, StatusSelect } from './components/book-forms'
import { BookDetail } from './components/detail'
import { ActiveLibraryFilters, LibraryFilterMenu, type FilterGroup } from './components/library-filters'
import { ExternalClassificationSettings } from './components/external-classification'
import { RulesEditor } from './components/classification-rules'
import { ClassificationEditor, ClassificationForm } from './components/classification'
import { ClassificationSelection } from './components/classification-selection'
import { archetypes, classification, classificationRevision, defaultRules, labels, matchesWeightBand, unclassified, weightBands, type Archetype, type Assessment, type ProfileData } from './insights/classification'
import { createProfileStore } from './insights/store'
import { datesMatch, defaultFinishedInsightFilters, type DateRange } from './insights/statistics'
import { emptyClassFilters, libraryDrillFilters, matchesClassFilters, type InsightDrill } from './insights/library-drill'
import { EnrichBooks } from './components/enrich'
import { fillBookMetadata, needsBookMetadata } from './open-library'
import { ImportBooks } from './components/import'
import { Progress, type JobStatus } from './components/progress'
import { Button, ConfirmDelete, Cover, Menu, MenuItem, MenuSeparator, MenuSub, Modal, Popover, Select, SelectionCheckbox, Spinner, Stars } from './components/ui'

const BookSearch = lazy(() => import('./components/book-search'))
const Insights = lazy(() => import('./components/insights').then(module => ({ default: module.Insights })))

const libraryViews = [
  { page: 'all', label: 'All' },
  { page: 'finished', label: statuses.finished },
  { page: 'reading', label: statuses.reading },
  { page: 'want', label: statuses.want },
] as const

const readingEdits = {
  started: { label: 'Date started', icon: Calendar },
  completion: { label: 'Completion date or year', icon: CalendarCheck },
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
  const get = () => window.location.hash.slice(1) || 'all'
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
  return <div className="auth"><Theme value="system" /><div className="auth-inner">
    <Brand /><h1>{create ? 'Create your library' : 'Sign in to your library'}</h1>
    <form className="form-fields" onSubmit={submit}>
      <label>Email<input type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} /></label>
      <label>Password<input type="password" minLength={create ? 6 : undefined} autoComplete={create ? 'new-password' : 'current-password'} required value={password} onChange={e => setPassword(e.target.value)} /></label>
      {error && <p className="error" role="alert">{error}</p>}{message && <p role="status">{message}</p>}
      <Button variant="primary" type="submit" disabled={busy}>{busy ? 'Working…' : create ? 'Create account' : 'Sign in'}</Button>
    </form>
    <Button variant="ghost" onClick={() => { setCreate(!create); setError(''); setMessage('') }}>{create ? 'Already have an account? Sign in' : 'Create an account'}</Button>
  </div></div>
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
  if (supabase && !session) return <>{authError && <p className="auth-error error" role="alert">{authError}</p>}<Auth /></>
  return <Workspace key={session?.user.id ?? 'demo'} session={session} />
}

function Brand() {
  return <a className="brand" href="#all" aria-label="Folio library"><span className="brand-icon"><BookOpen size={20} strokeWidth={1.7} /></span><span>Folio</span></a>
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
  if (compact) return <button className="job-activity compact" type="button" onClick={open}
    aria-label={status.label + ' · View details'} title={status.label}>{content}</button>
  return <div className="job-activity">
    {content}
    {status.togglePause && <Button size="icon" variant="ghost" onClick={status.togglePause}
      aria-label={status.paused ? 'Resume job' : 'Pause job'} title={status.paused ? 'Resume' : 'Pause'}>
      {status.paused ? <Play size={17} /> : <Pause size={17} />}
    </Button>}
    <Button onClick={open} aria-label={'View details for ' + status.label}><Eye size={16} /> View details</Button>
  </div>
}

function Workspace({ session }: { session: Session | null }) {
  const store = useMemo(() => createStore(session?.user.id), [session?.user.id])
  const account = session?.user.id ?? 'demo'
  const [entries, setEntries] = useState<Entry[]>([])
  const profileStore = useMemo(() => createProfileStore(account), [account])
  const [profile, setProfile] = useState(() => profileStore.load())
  const [insightFilters, setInsightFilters] = useState(defaultFinishedInsightFilters)
  const [classFilters, setClassFilters] = useState(emptyClassFilters)
  const [classSort, setClassSort] = useState<ClassificationSort | Archetype>()
  const [weightFilters, setWeightFilters] = useState(emptyWeightFilters)
  const [bulkClass, setBulkClass] = useState<Entry[]>()
  const [selectClassification, setSelectClassification] = useState(false)
  const [rulesOpen, setRulesOpen] = useState(false)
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
  function classifyBooks(items: Entry[], assessment: Assessment | undefined) {
    updateProfile(latest => {
      const books = { ...latest.books }
      const selectedIds = new Set(items.map(item => item.id))
      const classificationUpdatedAt = new Date().toISOString()
      for (const item of currentEntries.current) {
        if (selectedIds.has(item.id)) books[item.id] = { ...books[item.id], assessment, classificationUpdatedAt }
      }
      return { ...latest, books }
    })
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
  const [notice, setNotice] = useState('')
  const [dialog, setDialog] = useState<'add' | null>(null)
  const [bookSearchOpen, setBookSearchOpen] = useState(false)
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
  const [reviewingBook, setReviewingBook] = useState<Entry | null>(null)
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
  const [filters, setFilters] = useState(emptyLibraryFilters)
  const [selected, setSelected] = useState(() => new Set<string>())
  const selectionAnchor = useRef<string | null>(null)
  const route = useRoute()
  const isInsights = route === 'insights'
  const isLibrary = route !== 'settings' && !isInsights
  const view = libraryViews.find(item => item.page === route) ?? libraryViews[0]
  const previousRoute = useRef(route)
  const entry = route.startsWith('book/') ? entries.find(item => item.id === route.slice(5)) : undefined
  const bookHref = (id: string) => '#book/' + id
  const scope = view.page === 'all' ? '' : view.page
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
  useEffect(() => {
    if (!notice) return
    const timeout = setTimeout(() => setNotice(''), 3500)
    return () => clearTimeout(timeout)
  }, [notice])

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

  function startImport() {
    setImporting(true)
    setOpenJob('import')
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

  function statusChange(item: Entry, status: Status) {
    if (item.status === status) return
    const { finished_at, finished_year } = changeStatus(item, status)
    if (status === 'finished') {
      setModalError('')
      setFinish({ items: [item], reading: { ...item, status, finished_at, finished_year } })
    } else {
      void updateReading(item, { status, finished_at, finished_year }).catch(cause => setError(errorMessage(cause)))
    }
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
      setNotice(items.length + (items.length === 1 ? ' book updated.' : ' books updated.'))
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
        setNotice(finish.items.length + (finish.items.length === 1 ? ' book updated.' : ' books updated.'))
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
      setNotice(items.length + (items.length === 1 ? ' book updated.' : ' books updated.'))
    } catch (cause) { setModalError(errorMessage(cause)) }
    finally { setBusy(false) }
  }

  function askDelete(items: Entry[]) { setModalError(''); setDeleting(items) }
  async function remove() {
    if (!deleting) return
    setBusy(true)
    setModalError('')
    try {
      if (deleting === 'library') await store.clear()
      else if (deleting.length === 1) await store.remove(deleting[0])
      else await store.removeMany(deleting)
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
      setNotice(deleting === 'library' ? 'Library deleted.' : deleting.length === 1 ? 'Book deleted.' : deleting.length + ' books deleted.')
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
    try { await navigator.clipboard.writeText(context); setNotice('Reading context copied.') }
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

  const groupedByYear = scope === 'finished' && filters.year.length !== 1 && !classSort &&
    (prefs.preferred_sort_order === 'added' || prefs.preferred_sort_order === 'finished')
  const yearGroups = groupedByYear ? [...years, null].map(year => ({
    year, items: filtered.filter(item => item.finished_year === year),
  })).filter(group => group.items.length > 0) : []
  const displayOrder = groupedByYear ? yearGroups.flatMap(group => group.items) : filtered

  const grid = (items: Entry[]) => <div className={'books ' + prefs.preferred_library_view}>{items.map((item) => <article key={item.id} className="book-item">
    <div className="book-selection" data-selected={selected.has(item.id)}>
      <SelectionCheckbox label={'Select ' + item.book.title} ids={[item.id]} selected={selected} disabled={busy} toggle={([id], extend) => selectBook(id, extend)} />
    </div>
    <a className="book-cover-link" href={bookHref(item.id)} aria-label={'Open ' + item.book.title}><Cover book={item.book} index={entries.indexOf(item)} /></a>
    <div className="book-text"><a className="book-title" href={bookHref(item.id)}>{item.book.title}</a>{item.book.authors.length > 0 && <div className="book-author">{item.book.authors.join(', ')}</div>}</div>
    <div className="book-status"><StatusSelect value={item.status} onChange={status => statusChange(item, status)} /></div>
    {prefs.preferred_library_view === 'list' && <span className="book-year">{item.finished_year ?? '—'}</span>}
    <div className="book-rating"><Stars rating={item.rating} /></div>
    <div className="book-menu"><Menu trigger={<MoreHorizontal size={19} />} label={'Actions for ' + item.book.title}>
      <MenuItem className="menu-item" onSelect={() => { window.location.hash = bookHref(item.id) }}>Open details</MenuItem>
      <MenuItem className="menu-item" onSelect={() => setReviewingBook(item)}>Sync book details</MenuItem>
      <MenuSeparator className="menu-separator" />
      <MenuItem className="menu-item danger-text" onSelect={() => askDelete([item])}>Delete book</MenuItem>
    </Menu></div>
  </article>)}</div>

  const compactJobActivity = <>
    {importStatus && <JobActivity status={importStatus} icon={FileUp} compact open={() => setOpenJob('import')} />}
    {metadataStatus && <JobActivity status={metadataStatus} collapsedLabel="Sync" compact open={() => setOpenJob('metadata')} />}
  </>

  return <div className={'workspace ' + (collapsed ? 'collapsed' : '')}>
    <Theme value={theme} />
    <aside className="sidebar">
      <div className="sidebar-top"><Brand /><Button size="icon" variant="ghost" className="collapse-button" aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'} onClick={() => {
        localStorage.setItem('folio-sidebar', collapsed ? 'expanded' : 'collapsed'); setCollapsed(!collapsed)
      }}>{collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}</Button></div>
      <nav aria-label="Primary navigation">
        <Button variant="ghost" className="nav-item sidebar-search" title="Search books" aria-label="Search books"
          onClick={() => setBookSearchOpen(true)}><Search size={18} strokeWidth={1.7} /><span>Search</span></Button>
        <a className={'nav-item ' + (isLibrary ? 'active' : '')} href="#all" title="Library" aria-label="Library" aria-current={isLibrary ? 'page' : undefined}><LibraryBig size={18} strokeWidth={1.7} /><span>Library</span></a>
        <a className={'nav-item ' + (isInsights ? 'active' : '')} href="#insights" title="Insights" aria-label="Insights" aria-current={isInsights ? 'page' : undefined}><ChartNoAxesColumn size={18} strokeWidth={1.7} /><span>Insights</span></a>
      </nav>
      <div className="sidebar-bottom">
        {(importStatus || metadataStatus) && <div className="sidebar-jobs">{compactJobActivity}</div>}
        <div className="account-row"><a className="account" href="#settings" title={session?.user.email ?? 'Demo account'}><span className="avatar"><UserRound size={16} /></span><span>{session?.user.email ?? 'Demo account'}</span></a>
        </div>
      </div>
    </aside>
    <header className="mobile-header"><Brand />
      <div className="mobile-header-actions">
        {(importStatus || metadataStatus) && <div className="mobile-jobs">{compactJobActivity}</div>}
        <Button variant="ghost" size="icon" aria-label="Search books" onClick={() => setBookSearchOpen(true)}><Search size={19} /></Button>
      </div>
    </header>
    <main className="main-content">
      {error && <p role="alert" className="error banner">{error} <Button variant="ghost" onClick={() => setError('')}>Dismiss</Button></p>}
      {loading ? <p role="status" className="muted">Loading library…</p> : loadError ? <div role="alert" className="empty"><p>{loadError}</p><Button onClick={() => void initialize()}>Retry</Button></div> :
        isInsights ? <Suspense fallback={<p role="status" className="muted">Loading insights…</p>}><Insights entries={entries} profile={profile} filters={insightFilters} setFilters={setInsightFilters}
          drill={openInsightBooks} /></Suspense> :
        route === 'settings' ? <div className="settings-page">
          <header className="page-heading"><div><h1>Settings</h1><p>Manage your account, appearance, and reading data.</p></div></header>
          <section>
            <div className="settings-data-row settings-standalone-row">
              <div><h2>Appearance</h2><p>Choose a light or dark theme, or follow your system setting.</p></div>
              <Select aria-label="Theme" value={theme} onChange={e => setTheme(e.target.value as Preferences['theme'])}>
                <option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option>
              </Select>
            </div>
          </section>
          <ExternalClassificationSettings preferences={profile.external} save={external => updateProfile(latest => ({ ...latest, external }))} />
          {session && <section><h2>Account</h2><p className="muted">{session.user.email}</p><Button onClick={() => void signOut()}><LogOut size={16} /> Sign out</Button></section>}
          <section>
            <h2>Reading data</h2>
            <div className="settings-data-rows">
              <div className="settings-data-row">
                <div><h3>Import</h3><p>Bring books and reading history in from a Markdown list.</p></div>
                <Button onClick={startImport}><FileUp size={16} /> {importing ? 'Open import' : 'Import library'}</Button>
              </div>
              <div className="settings-data-row">
                <div><h3>Sync book details</h3><p>Fill in missing covers and book information from Open Library.</p></div>
                {!metadataStatus && <Button disabled={!enriching && !entries.some(item => needsBookMetadata(item.book))}
                  onClick={() => startMetadata(entries.filter(item => needsBookMetadata(item.book)))}>
                  <RefreshCw size={16} /> Sync
                </Button>}
                {metadataStatus && <div className="settings-data-status">
                  <JobActivity status={metadataStatus} open={() => setOpenJob('metadata')} />
                </div>}
              </div>
              <div className="settings-data-row">
                <div><h3>Classify books</h3><p>Apply archetype rules or edit weights for multiple books at once.</p></div>
                <Button disabled={!entries.length} onClick={() => setSelectClassification(true)}>Choose books</Button>
              </div>
              <div className="settings-data-row">
                <div><h3>Classification rules</h3><p>Set the keywords and weights Folio uses to classify books.</p></div>
                <Button onClick={() => setRulesOpen(true)}>Edit rules</Button>
              </div>
            </div>
          </section>
          {importStatus && <section><h2>Activity</h2><JobActivity status={importStatus} icon={FileUp} open={() => setOpenJob('import')} /></section>}
          <section>
            <h2>Export library</h2>
            <div className="settings-data-rows">
              <div className="settings-data-row">
                <div><h3>Export</h3><p>Save your books and reading history. Markdown and JSON also include your reading profile.</p></div>
                <Menu trigger={<><Download size={15} /> Export <ChevronDown size={14} /></>} label="Export library" textTrigger>
                  <MenuItem className="menu-item" onSelect={() => download('md')}>Markdown</MenuItem>
                  <MenuItem className="menu-item" onSelect={() => download('json')}>JSON</MenuItem>
                  <MenuItem className="menu-item" onSelect={() => download('csv')}>CSV</MenuItem>
                </Menu>
              </div>
              <div className="settings-data-row">
                <div><h3>Reading context</h3><p>Copy a short Markdown summary of titles, authors, and ratings for pasting elsewhere.</p></div>
                <Button onClick={() => void copyContext()}><Copy size={16} /> Copy context</Button>
              </div>
            </div>
          </section>
          <section>
            <div className="settings-data-row settings-standalone-row">
              <div><h2>Delete library</h2><p>Permanently remove all books, notes, ratings, and reading history. Your account and preferences stay intact.</p></div>
              <Button className="danger-text" disabled={!entries.length} onClick={() => { setModalError(''); setDeleting('library') }}><Trash2 size={16} /> Delete library</Button>
            </div>
          </section>
        </div> : entry ? <BookDetail key={entry.id} entry={entry} back={() => { window.location.hash = 'all' }}
          classifiedMetadata={classes.get(entry.id)}
          classification={<ClassificationEditor entry={entry} profile={profile} save={assessment => classifyBooks([entry], assessment)}
            saveExternal={(assessment, previous) => updateProfile(latest => {
              const current = currentEntries.current.find(item => item.id === entry.id)
              if (!current) throw new Error('The book is no longer in your library.')
              if (classificationRevision(classification(current, latest)) !== previous)
                throw new Error('The existing classification changed. Review it and confirm before saving again.')
              return { ...latest, books: { ...latest.books, [entry.id]: { ...latest.books[entry.id], assessment } } }
            })} />}
          remove={() => askDelete([entry])} editBook={async book => {
            const previous = classes.get(entry.id)!
            const changed = (['genres', 'subjects'] as const).filter(key => JSON.stringify(book[key]) !== JSON.stringify(previous[key]))
            await store.updateBook(entry.book_id, {
              ...book,
              genres: changed.includes('genres') ? book.genres : entry.book.genres,
              subjects: changed.includes('subjects') ? book.subjects : entry.book.subjects,
            })
            if (changed.length && changed.some(key => profile.books[entry.id]?.[key] !== undefined)) {
              updateProfile(latest => {
                const saved = { ...latest.books[entry.id] }
                for (const key of changed) delete saved[key]
                return { ...latest, books: { ...latest.books, [entry.id]: saved } }
              })
            }
            await saveRefresh()
          }} updateReading={reading => updateReading(entry, reading)} /> :
        route.startsWith('book/') ? <div className="empty"><h2>Book not found</h2><a className="button" href="#all">Back to library</a></div> :
        <>
          <header className="page-heading"><h1>Library</h1><Button variant="primary" className="add-button" onClick={() => setDialog('add')}><Plus size={18} /> Add Book</Button></header>
          <div className="library-toolbar">
            <nav className="library-views" aria-label="Reading views">
              {libraryViews.map(({ page, label }) => <a key={page} href={'#' + page} aria-current={view.page === page ? 'page' : undefined}>{label}</a>)}
            </nav>
            <div className="library-toolbar-actions">
              <LibraryFilterMenu groups={filterGroups} needsReview={filters.needsReview} changeReview={changeReview} />
              <Popover label="Library display settings" trigger={<Settings2 size={19} aria-hidden="true" />}>
                <div className="library-display-row">
                  <span id="library-view-label">View</span>
                  <div className="view-toggle" aria-labelledby="library-view-label" role="group">
                    {([['grid', Grid2X2], ['list', List]] as const).map(([view, Icon]) =>
                      <Button size="icon" variant="ghost" key={view} aria-label={view === 'grid' ? 'Grid view' : 'List view'}
                        aria-pressed={prefs.preferred_library_view === view} onClick={() => void setPreferences({ preferred_library_view: view })}><Icon size={17} /></Button>)}
                  </div>
                </div>
                <label className="library-display-row">Sort by
                  <Select aria-label="Sort books" value={classSort ?? prefs.preferred_sort_order} onChange={event => {
                    const value = event.target.value
                    if (value in classificationSorts || value in weightSorts) setClassSort(value as ClassificationSort | Archetype)
                    else { setClassSort(undefined); void setPreferences({ preferred_sort_order: value as Sort }) }
                  }}>
                    {Object.entries({ ...sorts, ...classificationSorts, ...weightSorts }).map(([value, title]) =>
                      <option key={value} value={value}>{title}</option>)}
                  </Select>
                </label>
              </Popover>
            </div>
          </div>
          <ActiveLibraryFilters groups={activeFilterGroups} needsReview={filters.needsReview}
            clearReview={() => changeReview(false)} clearAll={clearLibraryFilters} />
          <div className="collection-heading"><span aria-live="polite">{filtered.length} {filtered.length === 1 ? 'book' : 'books'}</span></div>
          {selectedBooks.length > 0 && <div className="library-selection" role="group" aria-label="Bulk actions for selected books">
              <span role="status" className="muted">{selectedBooks.length} selected</span>
              <Menu trigger={<>Actions <ChevronDown size={15} /></>} label="Actions" textTrigger disabled={busy}>
                <MenuSub label="Reading status">
                  {Object.entries(statuses).map(([value, label]) => <MenuItem key={value} className="menu-item"
                    disabled={selectedBooks.every(item => item.status === value)}
                    onSelect={() => void changeSelectedStatus(value as Status)}>{label}</MenuItem>)}
                </MenuSub>
                <MenuSub label="Reading details">
                  {(Object.keys(readingEdits) as ReadingEdit[]).map(field => {
                    const { label, icon: Icon } = readingEdits[field]
                    return <MenuItem key={field} className="menu-item"
                      disabled={field === 'completion' && !selectedBooks.some(item => item.status === 'finished')}
                      onSelect={() => openReadingEdit(field)}><Icon size={16} />{label}</MenuItem>
                  })}
                </MenuSub>
                <MenuSub label="Book details">
                  <MenuItem className="menu-item" onSelect={() => setBulkClass(selectedBooks)}>Edit classification</MenuItem>
                  <MenuItem className="menu-item" onSelect={() => startMetadata(selectedBooks)}>Sync book details</MenuItem>
                </MenuSub>
                <MenuSub label="Selection">
                  <MenuItem className="menu-item danger-text" onSelect={() => askDelete(selectedBooks)}><Trash2 size={16} />Delete selected</MenuItem>
                </MenuSub>
              </Menu>
              <Button size="icon" variant="ghost" aria-label="Clear selection" title="Clear selection" disabled={busy} onClick={clearSelection}><X size={19} /></Button>
          </div>}
          {!filtered.length ? <div className="empty"><BookOpen size={29} strokeWidth={1.4} /><h2>{hasFilters ? 'No matching books' : entries.length ? 'No books here yet' : 'Your library is empty'}</h2><p className="muted">{hasFilters ? 'Try a different search or clear your filters.' : 'Add a book or bring in your reading list.'}</p>{!(hasFilters) && <div className="actions"><Button variant="primary" onClick={() => setDialog('add')}><Plus size={17} /> Add Book</Button><Button onClick={startImport}>Import list</Button></div>}</div> : groupedByYear ? <div className="year-groups">{yearGroups.map(({ year, items }) => (
            <section key={year ?? 'unknown'}><h2>{year ?? 'Unknown year'}</h2>{grid(items)}</section>
          ))}</div> : grid(filtered)}
        </>}
    </main>
    {bookSearchOpen && <Suspense fallback={<Modal title="Search books" description="Find a book in your library by title."
      close={() => setBookSearchOpen(false)} className="book-search-dialog">
      <div role="status" className="muted book-search-empty search-loading"><Spinner />Loading book search…</div>
    </Modal>}><BookSearch entries={entries} loading={loading} close={() => setBookSearchOpen(false)} openBook={id => {
      setBookSearchOpen(false)
      window.location.hash = 'book/' + id
    }} /></Suspense>}
    {notice && <div role="status" className="toast"><Check size={17} /> {notice}</div>}
    {dialog === 'add' && <AddBook entries={entries} add={async (book, reading) => { await add(book, reading); setNotice('Book added to your library.') }} close={() => setDialog(null)} />}
    {reviewingBook && <EnrichBooks key={reviewingBook.id} entries={[reviewingBook]} initialReview={reviewingBook} account={account}
      save={saveBookMetadata} onHistoryChange={updateSyncHistory} open close={() => setReviewingBook(null)} />}
    {enriching && <EnrichBooks entries={enriching} account={account} save={saveBookMetadata} onHistoryChange={updateSyncHistory} open={openJob === 'metadata'}
      report={setMetadataStatus} background={() => setOpenJob(null)}
      close={() => { setOpenJob(null); setMetadataStatus(null); setEnriching(null) }} />}
    {importing && <ImportBooks entries={entries} add={add} open={openJob === 'import'}
      report={setImportStatus} background={() => setOpenJob(null)}
      close={() => { setOpenJob(null); setImportStatus(null); setImporting(false) }} />}
    {finish && <Modal title="Mark as read" description={finish.items.length === 1 ? finish.items[0].book.title : 'Set a completion date or year for ' + finish.items.length + ' books.'} close={() => { if (!busy) setFinish(null) }}><form className="form-fields" onSubmit={saveFinish}>
      <Completion reading={finish.reading} change={patch => setFinish({ ...finish, reading: { ...finish.reading, ...patch } })} />
      {modalError && <p role="alert" className="error">{modalError}</p>}
      <div className="actions"><Button onClick={() => setFinish(null)} disabled={busy}>Cancel</Button><Button variant="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Mark as read'}</Button></div>
    </form></Modal>}
    {rulesOpen && <RulesEditor rules={profile.rules ?? defaultRules} close={() => setRulesOpen(false)} save={rules => {
      updateProfile(latest => ({ ...latest, rules, rulesUpdatedAt: new Date().toISOString() }))
      setRulesOpen(false)
    }} />}
    {selectClassification && <ClassificationSelection entries={entries}
      unclassified={new Set(entries.filter(entry => !classes.get(entry.id)?.classified).map(entry => entry.id))}
      close={() => setSelectClassification(false)} next={items => {
        setSelectClassification(false); setBulkClass(items)
      }} />}
    {bulkClass && <ClassificationForm title="Edit selected archetype classifications" description={'Applies to ' + bulkClass.length + (bulkClass.length === 1 ? ' selected book.' : ' selected books.') + ' Weighted rules evaluate each title separately. Manual weights apply to the entire selection.'}
      close={() => setBulkClass(undefined)} save={assessment => {
        classifyBooks(bulkClass, assessment); setBulkClass(undefined); setNotice('Classification saved.')
      }} />}
    {bulkEdit && <Modal title={readingEdits[bulkEdit.field].label}
      description={'Applies to ' + bulkEdit.items.length + ' selected ' + (bulkEdit.items.length === 1 ? 'book' : 'books') + (bulkEdit.field === 'completion' ? ' marked Read.' : '.')}
      close={() => { if (!busy) setBulkEdit(null) }}>
      <form className="form-fields" onSubmit={e => { e.preventDefault(); void saveReadingEdit() }}>
        {bulkEdit.field === 'started' && <label>Date started<input type="date" min="0001-01-01" max="9999-12-31" value={bulkEdit.reading.started_at ?? ''} onChange={e => changeReadingEdit({ started_at: e.target.value || null })} /></label>}
        {bulkEdit.field === 'completion' && <Completion reading={bulkEdit.reading} change={changeReadingEdit} />}
        {bulkEdit.field === 'rating' && <label>Rating<Select value={bulkEdit.reading.rating ?? ''} onChange={e => changeReadingEdit({ rating: Number(e.target.value) || null })}>
          <option value="">Choose a rating</option>
          {[1, 2, 3, 4, 5].map(rating => <option key={rating} value={rating}>{rating} {rating === 1 ? 'star' : 'stars'}</option>)}
        </Select></label>}
        {modalError && <p role="alert" className="error">{modalError}</p>}
        <div className="actions">
          <Button disabled={busy} onClick={() => setBulkEdit(null)}>Cancel</Button>
          <Button disabled={busy} onClick={() => void saveReadingEdit(true)}>{bulkEdit.field === 'rating' ? 'Clear rating' : 'Clear date'}</Button>
          <Button variant="primary" type="submit" disabled={busy || (bulkEdit.field === 'started' ? !bulkEdit.reading.started_at : bulkEdit.field === 'rating' ? !bulkEdit.reading.rating : !bulkEdit.reading.finished_year)}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </form>
    </Modal>}
    {deleting && <ConfirmDelete
      title={deleting === 'library' ? 'Delete your entire library?' : deleting.length === 1 ? 'Delete book?' : 'Delete ' + deleting.length + ' books?'}
      description={deleting === 'library' ? 'This permanently deletes every book and all reading history, notes, and ratings. This action cannot be undone.' : deleting.length === 1 ? 'Remove ' + deleting[0].book.title + ' and its reading information from your library.' : 'Permanently remove the selected books and their reading information.'}
      action={deleting === 'library' ? 'Delete library' : deleting.length === 1 ? 'Delete book' : 'Delete books'}
      busy={busy} error={modalError} close={() => setDeleting(null)} confirm={() => void remove()}
    />}
    {copyText && <Modal title="Reading context" description="Select the text below to copy your reading context." close={() => setCopyText('')}><textarea className="copy-text" aria-label="Reading context" rows={10} readOnly value={copyText} onFocus={e => e.target.select()} /></Modal>}
    <div className="mobile-bar"><a href="#all" aria-current={isLibrary ? 'page' : undefined}><LibraryBig size={20} />Library</a><a href="#insights" aria-current={isInsights ? 'page' : undefined}><ChartNoAxesColumn size={20} />Insights</a><button type="button" onClick={() => setDialog('add')}><Plus size={20} />Add book</button><a href="#settings"><Settings size={20} />Settings</a></div>
  </div>
}
