// A conversation with the reading companion about one book.
// The whole thread is saved in the Notebook; only the recent part is sent with each question.
import { ArrowUp, Copy, KeyRound, MessageCircle, MoreHorizontal, PenLine, Plus, RotateCcw, Settings2, XIcon } from 'lucide-react'
import { Fragment, useEffect, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
// Streamdown's keyframes for words fading in as an answer streams.
import 'streamdown/styles.css'
import { toast } from 'sonner'
import { decode, firstImage, fullCrop, render, renderForOcr, storedEdge } from '@/capture/image'
import { combine, likelyNoise, OcrCancelledError, recognize, type OcrProgress, type OcrResult } from '@/capture/ocr'
import { companionStatus, streamChat, unlockCompanion, CompanionError } from '@/ai/client'
import type { ChatRequest, ChatTurn, CompanionStatus, ContextItem, LibraryBook, ModelTier } from '@/ai/types'
import type { Entry } from '@/library'
import { useLibrary } from '@/library-context'
import { newId } from '@/lib/id'
import { cn } from '@/lib/utils'
import type { NotebookRepository } from '@/notebook'
import { deriveTitle } from '@/notebook/repository'
import type { Conversation as ConversationRecord, Message as ChatMessage, Passage, ReadingAngle } from '@/notebook/types'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { BlankState, FormField, Modal, useHeight, usePhone, usePhonePage } from './common'
import { EntryDialog, PhotoInput, type PhotoSource } from './capture'
import { Conversation, ConversationContent, ConversationScrollButton } from './ai-elements/conversation'
import { Message, MessageAction, MessageActions, MessageContent, MessageResponse } from './ai-elements/message'
import { PromptInput, PromptInputBody, PromptInputButton, PromptInputFooter, PromptInputHeader, PromptInputSubmit, PromptInputTextarea, PromptInputTools } from './ai-elements/prompt-input'
import { Shimmer } from './ai-elements/shimmer'
import { Suggestion } from './ai-elements/suggestion'
import { reference } from './notebook'

// Answers read as plain sans-serif text at the conversation's size. Headings, quotes and code follow shadcn's typography,
// scaled to the 14px body: semibold and tight headings in the same sans-serif, so a heading never turns into Folio's serif page titles.
export const answerType = cn('font-sans text-sm leading-6',
  '[&_:is(h1,h2,h3,h4,h5,h6)]:mt-5 [&_:is(h1,h2,h3,h4,h5,h6)]:mb-2 [&_:is(h1,h2,h3,h4,h5,h6)]:font-sans [&_:is(h1,h2,h3,h4,h5,h6)]:font-semibold [&_:is(h1,h2,h3,h4,h5,h6)]:tracking-tight',
  '[&_h1]:text-xl [&_h1]:font-bold [&_h2]:text-lg [&_h3]:text-base [&_:is(h4,h5,h6)]:text-sm',
  '[&_blockquote]:border-s-0 [&_blockquote]:ps-0',
  '[&_:not(pre)>code]:rounded [&_:not(pre)>code]:bg-muted [&_:not(pre)>code]:px-[0.3rem] [&_:not(pre)>code]:py-[0.2rem] [&_:not(pre)>code]:font-mono [&_:not(pre)>code]:text-[0.8125rem] [&_:not(pre)>code]:font-semibold')

// Questions offered under a passage sent without one. `fill` puts the question in the box for the reader to finish.
const suggestions: { label: string; prompt: string; fill?: true }[] = [
  { label: 'Explain', prompt: 'Explain this passage.' },
  { label: 'Simplify', prompt: 'Say this passage again in simpler words.' },
  { label: 'Define', prompt: 'Define "" as it is used here.', fill: true },
  { label: 'Challenge', prompt: 'What are the strongest objections to this argument?' },
]
const tierLabels: Record<ModelTier, string> = { standard: 'Standard' }

export function ConversationView({ notebook, book, close, changed }: {
  notebook: NotebookRepository; book: Entry
  close: () => void
  // Called after the conversation is created or a message is saved, so the Notebook can refresh.
  changed?: () => void
}) {
  const [conversation, setConversation] = useState<ConversationRecord>()
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [passages, setPassages] = useState<Passage[]>([])
  // Highlights the reader chose to include as context, and the passages they quote.
  const [angle, setAngle] = useState<ReadingAngle>()
  const [libraryOn, setLibraryOn] = useState(false)
  const [contextOpen, setContextOpen] = useState(false)
  const library = useLibrary()
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [status, setStatus] = useState<CompanionStatus>()
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState<string | null>(null)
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
  const [composerRef, composerHeight] = useHeight(80)

  // Text selected in the thread, with where to show its Add note button, and the text being added to the Notebook.
  const area = useRef<HTMLDivElement>(null)
  const [selected, setSelected] = useState<{ text: string; top: number; left: number } | null>(null)
  const [noting, setNoting] = useState<string>()
  useEffect(() => {
    // Add shows once the selection is made: after the mouse button or finger lifts, not while dragging.
    let selecting = false
    const start = (event: Event) => {
      if (event instanceof PointerEvent && event.pointerType === 'touch') return
      // Pressing Add note itself is not a new selection.
      if (event.target instanceof Element && event.target.closest('[data-add-selection]')) return
      selecting = true
      setSelected(null)
    }
    const finish = () => { if (!selecting) return; selecting = false; requestAnimationFrame(update) }
    const changed = () => { if (selecting) setSelected(null); else update() }
    // The thread is read on each change: the drawer renders it after this effect first runs.
    function update() {
      const box = area.current
      const selection = document.getSelection()
      const range = selection && !selection.isCollapsed && selection.rangeCount ? selection.getRangeAt(0) : undefined
      const node = range?.commonAncestorContainer
      const element = node && (node instanceof Element ? node : node.parentElement)
      const text = selection?.toString().trim()
      if (!box || !range || !text || !element?.closest('[data-selectable-thread]') || !box.contains(element)) return setSelected(null)
      const rect = range.getBoundingClientRect()
      const outer = box.getBoundingClientRect()
      // The popover points at the top of the selection, or its bottom on phones, where the system's own menu sits above.
      const top = (phone ? rect.bottom : rect.top) - outer.top
      const left = Math.min(Math.max(rect.left + rect.width / 2 - outer.left, 0), outer.width)
      setSelected({ text, top: Math.max(top, 0), left })
    }
    const listeners: [string, EventListener, boolean?][] = [['selectionchange', changed], ['pointerdown', start], ['pointerup', finish],
      ['touchstart', start], ['touchend', finish], ['touchcancel', finish],
      // Scrolling the thread moves the selection, so the button follows it.
      ['scroll', changed, true]]
    for (const [name, listener, capture] of listeners) document.addEventListener(name, listener, capture)
    return () => { for (const [name, listener, capture] of listeners) document.removeEventListener(name, listener, capture) }
  }, [phone])

  function addSelection() {
    if (!selected) return
    setNoting(selected.text)
    setSelected(null)
    document.getSelection()?.removeAllRanges()
  }

  useEffect(() => {
    let current = true
    void (async () => {
      try {
        // A book has one conversation.
        const found = await notebook.bookConversation(book.id)
        const passageIds = found?.passageIds ?? []
        const [thread, quoted, readingAngle] = await Promise.all([
          found ? notebook.listMessages(found.id) : Promise.resolve([]),
          notebook.getPassages(passageIds),
          notebook.getReadingAngle(book.id),
        ])
        if (!current) return
        setConversation(found)
        setMessages(thread)
        setPassages(passageIds.flatMap(id => quoted.find(passage => passage.id === id) ?? []))
        setAngle(readingAngle)
        setLibraryOn(found?.libraryContextEnabled ?? false)
        setLoaded(true)
      } catch (cause) {
        if (current) setLoadError(cause instanceof Error ? cause.message : 'Could not open the conversation.')
      }
    })()
    void companionStatus().then(next => { if (current) setStatus(next) })
    return () => { current = false }
  }, [notebook, book.id])

  // Saves the choices made in the Context sheet: the book's reading angle and library context.
  async function applyContext(next: ContextChoice) {
    const text = next.angleText.trim()
    if (text !== (angle?.text ?? '') || (text && !angle?.enabled))
      setAngle(await notebook.saveReadingAngle({ bookId: book.id, text, enabled: Boolean(text) }))
    setLibraryOn(next.libraryOn)
    if (conversation) setConversation(await notebook.updateConversation(conversation.id, {
      libraryContextEnabled: next.libraryOn, readingAngleEnabled: Boolean(text),
    }))
  }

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
      // The read text goes into the question box, after anything already typed, for correcting there.
      if (text) setInput(current => current.trim() ? current.trimEnd() + '\n\n' + text : text)
      else setError("Couldn't find text in this photo. Type the passage into the box, or try another photo.")
    } catch (cause) {
      if (cause instanceof OcrCancelledError || abort.signal.aborted) return
      setAttachment(current => current && { ...current, progress: null })
      setError(cause instanceof Error ? cause.message : 'Could not read the photo.')
    } finally {
      if (reader.current === abort) reader.current = null
    }
  }

  // Removes the photo, and its read text from the question box while that text is still unchanged there.
  function removeAttachment() {
    reader.current?.abort()
    const read = attachment?.text.trim()
    if (read) setInput(current => current.includes(read) ? current.replace(read, '').trim() : current)
    setAttachment(null)
    setError('')
  }

  // Saves the attached photo and its corrected text as a passage of this book.
  async function savePassage(current: Attachment, text: string) {
    const stored = await render(current.bitmap, { rotation: 0, crop: fullCrop, maxEdge: storedEdge })
    const asset = await notebook.saveAsset(book.id, stored.blob, stored)
    try {
      return await notebook.createPassage({ bookId: book.id, correctedText: text, captureMethod: current.method, assetId: asset.id,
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
  const inMessages = new Set(shown.flatMap(message => message.attachedPassageIds))
  const answering = streaming !== null

  async function ensureConversation(titleFrom: string, quoted: Passage[]) {
    if (conversation) {
      const passageIds = [...new Set([...conversation.passageIds, ...quoted.map(passage => passage.id)])]
      if (passageIds.length === conversation.passageIds.length) return conversation
      const updated = await notebook.updateConversation(conversation.id, { passageIds })
      setConversation(updated)
      return updated
    }
    const { conversation: created } = await notebook.createConversation({
      bookId: book.id, title: deriveTitle(titleFrom), passageIds: quoted.map(passage => passage.id),
      readingAngleEnabled: angleInUse, libraryContextEnabled: libraryOn,
    })
    setConversation(created)
    return created
  }

  function requestFor(thread: ChatMessage[], current: ConversationRecord, tier: ModelTier, quoted: Passage[]): ChatRequest {
    const asPassage = (passage: Passage): ContextItem => ({ kind: 'passage', text: passage.correctedText, pageNumber: passage.pageNumber, chapter: passage.chapter })
    const context = quoted.map(asPassage)
    return {
      tier, feature: 'conversation', bookId: book.id, conversationId: current.id,
      book: { title: book.book.title, authors: book.book.authors, publicationYear: book.book.publication_year ?? undefined, description: book.book.description ?? undefined },
      context, messages: turns(thread),
      ...(angleInUse && angle && { angle: angle.text }),
      ...(libraryOn && { library: libraryBooks(library, book.id) }),
    }
  }

  // Asks for an answer to the last question in `thread`. `replaces` is the reply being answered again.
  async function answer(thread: ChatMessage[], current: ConversationRecord, replaces?: string, quoted = passages) {
    const tier: ModelTier = 'standard'
    const abort = new AbortController()
    controller.current = abort
    let text = ''
    setStreaming(''); setError(''); setReplacing(replaces)
    const reply: ChatMessage = { id: newId(), conversationId: current.id, role: 'assistant', content: '', attachedPassageIds: [], modelTier: tier, replaces, createdAt: '' }
    try {
      const done = await streamChat(requestFor(thread, current, tier, quoted), piece => { text += piece; setStreaming(text) }, abort.signal)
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

  // Asks `question`, attaching every passage not yet attached to a question, and `added` if given.
  async function ask(question: string, added?: Passage) {
    const text = question.trim()
    if (!text || answering || (sending && !added)) return
    setError(''); setSending(true)
    const quoted = added ? [...passages, added] : passages
    try {
      const current = await ensureConversation(text, quoted)
      const attached = quoted.filter(passage => !inMessages.has(passage.id)).map(passage => passage.id)
      const message: ChatMessage = { id: newId(), conversationId: current.id, role: 'user', content: text,
        attachedPassageIds: attached, createdAt: new Date().toISOString() }
      await notebook.saveMessage(message)
      setMessages(list => [...list, message])
      changed?.()
      setSending(false)
      await answer([...shown, message], current, undefined, quoted)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not send the question.')
    } finally { setSending(false) }
  }

  // Sends what is in the question box. With a photo, its read text becomes a passage and anything typed around it
  // is the question; if the read text was corrected in the box, all of it is the passage. A passage sent without a
  // question is added to the conversation, and suggested questions appear under it.
  async function send() {
    const content = input.trim()
    if (!content || answering || sending || attachment?.progress) return
    if (!attachment) {
      setInput('')
      return void ask(content)
    }
    const read = attachment.text.trim()
    const at = read ? input.indexOf(read) : -1
    const passageText = at >= 0 ? read : content
    const question = at >= 0 ? (input.slice(0, at) + input.slice(at + read.length)).trim() : ''
    setError(''); setSending(true)
    try {
      const added = await savePassage(attachment, passageText)
      setPassages(list => [...list, added])
      setAttachment(null)
      setInput('')
      if (question) return void await ask(question, added)
      await ensureConversation(passageText, [...passages, added])
      changed?.()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the passage.')
    } finally { setSending(false) }
  }

  function retry(reply: ChatMessage) {
    if (!conversation || streaming !== null) return
    const index = shown.findIndex(message => message.id === reply.id)
    void answer(shown.slice(0, index), conversation, reply.id)
  }

  function suggest(item: typeof suggestions[number]) {
    if (!item.fill) return void ask(item.prompt)
    setInput(item.prompt)
    requestAnimationFrame(() => {
      const box = inputRef.current
      if (!box) return
      box.focus()
      const cursor = item.prompt.indexOf('""') + 1
      box.setSelectionRange(cursor, cursor)
    })
  }

  function stop() { controller.current?.abort() }

  // One conversation per book, so it is named for the book rather than its first question.
  const title = 'Ask about ' + book.book.title
  const ready = status?.available && !status.locked
  const angleInUse = Boolean(angle?.text.trim())
  const contextCount = (angleInUse ? 1 : 0) + (libraryOn ? 1 : 0)
  const pending = passages.filter(passage => !inMessages.has(passage.id))
  const canSend = loaded && !sending && !attachment?.progress && Boolean(input.trim())

  // The question box floats over the end of the thread, so text scrolls behind it and only the box covers it.
  // One spacing is used at the sides, between the last message and the box, and below the box.
  const space = pageRoot ? 16 : 24
  // The page's colour on phones, the drawer's on larger screens.
  const surface = pageRoot ? 'bg-background' : 'bg-popover'
  const thread = <Conversation className="min-h-0">
    {/* The drawer turns off text selection for dragging; Folio's drawers don't drag, and the thread's text is for keeping. */}
    <ConversationContent data-selectable-thread="" className={cn('min-h-full gap-6 select-text', pageRoot ? 'px-[18px] pt-4' : 'px-[26px] pt-2')} style={{ paddingBottom: composerHeight + space }}>
      {loadError && <p role="alert" className="text-sm text-destructive">{loadError}</p>}
      {!loaded && !loadError && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner /> Opening…</p>}
      {loaded && !shown.length && !answering && !passages.length && <BlankState className="flex-1" icon={<MessageCircle />}
        title={'Ask about ' + book.book.title} description="Without a passage, answers come from the model's general knowledge of the book." />}
      {listed.map(message => message.role === 'user'
        ? <Fragment key={message.id}>
          {message.attachedPassageIds.flatMap(id => passages.find(passage => passage.id === id) ?? []).map(passage => <Quote key={passage.id} passage={passage} />)}
          <Message from="user"><MessageContent className="preserve-lines">{message.content}</MessageContent></Message>
        </Fragment>
        : <Reply key={message.id} message={message} last={message.id === lastId} busy={answering} retry={() => retry(message)}
          add={setNoting} />)}
      {/* Passages not yet asked about: the starting passage, or one sent without a question. */}
      {pending.map(passage => <Quote key={passage.id} passage={passage} />)}
      {/* A wrapping row rather than the Suggestions scroller, so all four show at once. */}
      {pending.length > 0 && ready && !answering && !sending && <div role="group" aria-label="Suggested questions" className="flex flex-wrap gap-2">
        {suggestions.map(item => <Suggestion key={item.label} suggestion={item.label} onClick={() => suggest(item)} />)}
      </div>}
      {answering && <Message from="assistant" aria-live="polite">
        <MessageContent>
          {/* A shimmer until the first words arrive, then each word fades in with a caret at the end. */}
          {streaming ? <MessageResponse skipHtml className={answerType} mode="streaming" animated isAnimating caret="block">{streaming}</MessageResponse>
            : <Shimmer className="text-muted-foreground">Thinking…</Shimmer>}
        </MessageContent>
      </Message>}
    </ConversationContent>
    <ConversationScrollButton style={{ bottom: composerHeight + 8 }} />
  </Conversation>

  const composer = <div className="grid w-full gap-2">
    {error && <p role="alert" className="justify-self-start rounded-md bg-background px-2 py-1 text-sm text-destructive">{error}</p>}
    {!status ? <p role="status" className="flex items-center gap-2 justify-self-start rounded-md bg-background px-2 py-1 text-sm text-muted-foreground"><Spinner /> Connecting…</p>
    : !status.available ? <Alert><AlertTitle>The companion isn't set up</AlertTitle><AlertDescription>{status.message}</AlertDescription></Alert>
    : status.locked ? <div className="rounded-lg border bg-background p-3"><Unlock unlocked={setStatus} /></div>
    // The box sits on a backing of the surface colour, rounded at the top like the box and square at the bottom, so
    // text scrolling behind it doesn't show through the box's rounded bottom corners.
    : <div className={cn('rounded-t-lg', surface)}><PromptInput className={cn('rounded-lg', surface)} onSubmit={() => { if (answering) stop(); else void send() }}>
      <PhotoInput inputRef={pickerRef} choose={source => void attach(source)} />
      {attachment && <PromptInputHeader className="items-start gap-3 px-3 pt-3">
        <div className="relative shrink-0">
          <img src={attachment.thumbnail} alt="Photo of the passage" className="h-14 w-11 rounded-md border object-cover" />
          <Button variant="secondary" size="icon-xs" className="absolute -top-2 -right-2 rounded-full shadow-sm" aria-label="Remove photo"
            onClick={() => { if (!sending) removeAttachment() }}><XIcon /></Button>
        </div>
        {attachment.progress
          ? <div className="grid flex-1 gap-1.5 pt-2" role="status">
            <span className="text-xs text-muted-foreground">{attachment.progress.stage === 'loading' ? 'Preparing the text reader…' : 'Reading text…'} {Math.round(attachment.progress.progress * 100)}%</span>
            <Progress value={attachment.progress.progress * 100} aria-label="Reading text" />
          </div>
          : null}
      </PromptInputHeader>}
      <PromptInputBody>
        <PromptInputTextarea ref={inputRef} aria-label="Your question" placeholder="Ask a question" value={input} maxLength={8000}
          className="min-h-14 px-3.5 pt-3.5 pb-2 text-sm md:text-sm" readOnly={!loaded}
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
      <PromptInputFooter>
        <PromptInputTools>
          <PromptInputButton aria-label="Add a photo" onClick={() => pickerRef.current?.click()}><Plus /></PromptInputButton>
        </PromptInputTools>
        <div className="flex items-center gap-1">
          {/* Filled while a reading angle or library context is in use. */}
          <PromptInputButton aria-label={contextCount ? `Context (${contextCount} on)` : 'Context'} variant={contextCount ? 'secondary' : 'ghost'}
            onClick={() => setContextOpen(true)}><Settings2 /></PromptInputButton>
          {/* aria-disabled rather than disabled: a disabled control would fade the whole input group. */}
          <PromptInputSubmit aria-label={answering ? 'Stop' : 'Send'} status={answering ? 'streaming' : sending ? 'submitted' : undefined}
            aria-disabled={!answering && !canSend} className="aria-disabled:pointer-events-none aria-disabled:opacity-50">
            {/* An up arrow to send; while sending or answering the component shows its spinner or stop icon. */}
            {!answering && !sending ? <ArrowUp className="size-4" /> : undefined}
          </PromptInputSubmit>
        </div>
      </PromptInputFooter>
    </PromptInput></div>}
  </div>

  // The bottom space sits outside the scrolling area, so no text shows below the box. It matches the side padding:
  // 16px on phones, 24px in the drawer, whose body padding the negative margins replace.
  const contextSheet = contextOpen && <ContextSheet close={() => setContextOpen(false)} apply={applyContext}
    initial={{ angleText: angle?.text ?? '', libraryOn }} />
  const body = <div className={cn('flex min-h-0 flex-1 flex-col', !pageRoot && '-mx-6 -mb-6 pb-6')}
    // On phones, clear the home indicator when Folio runs from the home screen.
    style={pageRoot ? { paddingBottom: 'max(16px, env(safe-area-inset-bottom))' } : undefined}>
    <div ref={area} className="relative flex min-h-0 flex-1 flex-col">
      {thread}
      <Popover open={Boolean(selected)} onOpenChange={open => { if (!open) setSelected(null) }}>
        <PopoverAnchor className="pointer-events-none absolute size-0" style={selected ? { top: selected.top, left: selected.left } : undefined} />
        {/* Opens without taking focus and keeps the selection when pressed, so the text selected is the text added. */}
        <PopoverContent data-add-selection side={phone ? 'bottom' : 'top'} sideOffset={6} collisionPadding={8} className="w-auto p-1"
          onOpenAutoFocus={event => event.preventDefault()} onCloseAutoFocus={event => event.preventDefault()}
          onPointerDown={event => event.preventDefault()} onMouseDown={event => event.preventDefault()}>
          <Button variant="ghost" size="sm" onClick={addSelection}><PenLine /> Add note</Button>
        </PopoverContent>
      </Popover>
      <div ref={composerRef} className={cn('pointer-events-none absolute inset-x-0 bottom-0 *:pointer-events-auto', pageRoot ? 'px-4' : 'px-6')}>{composer}</div>
    </div>
    {contextSheet}
    {noting !== undefined && <EntryDialog notebook={notebook} entries={[book]} initialText={noting} close={() => setNoting(undefined)}
      saved={() => { toast.success('Note saved'); changed?.() }} />}
  </div>

  if (pageRoot) return createPortal(<section aria-label={title} className={cn('fixed inset-x-0 z-20 flex flex-col bg-background', noting !== undefined && 'invisible')}
    style={{ top: visible?.top ?? 0, height: visible?.height ?? '100dvh' }}>
    <div className="grid shrink-0 grid-cols-[3rem_minmax(0,1fr)_3rem] items-center gap-2 border-b px-4 pt-[max(.5rem,env(safe-area-inset-top))] pb-2">
      <Button variant="ghost" size="icon" className="-ml-2" aria-label="Close" onClick={close}><XIcon /></Button>
      <h1 className="truncate text-center font-serif text-lg font-normal leading-tight">{title}</h1>
    </div>
    {body}
  </section>, pageRoot)
  return <Modal drawer="always" title={title} close={close}>{body}</Modal>
}

type Attachment = {
  bitmap: ImageBitmap; method: PhotoSource['method']; thumbnail: string; text: string
  result?: OcrResult; progress: OcrProgress | null
}

// The author's words, in the same sans-serif text as the rest of the conversation.
function Quote({ passage }: { passage: Passage }) {
  return <figure className="grid gap-1">
    <blockquote className="preserve-lines font-sans text-sm leading-6">{passage.correctedText}</blockquote>
    {reference(passage) && <figcaption className="text-xs text-muted-foreground">{reference(passage)}</figcaption>}
  </figure>
}

function Reply({ message, last, busy, retry, add }: {
  message: ChatMessage; last: boolean; busy: boolean; retry: () => void
  // Adds the answer to the Notebook: its text as shown, since the Notebook keeps plain text rather than Markdown.
  add: (text: string) => void
}) {
  const body = useRef<HTMLDivElement>(null)
  async function copy() {
    try { await navigator.clipboard.writeText(message.content); toast.success('Copied') }
    catch { toast.error('Could not copy to the clipboard.') }
  }
  const usage = message.usage
  return <Message from="assistant">
    <MessageContent>
      {message.content && <div ref={body} className="min-w-0"><MessageResponse skipHtml className={answerType}>{message.content}</MessageResponse></div>}
      {message.error && <p role="alert" className="text-destructive">{message.error}</p>}
      {message.stopped && <p className="text-xs text-muted-foreground">Stopped</p>}
    </MessageContent>
    <MessageActions className="-ml-2 text-xs text-muted-foreground">
      {message.content && <MessageAction tooltip="Copy" onClick={() => void copy()}><Copy /></MessageAction>}
      {message.content && <MessageAction tooltip="Add note" onClick={() => add(body.current?.innerText.trim() || message.content)}><PenLine /></MessageAction>}
      {(last || message.model) && <DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild><DropdownMenuTrigger asChild>
            <MessageAction label="More actions"><MoreHorizontal /></MessageAction>
          </DropdownMenuTrigger></TooltipTrigger>
          <TooltipContent>More</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="start" collisionPadding={8} className="w-auto min-w-44">
        {last && <DropdownMenuItem disabled={busy} onSelect={retry}><RotateCcw /> Retry</DropdownMenuItem>}
        {last && message.model && <DropdownMenuSeparator />}
        {message.model && <DropdownMenuLabel className="grid gap-0.5 font-normal text-muted-foreground">
          <span className="text-foreground">{tierLabels[message.modelTier ?? 'standard']} · {message.model}</span>
          {usage && <span>{(usage.inputTokens ?? 0).toLocaleString()} tokens in, {(usage.outputTokens ?? 0).toLocaleString()} out</span>}
          {usage && <span>About ${(usage.costUsd ?? 0).toFixed(4)}</span>}
        </DropdownMenuLabel>}
        </DropdownMenuContent>
      </DropdownMenu>}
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


// Other books the reader is reading or has read, most recent first, for comparing ideas across books.
function libraryBooks(library: Entry[], bookId: string): LibraryBook[] {
  return library.filter(item => item.id !== bookId && (item.status === 'finished' || item.status === 'reading'))
    .sort((a, b) => Number(b.status === 'reading') - Number(a.status === 'reading')
      || (b.finished_at ?? b.updated_at).localeCompare(a.finished_at ?? a.updated_at))
    .map(item => ({ title: item.book.title, authors: item.book.authors, status: item.status === 'reading' ? 'reading' as const : 'read' as const,
      ...(item.rating && { rating: item.rating }) }))
}

type ContextChoice = { angleText: string; libraryOn: boolean }

// What goes with each question besides the conversation: the book's reading angle and, optionally, the titles of other
// books the reader has read. Nothing here is sent until the next question.
function ContextSheet({ initial, close, apply }: {
  initial: ContextChoice; close: () => void; apply: (choice: ContextChoice) => Promise<void>
}) {
  const [choice, setChoice] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const change = (patch: Partial<ContextChoice>) => setChoice(current => ({ ...current, ...patch }))
  async function save() {
    setBusy(true); setError('')
    try { await apply(choice); close() }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save the context.'); setBusy(false) }
  }
  // Changes save when the sheet closes; a failed save keeps it open with the error.
  return <Modal drawer="mobile" title="Context" description="Sent with your next questions, along with the book's details." close={() => { if (!busy) void save() }}>
    <FieldGroup>
      <Field>
        <FieldLabel htmlFor="reading-angle">Reading angle</FieldLabel>
        <Textarea id="reading-angle" value={choice.angleText} maxLength={600} className="min-h-20"
          placeholder="What you want to explore in this book, such as how to apply it to daily life."
          onChange={event => change({ angleText: event.target.value })} />
      </Field>
      <Field orientation="horizontal">
        <Switch id="library-on" checked={choice.libraryOn} onCheckedChange={libraryOn => change({ libraryOn })} />
        <FieldContent>
          <FieldLabel htmlFor="library-on" className="font-normal">Compare with other books I've read</FieldLabel>
          <FieldDescription>Sends the titles and authors of books you're reading or have read.</FieldDescription>
        </FieldContent>
      </Field>
      {error && <FieldError>{error}</FieldError>}
    </FieldGroup>
  </Modal>
}
