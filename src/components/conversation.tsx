// A conversation with the reading companion about one book, optionally starting from passages or notes.
// The whole thread is saved in the Notebook; only the recent part is sent with each question.
import { ArrowUp, Copy, KeyRound, MessagesSquare, Plus, RotateCcw, Square, XIcon } from 'lucide-react'
import { Fragment, useEffect, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { toast } from 'sonner'
import { decode, firstImage, fullCrop, render, renderForOcr, storedEdge } from '@/capture/image'
import { combine, likelyNoise, OcrCancelledError, recognize, type OcrProgress, type OcrResult } from '@/capture/ocr'
import { companionStatus, streamChat, unlockCompanion, CompanionError } from '@/ai/client'
import type { ChatRequest, ChatTurn, CompanionStatus, ContextItem, ModelTier } from '@/ai/types'
import type { Entry } from '@/library'
import { newId } from '@/lib/id'
import { cn } from '@/lib/utils'
import type { NotebookRepository } from '@/notebook'
import { deriveTitle } from '@/notebook/repository'
import type { Conversation as ConversationRecord, Message as ChatMessage, NotebookEntry, Passage } from '@/notebook/types'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { FieldDescription, FieldError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { Spinner } from '@/components/ui/spinner'
import { InputGroupTextarea } from '@/components/ui/input-group'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { FormField, Modal, usePhone, usePhonePage } from './common'
import { PhotoInput, type PhotoSource } from './capture'
import { Conversation, ConversationContent, ConversationEmptyState, ConversationScrollButton } from './ai-elements/conversation'
import { Message, MessageAction, MessageActions, MessageContent, MessageResponse } from './ai-elements/message'
import { PromptInput, PromptInputBody, PromptInputButton, PromptInputFooter, PromptInputHeader, PromptInputSubmit, PromptInputTextarea, PromptInputTools } from './ai-elements/prompt-input'
import { Reasoning, ReasoningContent, ReasoningTrigger } from './ai-elements/reasoning'
import { Suggestion, Suggestions } from './ai-elements/suggestion'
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
  const [conversation, setConversation] = useState<ConversationRecord>()
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [passages, setPassages] = useState<Passage[]>([])
  const [notes, setNotes] = useState<NotebookEntry[]>([])
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [status, setStatus] = useState<CompanionStatus>()
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState<string | null>(null)
  // The model's reasoning summary while it answers, and kept for replies given while this is open.
  const [thinking, setThinking] = useState('')
  const [reasonings, setReasonings] = useState(new Map<string, string>())
  // The reply being answered again, hidden while its replacement streams.
  const [replacing, setReplacing] = useState<string>()
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  // A photo added to the next question. Its text is read on this device; only the text is sent.
  const [attachment, setAttachment] = useState<Attachment | null>(null)
  const reader = useRef<AbortController | null>(null)
  const pickerRef = useRef<HTMLInputElement>(null)
  const controller = useRef<AbortController | null>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const phone = usePhone()
  const { root: pageRoot, visible } = usePhonePage(close)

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

  // Stops an answer or a reading in progress when the conversation closes.
  useEffect(() => () => { controller.current?.abort(); reader.current?.abort() }, [])
  useEffect(() => () => { if (attachment?.thumbnail) URL.revokeObjectURL(attachment.thumbnail) }, [attachment?.thumbnail])

  async function attach({ file, method }: PhotoSource) {
    reader.current?.abort()
    const abort = new AbortController()
    reader.current = abort
    setError('')
    try {
      const bitmap = await decode(file)
      const preview = await render(bitmap, { rotation: 0, crop: fullCrop, maxEdge: 400, quality: 0.8 })
      if (abort.signal.aborted) return
      setAttachment({ bitmap, method, thumbnail: URL.createObjectURL(preview.blob), text: '', progress: { stage: 'loading', progress: 0 } })
      const prepared = await renderForOcr(bitmap, 0, fullCrop)
      const result = await recognize(prepared.blob, { signal: abort.signal,
        onProgress: progress => setAttachment(current => current && { ...current, progress }) })
      // Stray marks from the page edge or gutter are left out.
      const text = combine(result.paragraphs.filter(paragraph => !likelyNoise(paragraph)))
      setAttachment(current => current && { ...current, text, result, progress: null })
      if (!text) setError("Couldn't find text in this photo. Type the passage into the box, or try another photo.")
    } catch (cause) {
      if (cause instanceof OcrCancelledError || abort.signal.aborted) return
      setAttachment(current => current && { ...current, progress: null })
      setError(cause instanceof Error ? cause.message : 'Could not read the photo.')
    } finally {
      if (reader.current === abort) reader.current = null
    }
  }

  function removeAttachment() {
    reader.current?.abort()
    setAttachment(null)
    setError('')
  }

  // Saves the attached photo and its corrected text as a passage of this book.
  async function savePassage(current: Attachment) {
    const stored = await render(current.bitmap, { rotation: 0, crop: fullCrop, maxEdge: storedEdge })
    const asset = await notebook.saveAsset(book.id, stored.blob, stored)
    try {
      return await notebook.createPassage({ bookId: book.id, correctedText: current.text.trim(), captureMethod: current.method, assetId: asset.id,
        originalOcrText: current.result?.text || undefined, recognition: current.result && { engine: 'tesseract', language: current.result.language,
          confidence: current.result.confidence, durationMs: current.result.durationMs } })
    } catch (cause) {
      void notebook.discardAsset(asset.id).catch(() => undefined)
      throw cause
    }
  }

  // Older replies that were answered again are kept in the Notebook but not shown or sent.
  const shown = messages.filter(message => !messages.some(other => other.replaces === message.id))
  const listed = replacing ? shown.filter(message => message.id !== replacing) : shown
  const lastId = shown.at(-1)?.id

  async function ensureConversation(question: string, quoted: Passage[]) {
    if (conversation) {
      const passageIds = quoted.map(passage => passage.id)
      if (passageIds.every(id => conversation.passageIds.includes(id))) return conversation
      const updated = await notebook.updateConversation(conversation.id, { passageIds })
      setConversation(updated)
      return updated
    }
    const { conversation: created } = await notebook.createConversation({
      bookId: book.id, title: deriveTitle(question), passageIds: quoted.map(passage => passage.id),
      contextEntryIds: notes.map(note => note.id), readingAngleEnabled: false, libraryContextEnabled: false,
    })
    setConversation(created)
    return created
  }

  function requestFor(thread: ChatMessage[], current: ConversationRecord, tier: ModelTier, quoted: Passage[]): ChatRequest {
    const context: ContextItem[] = [
      ...quoted.map(passage => ({ kind: 'passage' as const, text: passage.correctedText, pageNumber: passage.pageNumber, chapter: passage.chapter })),
      ...notes.map(note => ({ kind: 'note' as const, text: note.content, pageNumber: note.pageNumber, chapter: note.chapter })),
    ]
    return {
      tier, feature: 'conversation', bookId: book.id, conversationId: current.id,
      book: { title: book.book.title, authors: book.book.authors, publicationYear: book.book.publication_year ?? undefined, description: book.book.description ?? undefined },
      context, messages: turns(thread),
    }
  }

  // Asks for an answer to the last question in `thread`. `replaces` is the reply being answered again.
  async function answer(thread: ChatMessage[], current: ConversationRecord, replaces?: string, quoted = passages) {
    const tier: ModelTier = 'standard'
    const abort = new AbortController()
    controller.current = abort
    let text = ''
    let thought = ''
    setStreaming(''); setThinking(''); setError(''); setReplacing(replaces)
    const reply: ChatMessage = { id: newId(), conversationId: current.id, role: 'assistant', content: '', attachedPassageIds: [], modelTier: tier, replaces, createdAt: '' }
    try {
      const done = await streamChat(requestFor(thread, current, tier, quoted), piece => { text += piece; setStreaming(text) }, abort.signal,
        piece => { thought += piece; setThinking(thought) })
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
    if (thought) setReasonings(map => new Map(map).set(reply.id, thought))
    setMessages(list => [...list, reply])
    try { await notebook.saveMessage(reply); changed?.() }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save the answer.') }
  }

  async function ask(question: string) {
    const text = question.trim()
    if (!text || streaming !== null || sending || attachment?.progress) return
    setError(''); setSending(true)
    let quoted = passages
    try {
      const added = attachment?.text.trim() ? await savePassage(attachment) : undefined
      if (added) {
        quoted = [...passages, added]
        setPassages(quoted)
        setAttachment(null)
      }
      const current = await ensureConversation(text, quoted)
      // The first question carries the passages the conversation started with; later ones, any photo added to them.
      const attached = !messages.length ? quoted.map(passage => passage.id) : added ? [added.id] : []
      const message: ChatMessage = { id: newId(), conversationId: current.id, role: 'user', content: text,
        attachedPassageIds: attached, createdAt: new Date().toISOString() }
      await notebook.saveMessage(message)
      setMessages(list => [...list, message])
      setInput('')
      changed?.()
      setSending(false)
      await answer([...shown, message], current, undefined, quoted)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not send the question.')
    } finally { setSending(false) }
  }

  function retry(reply: ChatMessage) {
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

  function stop() { controller.current?.abort() }

  const title = conversation?.title ?? 'Ask about ' + book.book.title
  const ready = status?.available && !status.locked
  const inMessages = new Set(shown.flatMap(message => message.attachedPassageIds))
  const answering = streaming !== null
  const canSend = loaded && !sending && !attachment?.progress && Boolean(input.trim())
  const showSuggestions = loaded && ready && !answering
    && ((!shown.length && passages.length > 0) || Boolean(attachment?.text.trim() && !attachment.progress))

  // In the drawer, the negative margins cancel the drawer body's padding so the thread meets the question box.
  const thread = <Conversation className={pageRoot ? 'min-h-0' : '-mx-6 -mb-6 min-h-0'}>
    <ConversationContent className={cn('gap-6', pageRoot ? 'px-4 pt-4 pb-2' : 'px-6 pt-2 pb-2')}>
      {passages.filter(passage => !inMessages.has(passage.id)).map(passage => <Quote key={passage.id} passage={passage} />)}
      {notes.map(note => <Message key={note.id} from="user">
        <MessageContent><span className="text-xs text-muted-foreground">Your note</span><p className="preserve-lines">{note.content}</p></MessageContent>
      </Message>)}
      {loadError && <p role="alert" className="text-sm text-destructive">{loadError}</p>}
      {!loaded && !loadError && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner /> Opening…</p>}
      {loaded && !shown.length && !answering && !passages.length && !notes.length && <ConversationEmptyState icon={<MessagesSquare className="size-8" />}
        title={'Ask about ' + book.book.title} description="Without a passage, answers come from the model's general knowledge of the book." />}
      {listed.map(message => message.role === 'user'
        ? <Fragment key={message.id}>
          {message.attachedPassageIds.flatMap(id => passages.find(passage => passage.id === id) ?? []).map(passage => <Quote key={passage.id} passage={passage} />)}
          <Message from="user"><MessageContent className="preserve-lines">{message.content}</MessageContent></Message>
        </Fragment>
        : <Reply key={message.id} message={message} reasoning={reasonings.get(message.id)} last={message.id === lastId} busy={answering} retry={() => retry(message)} />)}
      {answering && <Message from="assistant" aria-live="polite">
        <MessageContent>
          {(thinking || !streaming) && <Reasoning isStreaming={!streaming}>
            <ReasoningTrigger />
            {thinking && <ReasoningContent>{thinking}</ReasoningContent>}
          </Reasoning>}
          {streaming && <MessageResponse skipHtml mode="streaming">{streaming}</MessageResponse>}
        </MessageContent>
      </Message>}
    </ConversationContent>
    <ConversationScrollButton />
  </Conversation>

  const composer = <div className="grid w-full gap-2">
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {showSuggestions && <Suggestions aria-label="Suggested questions">
      {suggestions.map(item => <Suggestion key={item.label} suggestion={item.label} onClick={() => suggest(item)} />)}
    </Suggestions>}
    {!status ? <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner /> Connecting…</p>
    : !status.available ? <Alert><AlertTitle>The companion isn't set up</AlertTitle><AlertDescription>{status.message}</AlertDescription></Alert>
    : status.locked ? <Unlock unlocked={setStatus} />
    : <PromptInput onSubmit={() => { if (answering) stop(); else void ask(input) }}>
      <PhotoInput inputRef={pickerRef} choose={source => void attach(source)} />
      {attachment && <PromptInputHeader className="items-start gap-3 px-3 pt-3">
        <div className="relative shrink-0">
          <img src={attachment.thumbnail} alt="Photo of the passage" className="h-14 w-11 rounded-md border object-cover" />
          <Button variant="secondary" size="icon-xs" className="absolute -top-2 -right-2 rounded-full shadow-sm" aria-label="Remove photo"
            disabled={sending} onClick={removeAttachment}><XIcon /></Button>
        </div>
        {attachment.progress
          ? <div className="grid flex-1 gap-1.5 pt-2" role="status">
            <span className="text-xs text-muted-foreground">{attachment.progress.stage === 'loading' ? 'Preparing the text reader…' : 'Reading text…'} {Math.round(attachment.progress.progress * 100)}%</span>
            <Progress value={attachment.progress.progress * 100} aria-label="Reading text" />
          </div>
          : <InputGroupTextarea aria-label="Passage from the photo" placeholder="The author's words" value={attachment.text} maxLength={20000}
            className="max-h-32 min-h-14 flex-1 p-0 font-serif placeholder:font-sans" disabled={sending}
            onChange={event => setAttachment(current => current && { ...current, text: event.target.value })} />}
      </PromptInputHeader>}
      <PromptInputBody>
        <PromptInputTextarea ref={inputRef} aria-label="Your question" placeholder="Ask a question" value={input} maxLength={8000}
          className="min-h-12" disabled={!loaded}
          onChange={event => setInput(event.target.value)}
          onPaste={event => {
            const image = firstImage(event.clipboardData.files)
            if (!image) return
            event.preventDefault()
            void attach({ file: image, method: 'paste-image' })
          }}
          // On phones Return adds a new line, and the send button sends.
          onKeyDownCapture={event => { if (phone && event.key === 'Enter') event.stopPropagation() }} />
      </PromptInputBody>
      <PromptInputFooter className="px-2 pb-2">
        <PromptInputTools>
          <PromptInputButton aria-label="Add a photo" disabled={!loaded || sending || answering} onClick={() => pickerRef.current?.click()}>
            <Plus />
          </PromptInputButton>
        </PromptInputTools>
        <PromptInputSubmit aria-label={answering ? 'Stop' : 'Send'} disabled={!answering && !canSend}>
          {answering ? <Square /> : sending ? <Spinner /> : <ArrowUp />}
        </PromptInputSubmit>
      </PromptInputFooter>
    </PromptInput>}
  </div>

  if (pageRoot) return createPortal(<section aria-label={title} className="fixed inset-x-0 z-20 flex flex-col bg-background"
    style={{ top: visible ? window.innerHeight - visible.height - visible.below : 0, height: visible?.height ?? '100dvh' }}>
    <div className="grid shrink-0 grid-cols-[3rem_minmax(0,1fr)_3rem] items-center gap-2 border-b px-4 pt-[max(.5rem,env(safe-area-inset-top))] pb-2">
      <Button variant="ghost" size="icon" className="-ml-2" aria-label="Close" onClick={close}><XIcon /></Button>
      <h1 className="truncate text-center font-serif text-lg font-normal leading-tight">{title}</h1>
    </div>
    {thread}
    <div className="shrink-0 px-4" style={{ paddingBottom: visible?.below ? 12 : 'max(12px, env(safe-area-inset-bottom))' }}>{composer}</div>
  </section>, pageRoot)
  return <Modal drawer="always" title={title} description={conversation ? book.book.title : undefined} close={close} footer={composer} footerClassName="border-t-0 pt-0">
    {thread}
  </Modal>
}

type Attachment = {
  bitmap: ImageBitmap; method: PhotoSource['method']; thumbnail: string; text: string
  result?: OcrResult; progress: OcrProgress | null
}

// The author's words, quoted in serif as everywhere in the Notebook.
function Quote({ passage }: { passage: Passage }) {
  return <figure className="grid gap-1">
    <blockquote className="preserve-lines border-l-2 border-primary/40 pl-3 font-serif text-[1.05rem] leading-relaxed">{passage.correctedText}</blockquote>
    {reference(passage) && <figcaption className="pl-3.5 text-xs text-muted-foreground">{reference(passage)}</figcaption>}
  </figure>
}

function Reply({ message, reasoning, last, busy, retry }: { message: ChatMessage; reasoning?: string; last: boolean; busy: boolean; retry: () => void }) {
  async function copy() {
    try { await navigator.clipboard.writeText(message.content); toast.success('Copied') }
    catch { toast.error('Could not copy to the clipboard.') }
  }
  const usage = message.usage
  const details = message.model && [message.model, usage && `${usage.inputTokens ?? 0} in, ${usage.outputTokens ?? 0} out`,
    usage && 'about $' + (usage.costUsd ?? 0).toFixed(4)].filter(Boolean).join(' · ')
  return <Message from="assistant">
    <MessageContent>
      {reasoning && <Reasoning defaultOpen={false}><ReasoningTrigger /><ReasoningContent>{reasoning}</ReasoningContent></Reasoning>}
      {message.content && <MessageResponse skipHtml>{message.content}</MessageResponse>}
      {message.error && <p role="alert" className="text-destructive">{message.error}</p>}
      {message.stopped && <p className="text-xs text-muted-foreground">Stopped</p>}
    </MessageContent>
    <MessageActions className="-ml-2 text-xs text-muted-foreground">
      {message.content && <MessageAction tooltip="Copy" onClick={() => void copy()}><Copy /></MessageAction>}
      {last && <MessageAction tooltip="Answer again" disabled={busy} onClick={retry}><RotateCcw /></MessageAction>}
      {details && <Tooltip>
        <TooltipTrigger asChild><span tabIndex={0} className="ml-1 cursor-default">{tierLabels[message.modelTier ?? 'standard']}</span></TooltipTrigger>
        <TooltipContent>{details}</TooltipContent>
      </Tooltip>}
    </MessageActions>
  </Message>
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
function turns(thread: ChatMessage[]): ChatTurn[] {
  const result: ChatTurn[] = []
  for (const message of thread) {
    if (message.role === 'assistant' && (message.error || !message.content.trim())) continue
    const previous = result.at(-1)
    if (previous?.role === message.role) previous.content += '\n\n' + message.content
    else result.push({ role: message.role, content: message.content })
  }
  return result
}

