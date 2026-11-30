import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUp, BookOpen, Compass, Copy, Globe, History, Pencil, Plus, RotateCcw, Square, Trash2, X } from 'lucide-react'
import Markdown from 'react-markdown'
import gfm from 'remark-gfm'
import { streamChat } from '../ai/client'
import { buildReadingContext, recentMessages } from '../ai/context'
import { useConversations, type AISession, type ConversationStore } from '../ai/storage'
import { externalApps, providers, type Attachment, type ContextOptions, type Conversation, type ExternalAI, type Message, type Provider } from '../ai/types'
import type { Entry, Metadata, Reading } from '../library'
import { Button, ConfirmDelete, Modal, Select } from './ui'
import { RecommendationCard } from './recommendation'

const prompts = [
  'What should I read next?',
  'Recommend books based on my reading history.',
  'What are the best books on a subject I want to explore?',
  'Help me compare two books.',
  'What perspectives are missing from my reading?',
  'Recommend something outside my usual interests.',
  'Which authors should I explore next?',
]
const bookPrompts = [
  'What should I know before reading this book?',
  'What are its central ideas?',
  'Would I enjoy it based on my reading history?',
  'What should I read alongside it?',
  'What are the major criticisms of this book?',
]
const now = () => new Date().toISOString()

export function Discover({ store, session, entries, freshEntries, add, initialAttachment }: {
  store: ConversationStore; session: AISession; entries: Entry[]
  freshEntries: () => Promise<Entry[]>
  add: (book: Metadata, reading: Reading) => Promise<void>
  initialAttachment?: Attachment
}) {
  const { conversations, preferences } = useConversations(store)
  const [id, setId] = useState<string>()
  const [draft, setDraft] = useState('')
  const [draftOptions, setDraftOptions] = useState<Partial<ContextOptions & Pick<Conversation, 'provider' | 'model' | 'search'>>>({ attachment: initialAttachment })
  const [editing, setEditing] = useState<string>()
  const [history, setHistory] = useState(false)
  const [contextOpen, setContextOpen] = useState(false)
  const [externalOpen, setExternalOpen] = useState(false)
  const [attach, setAttach] = useState(false)
  const [bookFilter, setBookFilter] = useState('')
  const [external, setExternal] = useState<ExternalAI>(preferences.external)
  const [rename, setRename] = useState<string>()
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [live, setLive] = useState<Message>()
  const [busy, setBusy] = useState(false)
  const active = useRef<AbortController | null>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const bottom = useRef<HTMLDivElement>(null)
  const transcript = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const [externalPackage, setExternalPackage] = useState('')
  const thread = conversations.find(item => item.id === id)
  const options = thread ?? {
    provider: preferences.provider, model: '', library: preferences.library, notes: preferences.notes,
    search: false, ...draftOptions,
  }
  const provider = options.provider
  const models = session[provider]?.models ?? []
  const model = options.model || preferences.models[provider] || models[0]?.id || ''
  const searchAvailable = models.some(item => item.id === model && item.search)
  const last = thread?.messages.at(-1)
  const latestQuestion = draft.trim() || thread?.messages.slice().reverse().find(message => message.role === 'user')?.content || ''
  const { library, notes, attachment } = options
  const context = useMemo(() => contextOpen || externalOpen || library || attachment
    ? buildReadingContext(entries, { library, notes, attachment }, latestQuestion) : '',
  [entries, library, notes, attachment, latestQuestion, contextOpen, externalOpen])
  const connected = Boolean(session[provider])
  const messages = [...(thread?.messages ?? []), ...(live ? [live] : [])]

  useEffect(() => () => active.current?.abort(), [])
  useEffect(() => {
    if (follow.current) bottom.current?.scrollIntoView({ block: 'end' })
  }, [id, live, thread?.messages.length])

  function save(thread: Conversation, existing = false) {
    store.update(current => {
      const present = current.conversations.some(item => item.id === thread.id)
      if (existing && !present) return current
      return { ...current, conversations: [thread, ...current.conversations.filter(item => item.id !== thread.id)] }
    })
  }

  function patch(change: Partial<Conversation>) {
    try {
      if (thread) save({ ...thread, ...change, updatedAt: now() }, true)
      else setDraftOptions(current => ({ ...current, ...change }))
    } catch { setError('Could not save Discover settings in this browser.') }
  }

  function select(next?: string, attachment?: Attachment) {
    if (active.current) return
    setId(next)
    setDraft('')
    setDraftOptions({ attachment })
    setEditing(undefined)
    setHistory(false)
    setStatus('')
    setError('')
    setContextOpen(false)
    follow.current = true
  }

  async function generate(content?: string) {
    if (active.current || !model || !connected) return
    setError('')
    setStatus('')
    const date = now()
    const current: Conversation = thread ?? {
      id: crypto.randomUUID(), title: (content || 'New conversation').slice(0, 70), createdAt: date, updatedAt: date,
      library: options.library, notes: options.notes, attachment: options.attachment, search: options.search,
      provider, model, messages: [],
    }
    let history = current.messages
    if (content) {
      if (editing) history = history.slice(0, history.findIndex(message => message.id === editing))
      history = [...history, { id: crypto.randomUUID(), role: 'user', content, createdAt: date }]
    } else if (history.at(-1)?.role === 'assistant') {
      history = history.slice(0, -1)
    }
    const question = history.at(-1)
    if (question?.role !== 'user') return
    const requestThread = { ...current, provider, model, messages: history, updatedAt: date }
    try { save(requestThread, Boolean(thread)) }
    catch { setError('Could not save this question. Free some browser storage and try again.'); return }

    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    follow.current = true
    setId(current.id)
    setEditing(undefined)
    setDraft('')
    let response: Message = { id: crypto.randomUUID(), role: 'assistant', content: '', createdAt: date, provider, model }
    setLive(response)
    try {
      const latest = options.library || options.attachment ? await freshEntries() : entries
      controller.signal.throwIfAborted()
      await streamChat({
        provider, model, search: searchAvailable && options.search,
        context: buildReadingContext(latest, options, question.content), instructions: preferences.instructions,
        messages: recentMessages(history),
      }, session[provider]?.key, controller.signal, event => {
        if (event.type === 'text') response = { ...response, content: response.content + event.text }
        if (event.type === 'books') response = { ...response, recommendations: [...(response.recommendations ?? []), ...event.books] }
        if (event.type === 'searched') response = { ...response, searched: true }
        if (event.type === 'source' && !response.sources?.some(source => source.url === event.source.url))
          response = { ...response, sources: [...(response.sources ?? []), event.source] }
        if (event.type === 'done') {
          response = { ...response, usage: event.usage }
          if (event.warning) setStatus(event.warning)
        }
        setLive(response)
      })
      if (!response.content.trim() && !response.recommendations?.length)
        response = { ...response, error: 'The model returned an empty response. Try again or choose a different model.' }
    } catch (cause) {
      response = { ...response, ...(controller.signal.aborted ? { stopped: true } : {
        error: cause instanceof Error ? cause.message : 'Could not complete the request. Retry to continue.',
      }) }
    } finally {
      try {
        store.update(current => ({
          ...current,
          conversations: current.conversations.map(item => {
            if (item.id !== requestThread.id || item.messages.at(-1)?.id !== question.id) return item
            return { ...item, updatedAt: now(), messages: [...history, response] }
          }),
        }))
        setLive(undefined)
      } catch { setError('The reply could not be saved. Copy it before leaving Discover.') }
      active.current = null
      setBusy(false)
    }
  }

  async function copy(value: string, label: string) {
    try { await navigator.clipboard.writeText(value); setStatus(label); setError('') }
    catch { setError('Clipboard access failed. Select and copy the text manually.') }
  }

  async function share() {
    setError('')
    try {
      const latest = options.library || options.attachment ? await freshEntries() : entries
      const reading = buildReadingContext(latest, options, latestQuestion)
      const value = [
        reading && '## Reading context\n' + reading,
        latestQuestion && '## Question\n' + latestQuestion,
      ].filter(Boolean).join('\n\n')
      setExternalPackage(value)
      setExternalOpen(true)
    } catch { setError('Could not load the latest reading context. Try again.') }
  }

  const composer = <form className="discover-composer" onSubmit={event => {
    event.preventDefault()
    if (draft.trim()) void generate(draft.trim())
  }}>
    {options.attachment && <div className="discover-attachment">
      <BookOpen size={15} />{options.attachment.book.title}
      <Button variant="ghost" size="icon" aria-label="Remove attached book" disabled={busy} onClick={() => patch({ attachment: undefined })}><X size={15} /></Button>
    </div>}
    {editing && <div className="discover-attachment">Editing message
      <Button variant="ghost" onClick={() => { setEditing(undefined); setDraft('') }}>Cancel</Button>
    </div>}
    <textarea ref={input} aria-label="Ask about books or ideas" placeholder="Ask about books, authors, or ideas…" rows={2}
      maxLength={8000} value={draft} onChange={event => setDraft(event.target.value)}
      onKeyDown={event => {
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
          event.preventDefault()
          if (draft.trim()) void generate(draft.trim())
        }
      }} />
    <div className="discover-composer-bar">
      <div className="discover-actions">
        <Button variant="ghost" disabled={busy} onClick={() => setContextOpen(true)}><BookOpen size={15} /> Library {options.library ? 'on' : 'off'}</Button>
        <Button variant="ghost" disabled={busy} onClick={() => { setBookFilter(''); setAttach(true) }}>Attach book</Button>
        {searchAvailable && <Button variant="ghost" disabled={busy} aria-pressed={options.search} title={provider === 'google' ? 'Gemini search turns use grounding. Turn search off for book cards.' : 'Allow this model to search the web.'} onClick={() => patch({ search: !options.search })}><Globe size={15} /> Web {options.search ? 'on' : 'off'}</Button>}
        <Button variant="ghost" onClick={() => void share()} disabled={busy || (!latestQuestion && !context)}>Share with external AI</Button>
      </div>
      {busy ? <Button variant="primary" size="icon" aria-label="Stop generation" onClick={() => active.current?.abort()}><Square size={16} /></Button>
        : <Button variant="primary" size="icon" type="submit" aria-label="Send message" disabled={!draft.trim() || !connected || !model}><ArrowUp size={19} /></Button>}
    </div>
    <div className="discover-status" aria-live="polite">
      {error && <p className="error">{error}</p>}
      {status && <p>{status}</p>}
      {!connected ? <p><a href="#settings">Connect an AI provider in Settings</a> to send this question in Folio.</p>
        : options.library ? <p>Enabled library context is shared with {providers[provider]} when you send.</p>
        : options.attachment ? <p>The attached book is shared with {providers[provider]} when you send.</p> : null}
    </div>
  </form>

  return <section className="discover" aria-label="Discover">
    <header className="discover-header">
      <div className="discover-actions">
        <Compass size={21} /><h1>Discover</h1>
        <Button variant="ghost" disabled={busy} onClick={() => select()}><Plus size={16} /> New</Button>
        <Button variant="ghost" disabled={busy} onClick={() => setHistory(true)}><History size={16} /> History</Button>
      </div>
      <div className="discover-actions discover-models">
        <Select aria-label="Conversation provider" value={provider} disabled={busy} onChange={event => patch({
          provider: event.target.value as Provider, model: '', search: false,
        })}>{Object.entries(providers).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</Select>
        <Select aria-label="Conversation model" value={model} disabled={busy || !models.length} onChange={event => patch({ model: event.target.value, search: false })}>
          {!models.some(item => item.id === model) && <option value={model}>{model || 'Select model in Settings'}</option>}
          {models.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </Select>
      </div>
    </header>
    {thread ? <>
      <div className="discover-thread-title">
        <h2>{thread.title}</h2>
        <Button variant="ghost" size="icon" aria-label="Rename conversation" disabled={busy} onClick={() => setRename(thread.title)}><Pencil size={15} /></Button>
        <Button variant="ghost" size="icon" aria-label="Delete conversation" disabled={busy} onClick={() => setDeleting(true)}><Trash2 size={15} /></Button>
      </div>
      <div className="discover-transcript" ref={transcript} onScroll={() => {
        const node = transcript.current
        if (node) follow.current = node.scrollHeight - node.scrollTop - node.clientHeight < 120
      }}>
        {messages.map(message => <article className={'discover-message ' + message.role} key={message.id} aria-label={message.role === 'user' ? 'Your message' : 'Companion response'}>
          {message.role === 'user' ? <p className="preserve-lines">{message.content}</p> : <div className="discover-markdown">
            <Markdown remarkPlugins={[gfm]} disallowedElements={['img']} skipHtml components={{ a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noreferrer" /> }}>{message.content}</Markdown>
          </div>}
          {message.recommendations?.map((recommendation, index) => <RecommendationCard key={index} recommendation={recommendation} entries={entries} add={add}
            discuss={attachment => { if (!busy) { select(undefined, attachment); input.current?.focus() } }} />)}
          {message.searched && <div className="discover-sources">
            <p><Globe size={14} /> Web search used</p>
            {message.sources?.length ? <ul>{message.sources.map(source => <li key={source.url}><a href={source.url} target="_blank" rel="noreferrer">{source.title}</a></li>)}</ul> : null}
          </div>}
          {message.error && <p className="error" role="alert">{message.error}</p>}
          {message.stopped && <p className="muted">Generation stopped.</p>}
          {message.id === live?.id && busy && !message.content && !message.recommendations?.length && <p role="status" className="muted">Generating…</p>}
          {message.id !== live?.id && <div className="discover-actions message-actions">
            {message.role === 'user' ? <Button variant="ghost" disabled={busy} onClick={() => {
              setEditing(message.id); setDraft(message.content); input.current?.focus()
            }}><Pencil size={14} /> Edit</Button> : <>
              {!!message.content && <Button variant="ghost" onClick={() => void copy(message.content, 'Response copied.')}><Copy size={14} /> Copy</Button>}
              {last?.id === message.id && <Button variant="ghost" disabled={busy || !connected || !model}
                onClick={() => void generate()}><RotateCcw size={14} /> {message.error || message.stopped ? 'Retry' : 'Regenerate'}</Button>}
              {message.usage && <small className="muted">{[
                message.usage.inputTokens !== undefined && message.usage.inputTokens + ' input tokens',
                message.usage.outputTokens !== undefined && message.usage.outputTokens + ' output tokens',
              ].filter(Boolean).join(' · ')}</small>}
            </>}
          </div>}
        </article>)}
        {!busy && last?.role === 'user' && <Button disabled={!connected || !model} onClick={() => void generate()}><RotateCcw size={15} /> Retry response</Button>}
        <div ref={bottom} />
      </div>
      {composer}
    </> : <div className="discover-landing">
      <BookOpen size={28} strokeWidth={1.5} />
      <h2>{options.attachment ? 'Discuss ' + options.attachment.book.title : 'What are you curious about?'}</h2>
      {composer}
      <div className="discover-prompts">{(options.attachment ? bookPrompts : prompts).map(prompt => <Button key={prompt} onClick={() => { setDraft(prompt); input.current?.focus() }}>{prompt}</Button>)}</div>
    </div>}
    {history && <Modal title="Conversation history" description="Conversations are saved in this browser." close={() => setHistory(false)}>
      <div className="discover-history">{[...conversations].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(item =>
        <Button key={item.id} variant={id === item.id ? 'outline' : 'ghost'} onClick={() => select(item.id)}>{item.title}</Button>)}
        {!conversations.length && <p className="muted">Your conversations will appear here.</p>}
      </div>
    </Modal>}
    {contextOpen && <Modal title="Reading context" description="Folio sends enabled context and recent conversation messages to your selected provider when you submit. Earlier replies may still contain details previously shared." wide close={() => setContextOpen(false)}>
      <div className="form-fields">
        <label className="discover-check"><input type="checkbox" checked={options.library} onChange={event => patch({ library: event.target.checked })} /> Include reading library</label>
        <label className="discover-check"><input type="checkbox" checked={options.notes} disabled={!options.library} onChange={event => patch({ notes: event.target.checked })} /> Include relevant personal notes</label>
        <label>Context preview<textarea readOnly rows={12} value={context} placeholder="No reading context will be shared." /></label>
      </div>
    </Modal>}
    {externalOpen && <Modal title="Share with external AI" description="Copy the package, open your preferred AI application, and paste it there." wide close={() => setExternalOpen(false)}>
      <div className="form-fields">
        <label>External application<Select value={external} onChange={event => {
          const value = event.target.value as ExternalAI
          setExternal(value)
          try { store.update(current => ({ ...current, preferences: { ...current.preferences, external: value } })) }
          catch { setError('Could not save your external app preference.') }
        }}>{Object.keys(externalApps).map(app => <option key={app}>{app}</option>)}</Select></label>
        <label>Context package<textarea readOnly rows={10} value={externalPackage} /></label>
        <div className="discover-actions">
          <Button variant="primary" onClick={() => void copy(externalPackage, 'Context package copied.')}><Copy size={15} /> Copy package</Button>
          {externalApps[external] && <Button asChild><a href={externalApps[external]} target="_blank" rel="noreferrer">Open {external}</a></Button>}
        </div>
        <p role="status">{error || status}</p>
      </div>
    </Modal>}
    {attach && <Modal title="Attach a book" description="Select a book from your library." close={() => setAttach(false)}>
      <label>Find a book<input type="search" value={bookFilter} onChange={event => setBookFilter(event.target.value)} /></label>
      <div className="discover-history">{entries.filter(entry => [entry.book.title, ...entry.book.authors].join(' ').toLowerCase().includes(bookFilter.toLowerCase()))
        .slice(0, 30).map(entry => <Button key={entry.id} variant="ghost" onClick={() => {
          patch({ attachment: { entryId: entry.id, book: entry.book } }); setAttach(false)
        }}>{entry.book.title} · {entry.book.authors.join(', ')}</Button>)}
        {!entries.length && <p className="muted">Add a book to your library to attach it here.</p>}
      </div>
    </Modal>}
    {rename !== undefined && <Modal title="Rename conversation" description="Choose a title for your conversation history." close={() => setRename(undefined)}>
      <form className="form-fields" onSubmit={event => {
        event.preventDefault()
        if (rename.trim()) { patch({ title: rename.trim() }); setRename(undefined) }
      }}><label>Title<input value={rename} maxLength={100} onChange={event => setRename(event.target.value)} required /></label>
        <Button variant="primary" type="submit">Save title</Button></form>
    </Modal>}
    {deleting && <ConfirmDelete title="Delete conversation?" description="This removes the conversation and its messages from this browser."
      action="Delete conversation" busy={false} error={error} close={() => setDeleting(false)} confirm={() => {
        try {
          store.update(current => ({ ...current, conversations: current.conversations.filter(item => item.id !== id) }))
          setDeleting(false); select()
        } catch { setError('Could not delete this conversation. Try again.') }
      }} />}
  </section>
}
