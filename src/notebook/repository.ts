// The Notebook's data-access contract. The UI and the AI layer depend only on this interface;
// `local.ts` (IndexedDB, demo mode) and `supabase.ts` (signed in, synced) implement it.
import {
  highlightColors, notebookLimits, type Asset, type CaptureMethod, type Conversation, type EntryType, type Message, type NotebookEntry,
  type Passage, type ReadingAngle, type UsageRecord,
} from './types'

export type AssetInfo = Omit<Asset, 'blob'>

export type NewPassage = { bookId: string; correctedText: string; captureMethod: CaptureMethod } &
  Partial<Pick<Passage, 'assetId' | 'originalOcrText' | 'pageNumber' | 'chapter' | 'recognition'>>
// A key that is present but undefined clears that field.
export type PassagePatch = Partial<Pick<Passage, 'correctedText' | 'assetId' | 'originalOcrText' | 'pageNumber' | 'chapter' | 'recognition'>>

export type NewEntry = { bookId: string; type: Exclude<EntryType, 'conversation'>; content: string; title?: string; passageIds?: string[] } &
  Partial<Pick<NotebookEntry, 'pageNumber' | 'chapter' | 'color'>>
// `type` switches a highlight between quoting a passage and being a note alone; conversations keep theirs.
export type EntryPatch = Partial<Pick<NotebookEntry, 'title' | 'content' | 'passageIds' | 'pageNumber' | 'chapter' | 'color'>> &
  { type?: Exclude<EntryType, 'conversation'> }

export type NewConversation = Pick<Conversation, 'bookId' | 'title' | 'passageIds' | 'readingAngleEnabled' | 'libraryContextEnabled'> &
  Partial<Pick<Conversation, 'contextEntryIds'>>
export type ConversationPatch = Partial<Pick<Conversation, 'title' | 'passageIds' | 'contextEntryIds' | 'readingAngleEnabled' | 'libraryContextEnabled'>>

export interface NotebookRepository {
  readonly kind: 'local' | 'cloud'

  listEntries(bookId: string): Promise<NotebookEntry[]>
  listAllEntries(): Promise<NotebookEntry[]>
  searchEntries(term: string, signal?: AbortSignal): Promise<NotebookEntry[]>
  getEntry(id: string): Promise<NotebookEntry | undefined>
  createEntry(input: NewEntry): Promise<NotebookEntry>
  updateEntry(id: string, patch: EntryPatch): Promise<NotebookEntry>
  // Also removes a conversation's messages, and passages and photos nothing else refers to.
  deleteEntry(id: string): Promise<void>

  getPassages(ids: string[]): Promise<Passage[]>
  createPassage(input: NewPassage): Promise<Passage>
  // Replacing or clearing assetId deletes the old photo if no other passage uses it.
  updatePassage(id: string, patch: PassagePatch): Promise<Passage>

  saveAsset(bookId: string, blob: Blob, size: { width: number; height: number }): Promise<AssetInfo>
  getAssetBlob(id: string): Promise<Blob | undefined>
  // Deletes a photo that no passage uses, such as one uploaded before a save failed.
  discardAsset(id: string): Promise<void>

  createConversation(input: NewConversation): Promise<{ conversation: Conversation; entry: NotebookEntry }>
  getConversation(id: string): Promise<Conversation | undefined>
  // Keeps the conversation's Notebook entry title and passages in step.
  updateConversation(id: string, patch: ConversationPatch): Promise<Conversation>
  listMessages(conversationId: string): Promise<Message[]>
  saveMessage(message: Message): Promise<void>

  getReadingAngle(bookId: string): Promise<ReadingAngle | undefined>
  saveReadingAngle(angle: Omit<ReadingAngle, 'updatedAt'>): Promise<ReadingAngle>

  addUsage(record: UsageRecord): Promise<void>
  listUsage(): Promise<UsageRecord[]>

  // Wraps removing books from the library: runs `removeBooks`, then deletes those books' Notebook
  // records and photos. Photos are only deleted once the books are gone.
  deleteBooks(bookIds: string[], removeBooks: () => Promise<void>): Promise<void>
}

export const searchLimit = 50

export const newestFirst = (a: { createdAt: string; id: string }, b: { createdAt: string; id: string }) =>
  b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)
export const oldestFirst = (a: { createdAt: string; id: string }, b: { createdAt: string; id: string }) => -newestFirst(a, b)

export function deriveTitle(text: string, max = 80) {
  const line = text.replace(/\s+/g, ' ').trim()
  if (line.length <= max) return line
  const cut = line.slice(0, max)
  // Cut at the last space, unless the text already breaks between words right at the limit.
  const space = line[max] === ' ' ? max : cut.lastIndexOf(' ')
  return (space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.–—-]+$/u, '') + '…'
}

function checkPage(page: number | undefined) {
  if (page !== undefined && (!Number.isInteger(page) || page < 1 || page > notebookLimits.page))
    throw new Error('Enter a page number from 1 to ' + notebookLimits.page.toLocaleString() + '.')
  return page
}

function checkColor(color: string | undefined) {
  if (color !== undefined && !(highlightColors as readonly string[]).includes(color)) throw new Error('Choose one of the highlight colours.')
  return color as NotebookEntry['color']
}

function checkChapter(chapter: string | undefined) {
  const value = chapter?.trim() || undefined
  if (value && value.length > notebookLimits.chapter) throw new Error('The chapter can be up to ' + notebookLimits.chapter + ' characters.')
  return value
}

function checkText(text: string, empty: string) {
  const value = text.trim()
  if (!value) throw new Error(empty)
  if (value.length > notebookLimits.text) throw new Error('Entries can be up to ' + notebookLimits.text.toLocaleString() + ' characters.')
  return value
}

function checkTitle(title: string) {
  const value = title.replace(/\s+/g, ' ').trim()
  if (!value) throw new Error('Enter a title.')
  if (value.length > notebookLimits.title) throw new Error('Titles can be up to ' + notebookLimits.title + ' characters.')
  return value
}

// Applies a patch, treating a present-but-undefined key as "clear this field".
function applyPatch<T extends object>(current: T, patch: Partial<NoInfer<T>>): T {
  const next = { ...current }
  for (const key of Object.keys(patch) as (keyof T)[]) {
    if (patch[key] === undefined) delete next[key]
    else next[key] = patch[key] as T[keyof T]
  }
  return next
}

export function validatePassage(input: NewPassage): NewPassage {
  return {
    ...input,
    correctedText: checkText(input.correctedText, 'Enter the passage text.'),
    pageNumber: checkPage(input.pageNumber),
    chapter: checkChapter(input.chapter),
  }
}

export function patchPassage(current: Passage, patch: PassagePatch, now: string): Passage {
  const next = applyPatch(current, patch)
  next.correctedText = checkText(next.correctedText, 'Enter the passage text.')
  if ('pageNumber' in patch) checkPage(next.pageNumber)
  if ('chapter' in patch) {
    const chapter = checkChapter(next.chapter)
    if (chapter) next.chapter = chapter
    else delete next.chapter
  }
  return { ...next, updatedAt: now }
}

export function validateEntry(input: NewEntry, passageText?: string) {
  const passageIds = input.passageIds ?? []
  if (input.type === 'highlight' && !passageIds.length) throw new Error('A highlight needs a passage.')
  const content = input.type === 'note' ? checkText(input.content, 'Enter a note.') : input.content.trim()
  if (content.length > notebookLimits.text) throw new Error('Entries can be up to ' + notebookLimits.text.toLocaleString() + ' characters.')
  const title = checkTitle(input.title?.trim() || deriveTitle(input.type === 'note' ? content : passageText || content || 'Highlight'))
  return { ...input, content, title, passageIds, pageNumber: checkPage(input.pageNumber), chapter: checkChapter(input.chapter), color: checkColor(input.color) }
}

export function patchEntry(current: NotebookEntry, patch: EntryPatch, now: string): NotebookEntry {
  if (patch.type && (current.type === 'conversation' || !['highlight', 'note'].includes(patch.type)))
    throw new Error('A conversation stays a conversation.')
  const next = applyPatch(current, patch)
  if ('color' in patch) checkColor(next.color)
  if ('title' in patch) next.title = checkTitle(next.title ?? '')
  if ('content' in patch) {
    next.content = (next.content ?? '').trim()
    if (next.type === 'note') checkText(next.content, 'Enter a note.')
    if (next.content.length > notebookLimits.text) throw new Error('Entries can be up to ' + notebookLimits.text.toLocaleString() + ' characters.')
  }
  if ('pageNumber' in patch) checkPage(next.pageNumber)
  if ('chapter' in patch) {
    const chapter = checkChapter(next.chapter)
    if (chapter) next.chapter = chapter
    else delete next.chapter
  }
  next.passageIds = next.passageIds ?? []
  if (next.type === 'highlight' && !next.passageIds.length) throw new Error('A highlight needs a passage.')
  return { ...next, updatedAt: now }
}

export function validateConversation(input: NewConversation) {
  return { ...input, title: checkTitle(input.title), contextEntryIds: input.contextEntryIds ?? [] }
}

export function patchConversation(current: Conversation, patch: ConversationPatch, now: string): Conversation {
  const next = { ...current, ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) }
  if ('title' in patch) next.title = checkTitle(next.title)
  return { ...next, updatedAt: now }
}

export function validateAngle(text: string) {
  const value = text.trim()
  if (value.length > notebookLimits.angle) throw new Error('A reading angle can be up to ' + notebookLimits.angle + ' characters.')
  return value
}

export function matchesTerm(entry: NotebookEntry, passages: Map<string, Passage>, term: string) {
  const needle = term.toLowerCase()
  return [entry.title, entry.content, ...entry.passageIds.map(id => passages.get(id)?.correctedText ?? '')]
    .some(text => text.toLowerCase().includes(needle))
}
