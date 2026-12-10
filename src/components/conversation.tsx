// A conversation with the reading companion about one book, optionally starting from passages or notes.
// The whole thread is saved in the Notebook; only the recent part is sent with each question.
import { ArrowUp, Copy, KeyRound, RotateCcw, Square, XIcon } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { toast } from 'sonner'
import { companionStatus, streamChat, unlockCompanion, CompanionError } from '@/ai/client'
import type { ChatRequest, ChatTurn, CompanionStatus, ContextItem, ModelTier } from '@/ai/types'
import type { Entry } from '@/library'
import { newId } from '@/lib/id'
import type { NotebookRepository } from '@/notebook'
import { deriveTitle } from '@/notebook/repository'
import type { Conversation, Message, NotebookEntry, Passage } from '@/notebook/types'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { FieldDescription, FieldError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { FormField, Modal, useHeight, usePhone, usePhonePage } from './common'
import { Markdown } from './markdown'
import { reference } from './notebook'

export type ConversationStart = { passageIds?: string[]; contextEntryIds?: string[] }

// Each fills in a question rather than calling a separate AI feature. `fill` leaves it for the reader to finish.
const suggestions: { label: string; prompt: string; fill?: true }[] = [
  { label: 'Explain this', prompt: 'Explain this passage.' },
  { label: 'Simplify this', prompt: 'Say this passage again in simpler words.' },
  { label: 'Define a term', prompt: 'Define "" as it is used here.', fill: true },
  { label: 'What is the author arguing?', prompt: 'What is the author arguing here?' },
  { label: 'Challenge this argument', prompt: 'What are the strongest objections to this argument?' },
  { label: 'How can I apply this?', prompt: 'How could I apply this in my own life?' },
  { label: 'Connect this to other ideas', prompt: 'How does this connect to other thinkers, books or ideas?' },
  { label: 'Quiz me on this passage', prompt: 'Quiz me on this passage. Ask one question at a time and wait for my answer.' },
]
const tierLabels: Record<ModelTier, string> = { standard: 'Standard', deep: 'Deep' }

export function ConversationView({ notebook, book, conversationId, start, close, changed }: {
  notebook: NotebookRepository; book: Entry; conversationId?: string; start?: ConversationStart
  close: () => void
  // Called after the conversation is created or a message is saved, so the Notebook can refresh.
  changed?: () => void
}) {
  const [conversation, setConversation] = useState<Conversation>()
  const [messages, setMessages] = useState<Message[]>([])
  const [passages, setPassages] = useState<Passage[]>([])
  const [notes, setNotes] = useState<NotebookEntry[]>([])
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [status, setStatus] = useState<CompanionStatus>()
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState<string | null>(null)
  // The reply being answered again, hidden while its replacement streams.
  const [replacing, setReplacing] = useState<string>()
  const [error, setError] = useState('')
  const controller = useRef<AbortController | null>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const endRef = useRef<HTMLDivElement>(null)

  const phone = usePhone()
  const { root: pageRoot, visible } = usePhonePage(close)
  const [barRef, barHeight] = useHeight(96)

  useEffect(() => {
    let current = true
    void (async () => {
      try {
        const found = conversationId ? await notebook.getConversation(conversationId) : undefined
        if (conversationId && !found) throw new Error('This conversation no longer exists.')
        const passageIds = found?.passageIds ?? start?.passageIds ?? []
        const entryIds = found?.contextEntryIds ?? start?.contextEntryIds ?? []
        const [thread, quoted, entries] = await Promise.all([
          found ? notebook.listMessages(found.id) : Promise.resolve([]),
          notebook.getPassages(passageIds),
          Promise.all(entryIds.map(id => notebook.getEntry(id))),
        ])
        if (!current) return
        setConversation(found)
        setMessages(thread)
        setPassages(passageIds.flatMap(id => quoted.find(passage => passage.id === id) ?? []))
        setNotes(entries.filter((entry): entry is NotebookEntry => !!entry?.content.trim()))
        setLoaded(true)
      } catch (cause) {
        if (current) setLoadError(cause instanceof Error ? cause.message : 'Could not open the conversation.')
      }
    })()
    void companionStatus().then(next => { if (current) setStatus(next) })
    return () => { current = false }
  }, [notebook, conversationId])

  // Stops an answer in progress when the conversation closes.
  useEffect(() => () => controller.current?.abort(), [])

  // Older replies that were answered again are kept in the Notebook but not shown or sent.
  const shown = messages.filter(message => !messages.some(other => other.replaces === message.id))
  const listed = replacing ? shown.filter(message => message.id !== replacing) : shown
  const lastId = shown.at(-1)?.id
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }) }, [lastId, loaded, streaming === null])

  async function ensureConversation(question: string) {
    if (conversation) return conversation
    const { conversation: created } = await notebook.createConversation({
      bookId: book.id, title: deriveTitle(question), passageIds: passages.map(passage => passage.id),
      contextEntryIds: notes.map(note => note.id), readingAngleEnabled: false, libraryContextEnabled: false,
    })
    setConversation(created)
    return created
  }

  function requestFor(thread: Message[], current: Conversation, tier: ModelTier): ChatRequest {
    const context: ContextItem[] = [
      ...passages.map(passage => ({ kind: 'passage' as const, text: passage.correctedText, pageNumber: passage.pageNumber, chapter: passage.chapter })),
      ...notes.map(note => ({ kind: 'note' as const, text: note.content, pageNumber: note.pageNumber, chapter: note.chapter })),
    ]
    return {
      tier, feature: 'conversation', bookId: book.id, conversationId: current.id,
      book: { title: book.book.title, authors: book.book.authors, publicationYear: book.book.publication_year ?? undefined, description: book.book.description ?? undefined },
      context, messages: turns(thread),
    }
  }

  // Asks for an answer to the last question in `thread`. `replaces` is the reply being answered again.
  async function answer(thread: Message[], current: Conversation, replaces?: string) {
    const tier: ModelTier = 'standard'
    const abort = new AbortController()
    controller.current = abort
    let text = ''
    setStreaming(''); setError(''); setReplacing(replaces)
    const reply: Message = { id: newId(), conversationId: current.id, role: 'assistant', content: '', attachedPassageIds: [], modelTier: tier, replaces, createdAt: '' }
    try {
      const done = await streamChat(requestFor(thread, current, tier), piece => { text += piece; setStreaming(text) }, abort.signal)
      Object.assign(reply, { content: text, provider: done.provider, model: done.model, usage: done.usage })
      if (done.warning) toast.warning(done.warning)
      if (done.provider !== 'mock') {
        void notebook.addUsage({ id: newId(), createdAt: new Date().toISOString(), provider: done.provider, model: done.model, tier,
          feature: 'conversation', bookId: book.id, conversationId: current.id, ...done.usage }).catch(() => undefined)
      }
    } catch (cause) {
      if (abort.signal.aborted) {
        if (!text) return
        Object.assign(reply, { content: text, stopped: true })
      } else {
        const message = cause instanceof Error && !(cause instanceof TypeError) ? cause.message : 'Could not reach the companion server.'
        if (cause instanceof CompanionError && cause.locked) setStatus(current => current && { ...current, locked: true })
        Object.assign(reply, { content: text, error: message })
      }
    } finally {
      if (controller.current === abort) controller.current = null
      setStreaming(null)
      setReplacing(undefined)
    }
    reply.createdAt = new Date().toISOString()
    setMessages(list => [...list, reply])
    try { await notebook.saveMessage(reply); changed?.() }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save the answer.') }
  }

  async function ask(question: string) {
    const text = question.trim()
    if (!text || streaming !== null) return
    setError('')
    try {
      const current = await ensureConversation(text)
      const first = !messages.length
      const message: Message = { id: newId(), conversationId: current.id, role: 'user', content: text,
        attachedPassageIds: first ? passages.map(passage => passage.id) : [], createdAt: new Date().toISOString() }
      await notebook.saveMessage(message)
      setMessages(list => [...list, message])
      setInput('')
      changed?.()
      await answer([...shown, message], current)
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not send the question.') }
  }

  function retry(reply: Message) {
    if (!conversation || streaming !== null) return
    const index = shown.findIndex(message => message.id === reply.id)
    void answer(shown.slice(0, index), conversation, reply.id)
  }

  function suggest(suggestion: typeof suggestions[number]) {
    if (!suggestion.fill) return void ask(suggestion.prompt)
    setInput(suggestion.prompt)
    requestAnimationFrame(() => {
      const box = inputRef.current
      if (!box) return
      box.focus()
      const cursor = suggestion.prompt.indexOf('""') + 1
      box.setSelectionRange(cursor, cursor)
    })
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    void ask(input)
  }

  const title = conversation?.title ?? 'Ask about ' + book.book.title
  const ready = status?.available && !status.locked
  const answering = streaming !== null

  const thread = <div className="flex flex-col gap-5" style={pageRoot ? { paddingBottom: barHeight + 16 } : undefined}>
    {passages.map(passage => <figure key={passage.id} className="grid gap-1">
      <blockquote className="preserve-lines border-l-2 border-primary/40 pl-3 font-serif text-[1.05rem] leading-relaxed">{passage.correctedText}</blockquote>
      {reference(passage) && <figcaption className="pl-3.5 text-xs text-muted-foreground">{reference(passage)}</figcaption>}
    </figure>)}
    {notes.map(note => <div key={note.id} className="grid gap-1 rounded-md border p-3">
      <span className="text-xs font-medium text-muted-foreground">Your note</span>
      <p className="preserve-lines text-sm">{note.content}</p>
    </div>)}
    {loadError && <p role="alert" className="text-sm text-destructive">{loadError}</p>}
    {!loaded && !loadError && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner /> Opening…</p>}
    {listed.map(message => message.role === 'user'
      ? <p key={message.id} className="preserve-lines max-w-[85%] self-end rounded-lg bg-muted px-3 py-2 text-sm">{message.content}</p>
      : <Reply key={message.id} message={message} last={message.id === lastId} busy={answering} retry={() => retry(message)} />)}
    {answering && <div aria-live="polite" className="text-[0.95rem]">
      {streaming ? <Markdown text={streaming} /> : <p className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner /> Thinking…</p>}
    </div>}
    {loaded && ready && !shown.length && !answering && passages.length > 0 && <div className="flex flex-wrap gap-2" aria-label="Suggested questions">
      {suggestions.map(suggestion => <Button key={suggestion.label} variant="outline" size="sm" onClick={() => suggest(suggestion)}>{suggestion.label}</Button>)}
    </div>}
    {loaded && !shown.length && !answering && !passages.length && !notes.length && <p className="text-sm text-muted-foreground">
      Ask anything about {book.book.title}. Without a passage, answers come from the model's general knowledge of the book.
    </p>}
    <div ref={endRef} style={{ scrollMarginBottom: pageRoot ? barHeight + 16 : 0 }} />
  </div>

  const composer = <div className="grid w-full gap-2">
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {!status ? <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner /> Connecting…</p>
    : !status.available ? <Alert><AlertTitle>The companion isn't set up</AlertTitle><AlertDescription>{status.message}</AlertDescription></Alert>
    : status.locked ? <Unlock unlocked={setStatus} />
    : <form className="flex items-end gap-2" onSubmit={submit}>
      <Textarea ref={inputRef} aria-label="Your question" rows={1} placeholder="Ask a question" value={input} maxLength={8000}
        className="max-h-40 min-h-10 flex-1 resize-none" disabled={!loaded}
        onChange={event => setInput(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.shiftKey && !phone && !event.nativeEvent.isComposing) {
            event.preventDefault()
            void ask(input)
          }
        }} />
      {answering
        ? <Button size="icon" variant="outline" aria-label="Stop" onClick={() => controller.current?.abort()}><Square /></Button>
        : <Button type="submit" size="icon" aria-label="Send" disabled={!input.trim() || !loaded}><ArrowUp /></Button>}
    </form>}
  </div>

  if (pageRoot) return createPortal(<section className="flex min-h-[calc(100dvh-7rem)] flex-col gap-4" aria-label={title}>
    <div className="sticky top-0 z-10 -mx-4 -mt-[max(1.65rem,env(safe-area-inset-top))] grid grid-cols-[3rem_minmax(0,1fr)_3rem] items-center gap-2 border-b bg-background px-4 pt-[max(.5rem,env(safe-area-inset-top))] pb-2">
      <Button variant="ghost" size="icon" className="-ml-2" aria-label="Close" onClick={close}><XIcon /></Button>
      <h1 className="truncate text-center font-serif text-lg font-normal leading-tight">{title}</h1>
    </div>
    {thread}
    <div ref={barRef} className="fixed inset-x-0 z-10 border-t bg-background/95 px-4 pt-3 backdrop-blur"
      style={{ bottom: visible?.below ?? 0, paddingBottom: visible?.below ? 12 : 'max(12px, env(safe-area-inset-bottom))' }}>{composer}</div>
  </section>, pageRoot)
  return <Modal drawer="always" title={title} description={conversation ? book.book.title : undefined} close={close} footer={composer}>
    {thread}
  </Modal>
}

function Reply({ message, last, busy, retry }: { message: Message; last: boolean; busy: boolean; retry: () => void }) {
  async function copy() {
    try { await navigator.clipboard.writeText(message.content); toast.success('Copied') }
    catch { toast.error('Could not copy to the clipboard.') }
  }
  const usage = message.usage
  return <div className="grid gap-2 text-[0.95rem]">
    {message.content && <Markdown text={message.content} />}
    {message.error && <p role="alert" className="text-sm text-destructive">{message.error}</p>}
    {message.stopped && <p className="text-xs text-muted-foreground">Stopped</p>}
    <div className="-ml-2 flex items-center gap-1 text-xs text-muted-foreground">
      {message.content && <Button variant="ghost" size="icon-sm" aria-label="Copy answer" onClick={() => void copy()}><Copy /></Button>}
      {last && <Button variant="ghost" size="icon-sm" aria-label="Answer again" disabled={busy} onClick={retry}><RotateCcw /></Button>}
      {message.model && <Tooltip>
        <TooltipTrigger asChild><span tabIndex={0} className="ml-1 cursor-default">{tierLabels[message.modelTier ?? 'standard']}</span></TooltipTrigger>
        <TooltipContent>
          {message.model}
          {usage && ` · ${usage.inputTokens ?? 0} in, ${usage.outputTokens ?? 0} out · about $${(usage.costUsd ?? 0).toFixed(4)}`}
        </TooltipContent>
      </Tooltip>}
    </div>
  </div>
}

// Other devices enter the server's access code once; the server then remembers this browser with a cookie.
function Unlock({ unlocked }: { unlocked: (status: CompanionStatus) => void }) {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true); setError('')
    try { unlocked(await unlockCompanion(code)) }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not unlock.') }
    finally { setBusy(false) }
  }
  return <form className="grid gap-2" onSubmit={event => void submit(event)}>
    <FormField label="Access code">
      {id => <>
        <div className="flex gap-2">
          <Input id={id} type="password" autoComplete="off" value={code} aria-invalid={!!error || undefined} onChange={event => setCode(event.target.value)} />
          <Button type="submit" disabled={!code || busy}>{busy ? <Spinner /> : <KeyRound />} Unlock</Button>
        </div>
        <FieldDescription>Enter the code set as FOLIO_ACCESS_TOKEN on the computer running Folio. This device remembers it.</FieldDescription>
        {error && <FieldError>{error}</FieldError>}
      </>}
    </FormField>
  </form>
}

// The saved thread as turns for the model: failed and empty replies are left out, and back-to-back questions
// (after a failed reply) are joined so turns alternate.
function turns(thread: Message[]): ChatTurn[] {
  const result: ChatTurn[] = []
  for (const message of thread) {
    if (message.role === 'assistant' && (message.error || !message.content.trim())) continue
    const previous = result.at(-1)
    if (previous?.role === message.role) previous.content += '\n\n' + message.content
    else result.push({ role: message.role, content: message.content })
  }
  return result
}

