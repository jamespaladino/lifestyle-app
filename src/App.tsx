import { BookOpen, Bookmark, Check, CircleCheck, Download, FileUp, Grid2X2, LibraryBig, List, LogOut, Menu as MenuIcon, Moon, MoreHorizontal, PanelLeftClose, PanelLeftOpen, Plus, Search, Settings, SlidersHorizontal, Sun, UserRound } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import { changeStatus, defaults, duplicate, emptyFilters, selectLibrary, sorts, statuses, type Entry, type Filters, type Metadata, type Preferences, type Reading, type Sort, type Status } from './library'
import { exportCsv, exportJson, exportMarkdown } from './markdown'
import { createStore, supabase } from './store'
import { AddBook, Completion, errorMessage, StatusSelect } from './components/book-forms'
import { BookDetail } from './components/detail'
import { ImportBooks } from './components/import'
import { Button, ConfirmDelete, Cover, Menu, MenuItem, MenuSeparator, Modal, Select, Stars } from './components/ui'

const navigation = [
  { page: 'all', label: 'All Books', icon: LibraryBig },
  { page: 'reading', label: 'Currently Reading', icon: BookOpen },
  { page: 'want', label: 'Want to Read', icon: Bookmark },
  { page: 'finished', label: 'Finished', icon: CircleCheck },
  { page: 'settings', label: 'Settings', icon: Settings },
] as const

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

function Workspace({ session }: { session: Session | null }) {
  const store = useMemo(() => createStore(session?.user.id), [session?.user.id])
  const [entries, setEntries] = useState<Entry[]>([])
  const currentEntries = useRef<Entry[]>([])
  currentEntries.current = entries
  const [prefs, setPrefs] = useState(defaults)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [dialog, setDialog] = useState<'add' | 'import' | 'filters' | null>(null)
  const [finish, setFinish] = useState<{ entry: Entry; reading: Reading } | null>(null)
  const [deleting, setDeleting] = useState<Entry | null>(null)
  const [modalError, setModalError] = useState('')
  const [busy, setBusy] = useState(false)
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('folio-sidebar') === 'collapsed')
  const [mobileMenu, setMobileMenu] = useState(false)
  const [filters, setFilters] = useState(emptyFilters)
  const route = useRoute()
  const page = navigation.find(item => item.page === route)
  const entry = route.startsWith('book/') ? entries.find(item => item.id === route.slice(5)) : undefined
  const scope = page && page.page !== 'all' && page.page !== 'settings' ? page.page : ''
  const filtered = selectLibrary(entries, { ...filters, status: scope || filters.status }, prefs.preferred_sort_order)
  const filterCount = [filters.status, filters.author, filters.genre, filters.year, filters.rating].filter(Boolean).length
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
  useEffect(() => { setFilters(emptyFilters); setMobileMenu(false); setError(''); window.scrollTo(0, 0) }, [route])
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
      setFinish({ entry: item, reading: { ...item, status, finished_at, finished_year } })
    } else {
      void updateReading(item, { status, finished_at, finished_year }).catch(cause => setError(errorMessage(cause)))
    }
  }

  async function saveFinish(e: FormEvent) {
    e.preventDefault()
    if (!finish) return
    const { status, finished_at, finished_year } = finish.reading
    setBusy(true)
    setModalError('')
    try { await updateReading(finish.entry, { status, finished_at, finished_year }); setFinish(null) }
    catch (cause) { setModalError(errorMessage(cause)) }
    finally { setBusy(false) }
  }

  function askDelete(item: Entry) { setModalError(''); setDeleting(item) }
  async function remove() {
    if (!deleting) return
    setBusy(true)
    setModalError('')
    try {
      await store.remove(deleting)
      reloadVersion.current++
      setEntries(current => current.filter(item => item.id !== deleting.id))
      if (entry?.id === deleting.id) window.location.hash = 'all'
      setDeleting(null)
      setNotice('Book deleted.')
    } catch (cause) { setModalError(errorMessage(cause)) }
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
    const content = { md: exportMarkdown, json: exportJson, csv: exportCsv }[format](entries)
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
  const themeIcon = theme === 'dark' ? <Moon size={17} /> : <Sun size={17} />
  const label = page?.label ?? 'All Books'
  const descriptions = { all: 'Your personal reading library.', reading: 'Books you have open right now.', want: 'Books you’re saving for later.', finished: 'Your reading history, across the years.' }
  const years = [...new Set(entries.flatMap(item => item.finished_year == null ? [] : [item.finished_year]))].sort((a, b) => b - a)

  const grid = (items: Entry[]) => <div className={'books ' + prefs.preferred_library_view}>{items.map((item) => <article key={item.id} className="book-item">
    <a className="book-cover-link" href={'#book/' + item.id} aria-label={'Open ' + item.book.title}><Cover book={item.book} index={entries.indexOf(item)} /></a>
    <div className="book-text"><a className="book-title" href={'#book/' + item.id}>{item.book.title}</a>{item.book.authors.length > 0 && <div className="book-author">{item.book.authors.join(', ')}</div>}</div>
    <div className="book-status"><StatusSelect value={item.status} onChange={status => statusChange(item, status)} /></div>
    {prefs.preferred_library_view === 'list' && <span className="book-year">{item.finished_year ?? '—'}</span>}
    <div className="book-rating"><Stars rating={item.rating} /></div>
    <div className="book-menu"><Menu trigger={<MoreHorizontal size={19} />} label={'Actions for ' + item.book.title}>
      <MenuItem className="menu-item" onSelect={() => { window.location.hash = 'book/' + item.id }}>Open details</MenuItem>
      <MenuSeparator className="menu-separator" />
      <MenuItem className="menu-item danger-text" onSelect={() => askDelete(item)}>Delete book</MenuItem>
    </Menu></div>
  </article>)}</div>

  return <div className={'workspace ' + (collapsed ? 'collapsed' : '')}>
    <Theme value={theme} />
    <aside className="sidebar">
      <div className="sidebar-top"><Brand /><Button size="icon" variant="ghost" className="collapse-button" aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'} onClick={() => {
        localStorage.setItem('folio-sidebar', collapsed ? 'expanded' : 'collapsed'); setCollapsed(!collapsed)
      }}>{collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}</Button></div>
      <nav aria-label="Library navigation">
        <span className="nav-label">Library</span>
        {navigation.map(({ page, label, icon: Icon }) => <a key={page} className={'nav-item ' + (page === 'settings' ? 'settings-link ' : '') + ((page === route || (page === 'all' && !!entry)) ? 'active' : '')} href={'#' + page} title={label} aria-current={page === route ? 'page' : undefined}><Icon size={18} strokeWidth={1.7} /><span>{label}</span></a>)}
      </nav>
      <div className="sidebar-bottom">
        {!session && <div className="demo-marker"><span /> <span>Local demo</span></div>}
        <div className="account-row"><a className="account" href="#settings" title={session?.user.email ?? 'Demo account'}><span className="avatar"><UserRound size={16} /></span><span>{session?.user.email ?? 'Demo account'}</span></a>
          <Menu trigger={themeIcon} label="Theme">{(['light', 'dark', 'system'] as const).map(value => <MenuItem className="menu-item" key={value} onSelect={() => setTheme(value)}>{theme === value && <Check size={15} />}{value[0].toUpperCase() + value.slice(1)}</MenuItem>)}</Menu>
        </div>
      </div>
    </aside>
    <header className="mobile-header"><Brand /><Button size="icon" variant="ghost" aria-label={mobileMenu ? 'Close navigation' : 'Open navigation'} aria-expanded={mobileMenu} onClick={() => setMobileMenu(!mobileMenu)}><MenuIcon size={23} /></Button></header>
    {mobileMenu && <nav className="mobile-menu" aria-label="Mobile library navigation">{navigation.map(({ page, label, icon: Icon }) => <a key={page} className={'nav-item ' + (page === route ? 'active' : '')} href={'#' + page} onClick={() => setMobileMenu(false)}><Icon size={18} />{label}</a>)}</nav>}
    <main className="main-content">
      {error && <p role="alert" className="error banner">{error} <Button variant="ghost" onClick={() => setError('')}>Dismiss</Button></p>}
      {loading ? <p role="status" className="muted">Loading library…</p> : loadError ? <div role="alert" className="empty"><p>{loadError}</p><Button onClick={() => void initialize()}>Retry</Button></div> :
        route === 'settings' ? <div className="settings-page">
          <header className="page-heading"><div><h1>Settings</h1><p>Manage your account, appearance, and reading data.</p></div></header>
          <section><h2>Account</h2><p className="muted">{session ? session.user.email : 'Local demo. Your changes are stored in this browser.'}</p>{session && <Button onClick={() => void signOut()}><LogOut size={16} /> Sign out</Button>}</section>
          <section><h2>Appearance</h2><label className="theme-setting">Theme<Select value={theme} onChange={e => setTheme(e.target.value as Preferences['theme'])}><option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option></Select></label></section>
          <section><h2>Reading data</h2><div className="settings-actions"><Button onClick={() => setDialog('import')}><FileUp size={16} /> Import reading list</Button><Button onClick={() => void copyContext()}>Copy reading context</Button></div></section>
          <section><h2>Export library</h2><div className="settings-actions">{(['md', 'json', 'csv'] as const).map((format, i) => <Button key={format} onClick={() => download(format)}><Download size={15} />{['Markdown', 'JSON', 'CSV'][i]}</Button>)}</div></section>
        </div> : entry ? <BookDetail key={entry.id} entry={entry} back={() => { window.location.hash = 'all' }} remove={() => askDelete(entry)} editBook={async book => { await store.updateBook(entry.book_id, book); await saveRefresh() }} updateReading={reading => updateReading(entry, reading)} /> :
        route.startsWith('book/') ? <div className="empty"><h2>Book not found</h2><a className="button" href="#all">Back to library</a></div> :
        <>
          <header className="page-heading"><div><h1>{label}</h1><p>{descriptions[scope || 'all']}</p></div><Button variant="primary" className="add-button" onClick={() => setDialog('add')}><Plus size={18} /> Add Book</Button></header>
          <div className="toolbar">
            <label className="search-field"><Search size={17} /><input type="search" aria-label="Search library" placeholder="Search your library…" value={filters.query} onChange={e => setFilters({ ...filters, query: e.target.value })} /></label>
            <Button className={filterCount ? 'selected' : ''} onClick={() => setDialog('filters')}><SlidersHorizontal size={16} /> Filters{filterCount > 0 && <span className="filter-count">{filterCount}</span>}</Button>
            <div className="toolbar-right"><label className="sort-label"><span>Sort by</span><Select aria-label="Sort books" value={prefs.preferred_sort_order} onChange={e => void setPreferences({ preferred_sort_order: e.target.value as Sort })}>{Object.entries(sorts).map(([value, title]) => <option key={value} value={value}>{title}</option>)}</Select></label>
            <div className="view-toggle" aria-label="Library view" role="group">{([['grid', Grid2X2], ['list', List]] as const).map(([view, Icon]) => <Button size="icon" variant="ghost" key={view} aria-label={view === 'grid' ? 'Grid view' : 'List view'} aria-pressed={prefs.preferred_library_view === view} onClick={() => void setPreferences({ preferred_library_view: view })}><Icon size={17} /></Button>)}</div></div>
          </div>
          <div className="collection-heading"><span>{filtered.length} {filtered.length === 1 ? 'book' : 'books'}</span>{(filterCount > 0 || filters.query) && <Button variant="ghost" onClick={() => setFilters(emptyFilters)}>Clear filters</Button>}{scope === 'finished' && <Select aria-label="Reading history year" value={filters.year} onChange={e => setFilters({ ...filters, year: e.target.value })}><option value="">All years</option>{years.map(year => <option key={year} value={year}>{year}</option>)}<option value="unknown">Unknown year</option></Select>}</div>
          {!filtered.length ? <div className="empty"><BookOpen size={29} strokeWidth={1.4} /><h2>{filters.query || filterCount ? 'No matching books' : entries.length ? 'No books here yet' : 'Your library is empty'}</h2><p className="muted">{filters.query || filterCount ? 'Try a different search or clear your filters.' : 'Add a book or bring in your reading list.'}</p>{!(filters.query || filterCount) && <div className="actions"><Button variant="primary" onClick={() => setDialog('add')}><Plus size={17} /> Add Book</Button><Button onClick={() => setDialog('import')}>Import list</Button></div>}</div> : scope === 'finished' && !filters.year && (prefs.preferred_sort_order === 'added' || prefs.preferred_sort_order === 'finished') ? <div className="year-groups">{[...years.map(String), 'unknown'].map(year => {
            const items = filtered.filter(item => year === 'unknown' ? item.finished_year === null : String(item.finished_year) === year)
            return items.length ? <section key={year}><h2>{year === 'unknown' ? 'Unknown year' : year}</h2>{grid(items)}</section> : null
          })}</div> : grid(filtered)}
        </>}
    </main>
    {notice && <div role="status" className="toast"><Check size={17} /> {notice}</div>}
    {dialog === 'add' && <AddBook entries={entries} add={async (book, reading) => { await add(book, reading); setNotice('Book added to your library.') }} close={() => setDialog(null)} />}
    {dialog === 'import' && <ImportBooks entries={entries} add={add} close={() => setDialog(null)} />}
    {dialog === 'filters' && <Modal title="Filter library" description="Combine filters to narrow your library." close={() => setDialog(null)}>
      <div className="form-fields">
        {!scope && <label>Reading status<Select value={filters.status} onChange={e => setFilters({ ...filters, status: e.target.value as Status | '' })}><option value="">Any status</option>{Object.entries(statuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select></label>}
        {(['author', 'genre', 'year', 'rating'] as const).map((field, i) => {
          const options = [
            [...new Set(entries.flatMap(item => item.book.authors))].sort().map(a => [a, a]),
            [...new Set(entries.flatMap(item => item.book.genres))].sort().map(a => [a, a]),
            [...years.map(year => [String(year), String(year)]), ['unknown', 'Unknown year']],
            [5, 4, 3, 2, 1].map(n => [String(n), n + (n === 1 ? ' star' : ' stars')]),
          ][i]
          return <label key={field}>{['Author', 'Genre', 'Year finished', 'Rating'][i]}<Select value={filters[field]} onChange={e => setFilters({ ...filters, [field]: e.target.value })}><option value="">Any</option>{options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select></label>
        })}
      </div><div className="actions"><Button onClick={() => setFilters({ ...emptyFilters, query: filters.query })}>Clear filters</Button><Button variant="primary" onClick={() => setDialog(null)}>Show {filtered.length} {filtered.length === 1 ? 'book' : 'books'}</Button></div>
    </Modal>}
    {finish && <Modal title="Mark as finished" description={finish.entry.book.title} close={() => { if (!busy) setFinish(null) }}><form className="form-fields" onSubmit={saveFinish}>
      <Completion reading={finish.reading} change={patch => setFinish({ ...finish, reading: { ...finish.reading, ...patch } })} />
      {modalError && <p role="alert" className="error">{modalError}</p>}
      <div className="actions"><Button onClick={() => setFinish(null)} disabled={busy}>Cancel</Button><Button variant="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Mark finished'}</Button></div>
    </form></Modal>}
    {deleting && <ConfirmDelete title={deleting.book.title} busy={busy} error={modalError} close={() => setDeleting(null)} confirm={() => void remove()} />}
    {copyText && <Modal title="Reading context" description="Select the text below to copy your reading context." close={() => setCopyText('')}><textarea className="copy-text" aria-label="Reading context" rows={10} readOnly value={copyText} onFocus={e => e.target.select()} /></Modal>}
    <div className="mobile-bar"><a href="#all"><LibraryBig size={20} />Library</a><button type="button" onClick={() => setDialog('add')}><Plus size={20} />Add book</button><a href="#settings"><Settings size={20} />Settings</a></div>
  </div>
}
