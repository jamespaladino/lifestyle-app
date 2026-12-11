// Notebook export and backup: Markdown for reading and sharing, and a portable JSON backup that keeps the links
// between books, passages, photos, highlights and conversations so it can be restored on another device.
import type { Entry } from '../library'
import { newId } from '../lib/id'
import type { NotebookRepository } from './repository'
import { oldestFirst } from './repository'
import type { Conversation, Message, NotebookEntry, Passage, ReadingAngle } from './types'

export const backupFormat = 'folio-notebook'
export const backupVersion = 1

// A photo, carried inline so the backup is one self-contained file.
export type BackupAsset = { id: string; mimeType: string; width: number; height: number; createdAt: string; data: string }

export type NotebookBackup = {
  format: typeof backupFormat
  version: typeof backupVersion
  exportedAt: string
  // Enough of each book to find it again in a library on another device.
  books: { id: string; title: string; authors: string[] }[]
  entries: NotebookEntry[]
  passages: Passage[]
  conversations: Conversation[]
  messages: Message[]
  readingAngles: ReadingAngle[]
  assets: BackupAsset[]
}

// Everything the Notebook holds for the given books (all books when omitted). API credentials and usage records are
// never included.
export async function collectNotebook(repo: NotebookRepository, library: Entry[], options: { bookIds?: string[]; photos?: boolean } = {}) {
  const wanted = options.bookIds && new Set(options.bookIds)
  const entries = (await repo.listAllEntries()).filter(entry => !wanted || wanted.has(entry.bookId))
  const conversations = (await Promise.all(entries.filter(entry => entry.conversationId).map(entry => repo.getConversation(entry.conversationId!))))
    .filter((conversation): conversation is Conversation => !!conversation)
  const messages = (await Promise.all(conversations.map(conversation => repo.listMessages(conversation.id)))).flat()
  const passageIds = new Set([
    ...entries.flatMap(entry => entry.passageIds),
    ...conversations.flatMap(conversation => conversation.passageIds),
    ...messages.flatMap(message => message.attachedPassageIds),
  ])
  const passages = passageIds.size ? await repo.getPassages([...passageIds]) : []
  const bookIds = [...new Set(entries.map(entry => entry.bookId))]
  const readingAngles = (await Promise.all(bookIds.map(id => repo.getReadingAngle(id))))
    .filter((angle): angle is ReadingAngle => !!angle && !!angle.text.trim())
  const assets: BackupAsset[] = []
  if (options.photos) for (const passage of passages) {
    if (!passage.assetId || assets.some(asset => asset.id === passage.assetId)) continue
    const blob = await repo.getAssetBlob(passage.assetId)
    if (!blob) continue
    const size = await imageSize(blob)
    assets.push({ id: passage.assetId, mimeType: blob.type || 'image/jpeg', ...size, createdAt: passage.createdAt, data: await toBase64(blob) })
  }
  const byId = new Map(library.map(entry => [entry.id, entry]))
  const books = bookIds.map(id => ({ id, title: byId.get(id)?.book.title ?? '', authors: byId.get(id)?.book.authors ?? [] }))
  return { format: backupFormat, version: backupVersion, exportedAt: new Date().toISOString(), books, entries, passages, conversations, messages, readingAngles, assets } satisfies NotebookBackup
}

// --- Markdown ---

const reference = (item: { pageNumber?: number; chapter?: string }) =>
  [item.chapter && 'Chapter ' + item.chapter, item.pageNumber && 'p. ' + item.pageNumber].filter(Boolean).join(' · ')
const quote = (text: string) => text.trim().split('\n').map(line => '> ' + line).join('\n')
const day = (iso: string) => iso.slice(0, 10)

// One conversation: the passages it was about, quoted as the author's words, then each question and answer in order.
export function conversationMarkdown(conversation: Conversation, messages: Message[], passages: Passage[], heading = '##') {
  const byId = new Map(passages.map(passage => [passage.id, passage]))
  const lines = [heading + ' ' + conversation.title, '', '_Conversation · ' + day(conversation.createdAt) + '_', '']
  for (const id of conversation.passageIds) {
    const passage = byId.get(id)
    if (!passage) continue
    lines.push(quote(passage.correctedText), '')
    if (reference(passage)) lines.push('— ' + reference(passage), '')
  }
  // A regenerated answer replaces the one it points at, so only the latest version is written out.
  const replaced = new Set(messages.map(message => message.replaces).filter(Boolean))
  for (const message of [...messages].sort(oldestFirst)) {
    if (replaced.has(message.id) || message.error) continue
    lines.push(message.role === 'user' ? '**You:** ' + message.content.trim() : '**Companion (AI):**\n\n' + message.content.trim(), '')
  }
  return lines.join('\n')
}

// A book's Notebook: highlights and notes, then conversations, oldest first, keeping the author's words (quoted),
// the reader's notes and the AI's answers apart.
export function notebookMarkdown(backup: Pick<NotebookBackup, 'entries' | 'passages' | 'conversations' | 'messages' | 'readingAngles'>, book: { id: string; title: string; authors: string[] }) {
  const passages = new Map(backup.passages.map(passage => [passage.id, passage]))
  const entries = backup.entries.filter(entry => entry.bookId === book.id).sort(oldestFirst)
  const angle = backup.readingAngles.find(item => item.bookId === book.id)
  const lines = ['# ' + book.title, '']
  if (book.authors.length) lines.push('_' + book.authors.join(', ') + '_', '')
  if (angle?.text.trim()) lines.push('**Reading angle:** ' + angle.text.trim(), '')
  const highlights = entries.filter(entry => entry.type !== 'conversation')
  if (highlights.length) {
    lines.push('## Highlights', '')
    for (const entry of highlights) {
      for (const id of entry.passageIds) {
        const passage = passages.get(id)
        if (passage) lines.push(quote(passage.correctedText), '')
      }
      const where = reference(entry.passageIds.map(id => passages.get(id)).find(Boolean) ?? entry)
      lines.push('_' + [where, day(entry.createdAt)].filter(Boolean).join(' · ') + '_', '')
      if (entry.content.trim()) lines.push('**Note:** ' + entry.content.trim(), '')
    }
  }
  const conversations = entries.filter(entry => entry.type === 'conversation')
    .map(entry => backup.conversations.find(conversation => conversation.id === entry.conversationId))
    .filter((conversation): conversation is Conversation => !!conversation)
  if (conversations.length) {
    lines.push('## Conversations', '')
    for (const conversation of conversations) lines.push(conversationMarkdown(conversation,
      backup.messages.filter(message => message.conversationId === conversation.id), backup.passages, '###'))
  }
  if (!highlights.length && !conversations.length) lines.push('_Nothing in this Notebook yet._', '')
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n'
}

// --- Restore ---

export function parseBackup(text: string): NotebookBackup {
  let data: unknown
  try { data = JSON.parse(text) } catch { throw new Error('This file isn’t a Folio Notebook backup.') }
  const backup = data as Partial<NotebookBackup>
  if (backup?.format !== backupFormat || !Array.isArray(backup.entries)) throw new Error('This file isn’t a Folio Notebook backup.')
  if (backup.version !== backupVersion) throw new Error('This backup was made by a newer version of Folio.')
  return { passages: [], conversations: [], messages: [], readingAngles: [], assets: [], books: [], ...backup } as NotebookBackup
}

const normal = (text: string) => text.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

// Each backed-up book's id in this library: the same id when it's the same library, otherwise the book with the same
// title and first author.
export function matchBooks(backup: Pick<NotebookBackup, 'books'>, library: Entry[]) {
  const ids = new Map<string, string>()
  for (const book of backup.books) {
    const same = library.find(entry => entry.id === book.id)
    const match = same ?? library.find(entry => normal(entry.book.title) === normal(book.title)
      && normal(entry.book.authors[0] ?? '') === normal(book.authors[0] ?? ''))
    if (match) ids.set(book.id, match.id)
  }
  return ids
}

// Adds a backup's Notebook to this one, as new entries with new ids. Books not in the library are skipped. Restoring
// the same backup twice adds its entries twice.
export async function restoreNotebook(repo: NotebookRepository, backup: NotebookBackup, library: Entry[]) {
  const books = matchBooks(backup, library)
  const assets = new Map(backup.assets.map(asset => [asset.id, asset]))
  const passages = new Map(backup.passages.map(passage => [passage.id, passage]))
  const newAssets = new Map<string, string>()
  const newPassages = new Map<string, string>()
  let restored = 0
  let skipped = 0

  async function passageId(id: string, bookId: string) {
    if (newPassages.has(id)) return newPassages.get(id)!
    const passage = passages.get(id)
    if (!passage) return undefined
    let assetId: string | undefined
    const asset = passage.assetId ? assets.get(passage.assetId) : undefined
    if (asset) {
      assetId = newAssets.get(asset.id)
      if (!assetId) {
        assetId = (await repo.saveAsset(bookId, fromBase64(asset.data, asset.mimeType), { width: asset.width, height: asset.height })).id
        newAssets.set(asset.id, assetId)
      }
    }
    const created = await repo.createPassage({
      bookId, correctedText: passage.correctedText, captureMethod: passage.captureMethod, assetId,
      originalOcrText: passage.originalOcrText, pageNumber: passage.pageNumber, chapter: passage.chapter, recognition: passage.recognition,
    })
    newPassages.set(id, created.id)
    return created.id
  }
  const passageIds = async (ids: string[], bookId: string) =>
    (await Promise.all(ids.map(id => passageId(id, bookId)))).filter((id): id is string => !!id)

  for (const entry of [...backup.entries].sort(oldestFirst)) {
    const bookId = books.get(entry.bookId)
    if (!bookId) { skipped++; continue }
    if (entry.type === 'conversation') {
      const conversation = backup.conversations.find(item => item.id === entry.conversationId)
      if (!conversation) { skipped++; continue }
      const { conversation: created } = await repo.createConversation({
        bookId, title: conversation.title, passageIds: await passageIds(conversation.passageIds, bookId),
        readingAngleEnabled: conversation.readingAngleEnabled, libraryContextEnabled: conversation.libraryContextEnabled,
      })
      const newMessages = new Map<string, string>()
      for (const message of backup.messages.filter(item => item.conversationId === conversation.id).sort(oldestFirst)) {
        const id = newId()
        newMessages.set(message.id, id)
        await repo.saveMessage({ ...message, id, conversationId: created.id,
          attachedPassageIds: await passageIds(message.attachedPassageIds, bookId),
          replaces: message.replaces && newMessages.get(message.replaces) })
      }
    } else {
      await repo.createEntry({ bookId, type: entry.type, title: entry.title, content: entry.content,
        passageIds: await passageIds(entry.passageIds, bookId), pageNumber: entry.pageNumber, chapter: entry.chapter })
    }
    restored++
  }
  for (const angle of backup.readingAngles) {
    const bookId = books.get(angle.bookId)
    if (bookId && angle.text.trim() && !(await repo.getReadingAngle(bookId))?.text.trim())
      await repo.saveReadingAngle({ bookId, text: angle.text, enabled: true })
  }
  return { restored, skipped }
}

// --- Files ---

async function toBase64(blob: Blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

function fromBase64(data: string, type: string) {
  const binary = atob(data)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new Blob([bytes], { type })
}

async function imageSize(blob: Blob) {
  try {
    const bitmap = await createImageBitmap(blob)
    const size = { width: bitmap.width, height: bitmap.height }
    bitmap.close()
    return size
  } catch { return { width: 0, height: 0 } }
}

export function saveFile(name: string, content: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// A file name from a book title: letters, digits and dashes.
export const fileName = (title: string) => (normal(title).replaceAll(' ', '-') || 'notebook').slice(0, 60)
