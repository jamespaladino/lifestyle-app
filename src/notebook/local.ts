// IndexedDB Notebook for demo mode (no Supabase session). Data stays in this browser on this device.
import { openDatabase, request, transact, type StoreName } from './db'
import {
  deriveTitle, matchesTerm, mergeConversations, newestFirst, oldestFirst, patchConversation, patchEntry, patchPassage, searchLimit,
  validateAngle, validateConversation, validateEntry, validatePassage, type AssetInfo, type NotebookRepository,
} from './repository'
import type { Asset, Conversation, Message, NotebookEntry, Passage, ReadingAngle, UsageRecord } from './types'
import { newId } from '../lib/id'

type LegacyHighlight = { id: string; entry_id: string; text: string; page: number | null; kind?: 'highlight' | 'note'; note?: string; created_at: string }

type Options = { factory?: IDBFactory; storage?: Pick<Storage, 'getItem'> }

const now = () => new Date().toISOString()
const all = <T>(store: IDBObjectStore, bookId?: string) =>
  request<T[]>(bookId === undefined ? store.getAll() : store.index('bookId').getAll(bookId))

// Converts highlights saved by earlier versions of Folio (localStorage) into Notebook records.
// The original ids are kept, so running it again never duplicates anything.
export function convertLegacy(items: LegacyHighlight[]) {
  const passages: Passage[] = []
  const entries: NotebookEntry[] = []
  for (const item of items) {
    const kind = item.kind ?? 'highlight'
    const text = item.text.trim()
    if (!text) continue
    const base = { id: item.id, bookId: item.entry_id, createdAt: item.created_at, updatedAt: item.created_at }
    // Notes, and notes attached to highlights, are no longer kept.
    if (kind !== 'highlight') continue
    passages.push({ ...base, correctedText: text, captureMethod: 'imported', ...(item.page && { pageNumber: item.page }) })
    entries.push({ ...base, type: 'highlight', title: deriveTitle(text), passageIds: [item.id] })
  }
  return { passages, entries }
}

export function createLocalNotebook(account: string, { factory, storage }: Options = {}): NotebookRepository {
  const legacyKey = 'folio-highlights-v1:' + account
  let ready: Promise<IDBDatabase> | undefined

  async function open() {
    const db = await openDatabase('folio-notebook:' + account, factory)
    await transact(db, ['meta', 'passages', 'entries'], 'readwrite', async stores => {
      if (await request(stores.meta.get('legacy-import'))) return
      let legacy: LegacyHighlight[] = []
      try { legacy = JSON.parse((storage ?? globalThis.localStorage)?.getItem(legacyKey) ?? '[]') } catch { /* unreadable: nothing to import */ }
      const { passages, entries } = convertLegacy(Array.isArray(legacy) ? legacy : [])
      for (const passage of passages) stores.passages.put(passage)
      for (const entry of entries) stores.entries.put(entry)
      stores.meta.put({ key: 'legacy-import', at: now(), count: entries.length })
    })
    return db
  }
  const db = () => ready ??= open().catch(error => { ready = undefined; throw error })
  const run = async <T>(names: StoreName | StoreName[], mode: IDBTransactionMode, work: Parameters<typeof transact<T>>[3]) =>
    transact(await db(), names, mode, work)

  // Deletes passages (and then photos) that no entry or conversation in the book refers to any more.
  async function collect(stores: Record<StoreName, IDBObjectStore>, bookId: string, candidates: string[]) {
    if (!candidates.length) return
    const [entries, conversations] = await Promise.all([all<NotebookEntry>(stores.entries, bookId), all<Conversation>(stores.conversations, bookId)])
    const used = new Set([...entries, ...conversations].flatMap(item => item.passageIds))
    const orphans = [...new Set(candidates)].filter(id => !used.has(id))
    const assets: string[] = []
    for (const id of orphans) {
      const passage = await request<Passage | undefined>(stores.passages.get(id))
      if (passage?.assetId) assets.push(passage.assetId)
      stores.passages.delete(id)
    }
    await releaseAssets(stores, bookId, assets, new Set(orphans))
  }

  async function releaseAssets(stores: Record<StoreName, IDBObjectStore>, bookId: string, assetIds: string[], ignoring: Set<string>) {
    if (!assetIds.length) return
    const passages = await all<Passage>(stores.passages, bookId)
    const used = new Set(passages.filter(passage => !ignoring.has(passage.id)).map(passage => passage.assetId))
    for (const id of assetIds) if (!used.has(id)) stores.assets.delete(id)
  }

  async function entryForConversation(stores: Record<StoreName, IDBObjectStore>, conversation: Conversation) {
    return (await all<NotebookEntry>(stores.entries, conversation.bookId)).find(entry => entry.conversationId === conversation.id)
  }

  return {
    kind: 'local',

    async listEntries(bookId) {
      return (await run('entries', 'readonly', stores => all<NotebookEntry>(stores.entries, bookId))).sort(newestFirst)
    },
    async listAllEntries() {
      return (await run('entries', 'readonly', stores => all<NotebookEntry>(stores.entries))).sort(newestFirst)
    },
    async searchEntries(term, signal) {
      if (!term.trim()) return []
      const [entries, passages] = await run(['entries', 'passages'], 'readonly', stores =>
        Promise.all([all<NotebookEntry>(stores.entries), all<Passage>(stores.passages)]))
      signal?.throwIfAborted()
      const byId = new Map(passages.map(passage => [passage.id, passage]))
      return entries.filter(entry => matchesTerm(entry, byId, term.trim())).sort(newestFirst).slice(0, searchLimit)
    },
    async getEntry(id) {
      return run('entries', 'readonly', stores => request<NotebookEntry | undefined>(stores.entries.get(id)))
    },
    async createEntry(input) {
      return run(['entries', 'passages'], 'readwrite', async stores => {
        const first = input.passageIds[0]
        const passage = first ? await request<Passage | undefined>(stores.passages.get(first)) : undefined
        if (first && passage?.bookId !== input.bookId) throw new Error('That passage could not be found.')
        const time = now()
        const entry: NotebookEntry = { ...validateEntry(input, passage?.correctedText), id: newId(), createdAt: time, updatedAt: time }
        stores.entries.put(entry)
        return entry
      })
    },
    async updateEntry(id, patch) {
      return run(['entries', 'passages', 'conversations', 'assets'], 'readwrite', async stores => {
        const current = await request<NotebookEntry | undefined>(stores.entries.get(id))
        if (!current) throw new Error('That Notebook entry could not be found.')
        const next = patchEntry(current, patch, now())
        stores.entries.put(next)
        if (current.conversationId && 'title' in patch) {
          const conversation = await request<Conversation | undefined>(stores.conversations.get(current.conversationId))
          if (conversation) stores.conversations.put({ ...conversation, title: next.title, updatedAt: next.updatedAt })
        }
        await collect(stores, current.bookId, current.passageIds.filter(passage => !next.passageIds.includes(passage)))
        return next
      })
    },
    async deleteEntry(id) {
      await run(['entries', 'passages', 'conversations', 'messages', 'assets'], 'readwrite', async stores => {
        const entry = await request<NotebookEntry | undefined>(stores.entries.get(id))
        if (!entry) return
        const candidates = [...entry.passageIds]
        stores.entries.delete(id)
        if (entry.conversationId) {
          const conversation = await request<Conversation | undefined>(stores.conversations.get(entry.conversationId))
          if (conversation) candidates.push(...conversation.passageIds)
          stores.conversations.delete(entry.conversationId)
          const keys = await request(stores.messages.index('conversationId').getAllKeys(entry.conversationId))
          for (const key of keys) stores.messages.delete(key)
        }
        await collect(stores, entry.bookId, candidates)
      })
    },

    async getPassages(ids) {
      if (!ids.length) return []
      const found = await run('passages', 'readonly', stores =>
        Promise.all(ids.map(id => request<Passage | undefined>(stores.passages.get(id)))))
      return found.filter((passage): passage is Passage => Boolean(passage))
    },
    async createPassage(input) {
      const valid = validatePassage(input)
      const time = now()
      const passage = Object.fromEntries(Object.entries({ ...valid, id: newId(), createdAt: time, updatedAt: time })
        .filter(([, value]) => value !== undefined)) as Passage
      await run('passages', 'readwrite', stores => { stores.passages.put(passage) })
      return passage
    },
    async updatePassage(id, patch) {
      return run(['passages', 'assets'], 'readwrite', async stores => {
        const current = await request<Passage | undefined>(stores.passages.get(id))
        if (!current) throw new Error('That passage could not be found.')
        const next = patchPassage(current, patch, now())
        stores.passages.put(next)
        if (current.assetId && current.assetId !== next.assetId) await releaseAssets(stores, current.bookId, [current.assetId], new Set([id]))
        return next
      })
    },

    async saveAsset(bookId, blob, { width, height }) {
      const asset: Asset & { bookId: string } = { id: newId(), bookId, mimeType: blob.type || 'image/jpeg', blob, width, height,
        sizeBytes: blob.size, createdAt: now() }
      await run('assets', 'readwrite', stores => { stores.assets.put(asset) })
      const { blob: _blob, bookId: _book, ...info } = asset
      return info satisfies AssetInfo
    },
    async getAssetBlob(id) {
      return (await run('assets', 'readonly', stores => request<Asset | undefined>(stores.assets.get(id))))?.blob
    },

    async discardAsset(id) {
      await run(['assets', 'passages'], 'readwrite', async stores => {
        const passages = await request<Passage[]>(stores.passages.getAll())
        if (!passages.some(passage => passage.assetId === id)) stores.assets.delete(id)
      })
    },

    async createConversation(input) {
      const valid = validateConversation(input)
      const time = now()
      const conversation: Conversation = { ...valid, id: newId(), createdAt: time, updatedAt: time }
      const entry: NotebookEntry = { id: newId(), bookId: conversation.bookId, type: 'conversation', title: conversation.title,
        passageIds: conversation.passageIds, conversationId: conversation.id, createdAt: time, updatedAt: time }
      await run(['conversations', 'entries'], 'readwrite', stores => {
        stores.conversations.put(conversation)
        stores.entries.put(entry)
      })
      return { conversation, entry }
    },
    async getConversation(id) {
      return run('conversations', 'readonly', stores => request<Conversation | undefined>(stores.conversations.get(id)))
    },
    async bookConversation(bookId) {
      return run(['conversations', 'entries', 'messages'], 'readwrite', async stores => {
        const merged = mergeConversations(await all<Conversation>(stores.conversations, bookId))
        if (!merged?.extras.length) return merged?.conversation
        const { conversation, extras } = merged
        stores.conversations.put(conversation)
        const entries = await all<NotebookEntry>(stores.entries, bookId)
        const entry = entries.find(item => item.conversationId === conversation.id)
        if (entry) stores.entries.put({ ...entry, passageIds: conversation.passageIds, updatedAt: conversation.updatedAt })
        for (const extra of extras) {
          for (const message of await request<Message[]>(stores.messages.index('conversationId').getAll(extra.id)))
            stores.messages.put({ ...message, conversationId: conversation.id })
          stores.conversations.delete(extra.id)
          for (const item of entries) if (item.conversationId === extra.id) stores.entries.delete(item.id)
        }
        return conversation
      })
    },
    async updateConversation(id, patch) {
      return run(['conversations', 'entries', 'passages', 'assets'], 'readwrite', async stores => {
        const current = await request<Conversation | undefined>(stores.conversations.get(id))
        if (!current) throw new Error('That conversation could not be found.')
        const next = patchConversation(current, patch, now())
        stores.conversations.put(next)
        const entry = await entryForConversation(stores, next)
        if (entry) stores.entries.put({ ...entry, title: next.title, passageIds: next.passageIds, updatedAt: next.updatedAt })
        await collect(stores, next.bookId, current.passageIds.filter(passage => !next.passageIds.includes(passage)))
        return next
      })
    },
    async listMessages(conversationId) {
      const messages = await run('messages', 'readonly', stores =>
        request<Message[]>(stores.messages.index('conversationId').getAll(conversationId)))
      return messages.sort(oldestFirst)
    },
    async saveMessage(message) {
      await run(['messages', 'conversations', 'entries'], 'readwrite', async stores => {
        const conversation = await request<Conversation | undefined>(stores.conversations.get(message.conversationId))
        if (!conversation) throw new Error('That conversation could not be found.')
        stores.messages.put(message)
        // A conversation's passage list covers every passage attached to its messages.
        const passageIds = [...new Set([...conversation.passageIds, ...message.attachedPassageIds])]
        const next = { ...conversation, passageIds, updatedAt: now() }
        stores.conversations.put(next)
        const entry = await entryForConversation(stores, next)
        if (entry) stores.entries.put({ ...entry, passageIds, updatedAt: next.updatedAt })
      })
    },

    async getReadingAngle(bookId) {
      return run('angles', 'readonly', stores => request<ReadingAngle | undefined>(stores.angles.get(bookId)))
    },
    async saveReadingAngle({ bookId, text, enabled }) {
      const angle: ReadingAngle = { bookId, text: validateAngle(text), enabled, updatedAt: now() }
      await run('angles', 'readwrite', stores => { stores.angles.put(angle) })
      return angle
    },

    async addUsage(record) {
      await run('usage', 'readwrite', stores => { stores.usage.put(record) })
    },
    async listUsage() {
      return (await run('usage', 'readonly', stores => request<UsageRecord[]>(stores.usage.getAll()))).sort(newestFirst)
    },

    async deleteBooks(bookIds, removeBooks) {
      await removeBooks()
      if (!bookIds.length) return
      await run(['entries', 'passages', 'conversations', 'messages', 'assets', 'angles'], 'readwrite', async stores => {
        for (const bookId of bookIds) {
          const conversations = await all<Conversation>(stores.conversations, bookId)
          for (const conversation of conversations) {
            const keys = await request(stores.messages.index('conversationId').getAllKeys(conversation.id))
            for (const key of keys) stores.messages.delete(key)
            stores.conversations.delete(conversation.id)
          }
          for (const name of ['entries', 'passages'] as const) {
            for (const key of await request(stores[name].index('bookId').getAllKeys(bookId))) stores[name].delete(key)
          }
          const assets = await request<(Asset & { bookId?: string })[]>(stores.assets.getAll())
          for (const asset of assets) if (asset.bookId === bookId) stores.assets.delete(asset.id)
          stores.angles.delete(bookId)
        }
      })
    },
  }
}
