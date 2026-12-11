// Synced Notebook for signed-in readers: rows in Supabase tables (see supabase/migrations/004_notebook.sql),
// photos in the private `notebook-assets` storage bucket. Row-level security limits every query to the reader.
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  matchesTerm, mergeConversations, newestFirst, oldestFirst, patchConversation, patchEntry, patchPassage, searchLimit, validateAngle,
  validateConversation, validateEntry, validatePassage, type NotebookRepository,
} from './repository'
import type { Conversation, Message, NotebookEntry, Passage, ReadingAngle, UsageRecord } from './types'
import { newId } from '../lib/id'

export const assetBucket = 'notebook-assets'
const extensions: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }

type Row = Record<string, unknown>
const opt = <T>(value: T | null | undefined) => value ?? undefined
// Drops undefined optional fields so rows and local records compare equal.
const clean = <T extends object>(value: T) => Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T

export const rows = {
  entry: (row: Row): NotebookEntry => clean({
    id: row.id as string, bookId: row.user_book_id as string, type: row.type as NotebookEntry['type'], title: row.title as string,
    passageIds: (row.passage_ids as string[]) ?? [], conversationId: opt(row.conversation_id as string | null),
    createdAt: row.created_at as string, updatedAt: row.updated_at as string,
  }),
  fromEntry: (entry: NotebookEntry) => ({
    id: entry.id, user_book_id: entry.bookId, type: entry.type, title: entry.title, passage_ids: entry.passageIds,
    conversation_id: entry.conversationId ?? null,
    created_at: entry.createdAt, updated_at: entry.updatedAt,
  }),
  passage: (row: Row): Passage => clean({
    id: row.id as string, bookId: row.user_book_id as string, assetId: opt(row.asset_id as string | null),
    originalOcrText: opt(row.original_ocr_text as string | null), correctedText: row.corrected_text as string,
    pageNumber: opt(row.page_number as number | null), chapter: opt(row.chapter as string | null),
    captureMethod: row.capture_method as Passage['captureMethod'], recognition: opt(row.recognition as Passage['recognition'] | null),
    createdAt: row.created_at as string, updatedAt: row.updated_at as string,
  }),
  fromPassage: (passage: Passage) => ({
    id: passage.id, user_book_id: passage.bookId, asset_id: passage.assetId ?? null, original_ocr_text: passage.originalOcrText ?? null,
    corrected_text: passage.correctedText, page_number: passage.pageNumber ?? null, chapter: passage.chapter ?? null,
    capture_method: passage.captureMethod, recognition: passage.recognition ?? null, created_at: passage.createdAt, updated_at: passage.updatedAt,
  }),
  conversation: (row: Row): Conversation => ({
    id: row.id as string, bookId: row.user_book_id as string, title: row.title as string, passageIds: (row.passage_ids as string[]) ?? [],
    readingAngleEnabled: row.reading_angle_enabled as boolean,
    libraryContextEnabled: row.library_context_enabled as boolean, createdAt: row.created_at as string, updatedAt: row.updated_at as string,
  }),
  fromConversation: (conversation: Conversation) => ({
    id: conversation.id, user_book_id: conversation.bookId, title: conversation.title, passage_ids: conversation.passageIds,
    reading_angle_enabled: conversation.readingAngleEnabled,
    library_context_enabled: conversation.libraryContextEnabled, created_at: conversation.createdAt, updated_at: conversation.updatedAt,
  }),
  message: (row: Row): Message => clean({
    id: row.id as string, conversationId: row.conversation_id as string, role: row.role as Message['role'], content: row.content as string,
    attachedPassageIds: (row.attached_passage_ids as string[]) ?? [], provider: opt(row.provider as string | null),
    model: opt(row.model as string | null), modelTier: opt(row.model_tier as Message['modelTier'] | null),
    replaces: opt(row.replaces as string | null), error: opt(row.error as string | null), stopped: (row.stopped as boolean) || undefined,
    usage: opt(row.usage as Message['usage'] | null), createdAt: row.created_at as string,
  }),
  fromMessage: (message: Message) => ({
    id: message.id, conversation_id: message.conversationId, role: message.role, content: message.content,
    attached_passage_ids: message.attachedPassageIds, provider: message.provider ?? null, model: message.model ?? null,
    model_tier: message.modelTier ?? null, replaces: message.replaces ?? null, error: message.error ?? null, stopped: Boolean(message.stopped),
    usage: message.usage ?? null, created_at: message.createdAt,
  }),
  usage: (row: Row): UsageRecord => clean({
    id: row.id as string, createdAt: row.created_at as string, provider: row.provider as string, model: row.model as string,
    tier: row.tier as UsageRecord['tier'], feature: row.feature as string, bookId: opt(row.user_book_id as string | null),
    conversationId: opt(row.conversation_id as string | null), inputTokens: opt(row.input_tokens as number | null),
    outputTokens: opt(row.output_tokens as number | null), cacheReadTokens: opt(row.cache_read_tokens as number | null),
    cacheWriteTokens: opt(row.cache_write_tokens as number | null), reasoningTokens: opt(row.reasoning_tokens as number | null),
    costUsd: row.cost_usd == null ? undefined : Number(row.cost_usd), durationMs: opt(row.duration_ms as number | null),
  }),
}

export function createSupabaseNotebook(client: SupabaseClient, userId: string): NotebookRepository {
  const check = <T extends { error: { message: string } | null }>(result: T) => {
    if (result.error) throw new Error(result.error.message)
    return result
  }
  const table = (name: string) => client.from(name)
  const blobs = new Map<string, Promise<Blob | undefined>>()
  const now = () => new Date().toISOString()

  async function removeFiles(paths: string[]) {
    if (paths.length) await client.storage.from(assetBucket).remove(paths).catch(() => undefined)
  }

  async function allPages(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>) {
    const items: Row[] = []
    for (let offset = 0; ; offset += 500) {
      const page = check(await build(offset, offset + 499)).data as Row[]
      items.push(...page)
      if (page.length < 500) return items
    }
  }

  async function entryRow(id: string) {
    return check(await table('notebook_entries').select('*').eq('id', id).maybeSingle()).data as Row | null
  }

  async function releasePassages(bookId: string, candidates: string[]) {
    if (!candidates.length) return
    const [entries, conversations] = await Promise.all([
      table('notebook_entries').select('passage_ids').eq('user_book_id', bookId).overlaps('passage_ids', candidates),
      table('notebook_conversations').select('passage_ids').eq('user_book_id', bookId).overlaps('passage_ids', candidates),
    ])
    const used = new Set([...check(entries).data as Row[], ...check(conversations).data as Row[]].flatMap(row => row.passage_ids as string[]))
    const orphans = candidates.filter(id => !used.has(id))
    if (!orphans.length) return
    const gone = check(await table('notebook_passages').delete().in('id', orphans).select('asset_id')).data as Row[]
    await releaseAssets(gone.map(row => row.asset_id as string | null).filter((id): id is string => Boolean(id)))
  }

  async function releaseAssets(ids: string[]) {
    for (const id of new Set(ids)) {
      const users = check(await table('notebook_passages').select('id').eq('asset_id', id).limit(1)).data as Row[]
      if (users.length) continue
      const removed = check(await table('notebook_assets').delete().eq('id', id).select('storage_path')).data as Row[]
      blobs.delete(id)
      await removeFiles(removed.map(row => row.storage_path as string))
    }
  }

  return {
    kind: 'cloud',

    async listEntries(bookId) {
      return (await allPages((from, to) => table('notebook_entries').select('*').eq('user_book_id', bookId)
        .order('created_at', { ascending: false }).order('id').range(from, to))).map(rows.entry).sort(newestFirst)
    },
    async listAllEntries() {
      return (await allPages((from, to) => table('notebook_entries').select('*')
        .order('created_at', { ascending: false }).order('id').range(from, to))).map(rows.entry).sort(newestFirst)
    },
    async searchEntries(term, signal) {
      const needle = term.trim()
      if (!needle) return []
      const pattern = '%' + needle.replace(/[\\%_]/g, character => '\\' + character) + '%'
      const entries = (column: string) => table('notebook_entries').select('*').ilike(column, pattern)
        .order('created_at', { ascending: false }).limit(searchLimit).abortSignal(signal ?? new AbortController().signal)
      const [byTitle, byContent, passages] = await Promise.all([entries('title'), entries('content'),
        table('notebook_passages').select('*').ilike('corrected_text', pattern).limit(searchLimit)
          .abortSignal(signal ?? new AbortController().signal)])
      const found = new Map<string, NotebookEntry>()
      for (const row of [...check(byTitle).data as Row[], ...check(byContent).data as Row[]]) found.set(row.id as string, rows.entry(row))
      const passageRows = (check(passages).data as Row[]).map(rows.passage)
      if (passageRows.length) {
        const viaPassage = check(await table('notebook_entries').select('*').overlaps('passage_ids', passageRows.map(passage => passage.id))
          .limit(searchLimit)).data as Row[]
        for (const row of viaPassage) found.set(row.id as string, rows.entry(row))
      }
      const byId = new Map(passageRows.map(passage => [passage.id, passage]))
      return [...found.values()].filter(entry => matchesTerm(entry, byId, needle)).sort(newestFirst).slice(0, searchLimit)
    },
    async getEntry(id) {
      const row = await entryRow(id)
      return row ? rows.entry(row) : undefined
    },
    async createEntry(input) {
      const first = input.passageIds?.[0]
      const passage = first ? check(await table('notebook_passages').select('*').eq('id', first).maybeSingle()).data as Row | null : null
      if (first && passage?.user_book_id !== input.bookId) throw new Error('That passage could not be found.')
      const time = now()
      const entry: NotebookEntry = { ...validateEntry(input, passage?.corrected_text as string | undefined), id: newId(), createdAt: time, updatedAt: time }
      check(await table('notebook_entries').insert({ ...rows.fromEntry(entry), user_id: userId }))
      return entry
    },
    async updateEntry(id, patch) {
      const row = await entryRow(id)
      if (!row) throw new Error('That Notebook entry could not be found.')
      const current = rows.entry(row)
      const next = patchEntry(current, patch, now())
      const { id: _id, user_book_id: _book, conversation_id: _conversation, created_at: _created, ...changes } = rows.fromEntry(next)
      check(await table('notebook_entries').update(changes).eq('id', id).select('id').single())
      if (current.conversationId && 'title' in patch)
        check(await table('notebook_conversations').update({ title: next.title }).eq('id', current.conversationId))
      await releasePassages(current.bookId, current.passageIds.filter(passage => !next.passageIds.includes(passage)))
      return next
    },
    async deleteEntry(id) {
      const result = check(await client.rpc('delete_notebook_entry', { target: id }))
      await removeFiles((result.data as string[] | null) ?? [])
    },

    async getPassages(ids) {
      if (!ids.length) return []
      const found = check(await table('notebook_passages').select('*').in('id', ids)).data as Row[]
      return found.map(rows.passage)
    },
    async createPassage(input) {
      const valid = validatePassage(input)
      const time = now()
      const passage: Passage = clean({ ...valid, id: newId(), createdAt: time, updatedAt: time })
      check(await table('notebook_passages').insert({ ...rows.fromPassage(passage), user_id: userId }))
      return passage
    },
    async updatePassage(id, patch) {
      const row = check(await table('notebook_passages').select('*').eq('id', id).maybeSingle()).data as Row | null
      if (!row) throw new Error('That passage could not be found.')
      const current = rows.passage(row)
      const next = patchPassage(current, patch, now())
      const { id: _id, user_book_id: _book, capture_method: _method, created_at: _created, ...changes } = rows.fromPassage(next)
      check(await table('notebook_passages').update(changes).eq('id', id).select('id').single())
      if (current.assetId && current.assetId !== next.assetId) await releaseAssets([current.assetId])
      return next
    },

    async saveAsset(bookId, blob, { width, height }) {
      const mimeType = blob.type || 'image/jpeg'
      const id = newId()
      const storagePath = userId + '/' + id + '.' + (extensions[mimeType] ?? 'jpg')
      const upload = await client.storage.from(assetBucket).upload(storagePath, blob, { contentType: mimeType, upsert: false })
      if (upload.error) throw new Error('Could not upload the photo. ' + upload.error.message)
      const createdAt = now()
      const inserted = await table('notebook_assets').insert({ id, user_id: userId, user_book_id: bookId, storage_path: storagePath,
        mime_type: mimeType, width, height, size_bytes: blob.size, created_at: createdAt })
      if (inserted.error) {
        await removeFiles([storagePath])
        throw new Error(inserted.error.message)
      }
      blobs.set(id, Promise.resolve(blob))
      return { id, mimeType, width, height, sizeBytes: blob.size, createdAt }
    },
    async getAssetBlob(id) {
      let pending = blobs.get(id)
      if (!pending) {
        pending = (async () => {
          const row = check(await table('notebook_assets').select('storage_path').eq('id', id).maybeSingle()).data as Row | null
          if (!row) return undefined
          const file = await client.storage.from(assetBucket).download(row.storage_path as string)
          if (file.error) throw new Error('Could not download the photo. ' + file.error.message)
          return file.data
        })()
        blobs.set(id, pending)
        pending.catch(() => blobs.delete(id))
      }
      return pending
    },

    discardAsset: id => releaseAssets([id]),

    async createConversation(input) {
      const valid = validateConversation(input)
      const time = now()
      const conversation: Conversation = { ...valid, id: newId(), createdAt: time, updatedAt: time }
      const entry: NotebookEntry = { id: newId(), bookId: conversation.bookId, type: 'conversation', title: conversation.title,
        passageIds: conversation.passageIds, conversationId: conversation.id, createdAt: time, updatedAt: time }
      check(await table('notebook_conversations').insert({ ...rows.fromConversation(conversation), user_id: userId }))
      const added = await table('notebook_entries').insert({ ...rows.fromEntry(entry), user_id: userId })
      if (added.error) {
        await table('notebook_conversations').delete().eq('id', conversation.id)
        throw new Error(added.error.message)
      }
      return { conversation, entry }
    },
    async getConversation(id) {
      const row = check(await table('notebook_conversations').select('*').eq('id', id).maybeSingle()).data as Row | null
      return row ? rows.conversation(row) : undefined
    },
    async bookConversation(bookId) {
      const found = (check(await table('notebook_conversations').select('*').eq('user_book_id', bookId)).data as Row[]).map(rows.conversation)
      const merged = mergeConversations(found)
      if (!merged?.extras.length) return merged?.conversation
      const { conversation, extras } = merged
      const extraIds = extras.map(extra => extra.id)
      // Each step can be repeated, so a merge cut short finishes the next time the conversation opens.
      // The extras' Notebook entries are deleted with them (the foreign key cascades); their messages move first.
      const { id: _id, user_book_id: _book, created_at: _created, ...changes } = rows.fromConversation(conversation)
      check(await table('notebook_conversations').update(changes).eq('id', conversation.id))
      check(await table('notebook_entries').update({ passage_ids: conversation.passageIds, updated_at: conversation.updatedAt }).eq('conversation_id', conversation.id))
      check(await table('notebook_messages').update({ conversation_id: conversation.id }).in('conversation_id', extraIds))
      check(await table('notebook_conversations').delete().in('id', extraIds))
      return conversation
    },
    async updateConversation(id, patch) {
      const row = check(await table('notebook_conversations').select('*').eq('id', id).maybeSingle()).data as Row | null
      if (!row) throw new Error('That conversation could not be found.')
      const current = rows.conversation(row)
      const next = patchConversation(current, patch, now())
      const { id: _id, user_book_id: _book, created_at: _created, ...changes } = rows.fromConversation(next)
      check(await table('notebook_conversations').update(changes).eq('id', id))
      check(await table('notebook_entries').update({ title: next.title, passage_ids: next.passageIds, updated_at: next.updatedAt }).eq('conversation_id', id))
      await releasePassages(next.bookId, current.passageIds.filter(passage => !next.passageIds.includes(passage)))
      return next
    },
    async listMessages(conversationId) {
      return (await allPages((from, to) => table('notebook_messages').select('*').eq('conversation_id', conversationId)
        .order('created_at').order('id').range(from, to))).map(rows.message).sort(oldestFirst)
    },
    async saveMessage(message) {
      check(await table('notebook_messages').upsert({ ...rows.fromMessage(message), user_id: userId }))
      const row = check(await table('notebook_conversations').select('passage_ids').eq('id', message.conversationId).single()).data as Row
      const passageIds = [...new Set([...(row.passage_ids as string[]), ...message.attachedPassageIds])]
      const time = now()
      check(await table('notebook_conversations').update({ passage_ids: passageIds, updated_at: time }).eq('id', message.conversationId))
      check(await table('notebook_entries').update({ passage_ids: passageIds, updated_at: time }).eq('conversation_id', message.conversationId))
    },

    async getReadingAngle(bookId) {
      const row = check(await table('reading_angles').select('*').eq('user_book_id', bookId).maybeSingle()).data as Row | null
      return row ? { bookId, text: row.text as string, enabled: row.enabled as boolean, updatedAt: row.updated_at as string } : undefined
    },
    async saveReadingAngle({ bookId, text, enabled }) {
      const angle: ReadingAngle = { bookId, text: validateAngle(text), enabled, updatedAt: now() }
      check(await table('reading_angles').upsert({ user_id: userId, user_book_id: bookId, text: angle.text, enabled, updated_at: angle.updatedAt }))
      return angle
    },

    async addUsage(record) {
      check(await table('ai_usage').upsert({
        id: record.id, user_id: userId, created_at: record.createdAt, provider: record.provider, model: record.model, tier: record.tier,
        feature: record.feature, user_book_id: record.bookId ?? null, conversation_id: record.conversationId ?? null,
        input_tokens: record.inputTokens ?? null, output_tokens: record.outputTokens ?? null, cache_read_tokens: record.cacheReadTokens ?? null,
        cache_write_tokens: record.cacheWriteTokens ?? null, reasoning_tokens: record.reasoningTokens ?? null,
        cost_usd: record.costUsd ?? null, duration_ms: record.durationMs ?? null,
      }))
    },
    async listUsage() {
      return (await allPages((from, to) => table('ai_usage').select('*').order('created_at', { ascending: false }).order('id').range(from, to)))
        .map(rows.usage)
    },

    async deleteBooks(bookIds, removeBooks) {
      const paths: string[] = []
      for (let offset = 0; offset < bookIds.length; offset += 100) {
        const assets = check(await table('notebook_assets').select('id,storage_path').in('user_book_id', bookIds.slice(offset, offset + 100))).data as Row[]
        for (const asset of assets) blobs.delete(asset.id as string)
        paths.push(...assets.map(asset => asset.storage_path as string))
      }
      // Rows cascade with the books; the files are removed afterwards.
      await removeBooks()
      for (let offset = 0; offset < paths.length; offset += 500) await removeFiles(paths.slice(offset, offset + 500))
    },
  }
}
