import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it, vi } from 'vitest'
import { convertLegacy, createLocalNotebook } from '../src/notebook/local'
import { deriveTitle } from '../src/notebook/repository'
import { rows } from '../src/notebook/supabase'
import type { Message } from '../src/notebook/types'

const empty = { getItem: () => null }
const notebook = (factory = new IDBFactory(), storage: Pick<Storage, 'getItem'> = empty) => createLocalNotebook('test', { factory, storage })
const photo = () => new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/jpeg' })

function message(conversationId: string, role: Message['role'], content: string, createdAt: string, attachedPassageIds: string[] = []): Message {
  return { id: crypto.randomUUID(), conversationId, role, content, attachedPassageIds, createdAt }
}

describe('notebook titles', () => {
  it('derives a short title from text at a word boundary', () => {
    expect(deriveTitle('  Short   line ')).toBe('Short line')
    const title = deriveTitle('The unexamined life is not worth living, said Socrates at his trial before the Athenian jury.', 40)
    expect(title.length).toBeLessThanOrEqual(41)
    expect(title).toBe('The unexamined life is not worth living…')
  })
})

describe('legacy highlights', () => {
  it('imports browser highlights once, keeping their ids and dropping notes', async () => {
    const legacy = [
      { id: 'h1', entry_id: 'book-a', text: 'A passage', page: 12, kind: 'highlight', note: 'Why it matters', created_at: '2026-01-02T00:00:00.000Z' },
      { id: 'n1', entry_id: 'book-a', text: 'My own thought', page: 3, kind: 'note', created_at: '2026-01-03T00:00:00.000Z' },
      { id: 'h0', entry_id: 'book-b', text: 'Old style', page: null, created_at: '2026-01-01T00:00:00.000Z' },
    ]
    const storage = { getItem: (key: string) => key === 'folio-highlights-v1:test' ? JSON.stringify(legacy) : null }
    const factory = new IDBFactory()
    const first = notebook(factory, storage)
    const entries = await first.listEntries('book-a')
    expect(entries.map(entry => [entry.id, entry.type])).toEqual([['h1', 'highlight']])
    expect(entries[0]).toMatchObject({ passageIds: ['h1'] })
    expect(entries[0]).not.toHaveProperty('content')
    expect(await first.getPassages(['h1'])).toEqual([expect.objectContaining({ correctedText: 'A passage', pageNumber: 12, captureMethod: 'imported' })])

    await first.deleteEntry('h0')
    // Reopening never imports again, so deleted entries stay deleted.
    expect((await notebook(factory, storage).listAllEntries()).map(entry => entry.id)).toEqual(['h1'])
  })

  it('skips blank legacy entries', () => {
    expect(convertLegacy([{ id: 'x', entry_id: 'b', text: '  ', page: null, created_at: '' }]).entries).toEqual([])
  })
})

describe('local notebook', () => {
  it('validates entries and passages', async () => {
    const store = notebook()
    await expect(store.createEntry({ bookId: 'b', passageIds: [] })).rejects.toThrow('needs a passage')
    await expect(store.createPassage({ bookId: 'b', correctedText: 'x', captureMethod: 'manual', pageNumber: 0 })).rejects.toThrow('page')
    const passage = await store.createPassage({ bookId: 'b', correctedText: 'x', captureMethod: 'manual' })
    await expect(store.createEntry({ bookId: 'other', passageIds: [passage.id] })).rejects.toThrow('could not be found')
  })

  it('creates, edits, renames and searches entries', async () => {
    const store = notebook()
    const passage = await store.createPassage({ bookId: 'b', correctedText: '  Courage is a kind of preservation.  ', captureMethod: 'paste-text', chapter: ' IV ' })
    expect(passage).toMatchObject({ correctedText: 'Courage is a kind of preservation.', chapter: 'IV' })
    const highlight = await store.createEntry({ bookId: 'b', passageIds: [passage.id] })
    expect(highlight).toMatchObject({ type: 'highlight', title: 'Courage is a kind of preservation.' })
    const other = await store.createPassage({ bookId: 'b', correctedText: 'Compare with Aristotle on the mean.', captureMethod: 'manual', pageNumber: 40 })
    const second = await store.createEntry({ bookId: 'b', passageIds: [other.id] })

    expect(await store.updateEntry(second.id, { title: 'On the mean' })).toMatchObject({ title: 'On the mean' })
    await expect(store.updateEntry(second.id, { title: ' ' })).rejects.toThrow('Enter a title')
    await expect(store.updateEntry(second.id, { passageIds: [] })).rejects.toThrow('needs a passage')

    const corrected = await store.updatePassage(passage.id, { correctedText: 'Courage is a kind of salvation.', chapter: undefined })
    expect(corrected).not.toHaveProperty('chapter')
    expect((await store.searchEntries('salvation')).map(entry => entry.id)).toEqual([highlight.id])
    expect((await store.searchEntries('ARISTOTLE')).map(entry => entry.id)).toEqual([second.id])
    expect(await store.searchEntries('  ')).toEqual([])
  })

  it('shares passages and photos between entries and deletes them only when unused', async () => {
    const store = notebook()
    const asset = await store.saveAsset('b', photo(), { width: 1200, height: 1600 })
    expect(asset).toMatchObject({ mimeType: 'image/jpeg', sizeBytes: 4, width: 1200 })
    expect(await (await store.getAssetBlob(asset.id))?.arrayBuffer()).toEqual(new Uint8Array([1, 2, 3, 4]).buffer)

    const passage = await store.createPassage({ bookId: 'b', correctedText: 'Shared words', captureMethod: 'camera', assetId: asset.id,
      originalOcrText: 'Shared wcrds', recognition: { engine: 'tesseract', language: 'eng', confidence: 81 } })
    const highlight = await store.createEntry({ bookId: 'b', passageIds: [passage.id] })
    const { conversation, entry } = await store.createConversation({ bookId: 'b', title: 'What does this mean?', passageIds: [passage.id],
      readingAngleEnabled: true, libraryContextEnabled: false })
    expect(entry).toMatchObject({ type: 'conversation', conversationId: conversation.id, passageIds: [passage.id] })

    await store.deleteEntry(highlight.id)
    expect(await store.getPassages([passage.id])).toHaveLength(1)
    expect(await store.getAssetBlob(asset.id)).toBeDefined()

    await store.saveMessage(message(conversation.id, 'user', 'Explain', '2026-01-01T00:00:00.000Z', [passage.id]))
    await store.deleteEntry(entry.id)
    expect(await store.getConversation(conversation.id)).toBeUndefined()
    expect(await store.listMessages(conversation.id)).toEqual([])
    expect(await store.getPassages([passage.id])).toEqual([])
    expect(await store.getAssetBlob(asset.id)).toBeUndefined()
  })

  it('deletes a removed photo but keeps the passage text', async () => {
    const store = notebook()
    const asset = await store.saveAsset('b', photo(), { width: 10, height: 10 })
    const passage = await store.createPassage({ bookId: 'b', correctedText: 'Text', captureMethod: 'upload', assetId: asset.id })
    const updated = await store.updatePassage(passage.id, { assetId: undefined })
    expect(updated).not.toHaveProperty('assetId')
    expect(updated.correctedText).toBe('Text')
    expect(await store.getAssetBlob(asset.id)).toBeUndefined()
  })

  it('keeps conversations, their entries and messages in step', async () => {
    const store = notebook()
    const { conversation, entry } = await store.createConversation({ bookId: 'b', title: 'First question', passageIds: [],
      readingAngleEnabled: false, libraryContextEnabled: false })
    const passage = await store.createPassage({ bookId: 'b', correctedText: 'Later passage', captureMethod: 'manual' })
    await store.saveMessage(message(conversation.id, 'assistant', 'Second', '2026-01-01T00:00:02.000Z'))
    await store.saveMessage(message(conversation.id, 'user', 'First', '2026-01-01T00:00:01.000Z', [passage.id]))
    expect((await store.listMessages(conversation.id)).map(item => item.content)).toEqual(['First', 'Second'])
    expect((await store.getConversation(conversation.id))?.passageIds).toEqual([passage.id])
    expect((await store.getEntry(entry.id))?.passageIds).toEqual([passage.id])

    await store.updateEntry(entry.id, { title: 'Renamed' })
    expect((await store.getConversation(conversation.id))?.title).toBe('Renamed')
    await store.updateConversation(conversation.id, { title: 'Renamed again', libraryContextEnabled: true })
    expect(await store.getEntry(entry.id)).toMatchObject({ title: 'Renamed again' })
    await expect(store.saveMessage(message('missing', 'user', 'x', '2026-01-01T00:00:00.000Z'))).rejects.toThrow('could not be found')
  })

  it('merges a book’s conversations into its oldest one', async () => {
    const store = notebook()
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const at = (day: number) => { vi.setSystemTime(new Date(`2026-01-0${day}T00:00:00.000Z`)); return `2026-01-0${day}T00:00:01.000Z` }
      const start = (bookId: string, title: string, angle: boolean) =>
        store.createConversation({ bookId, title, passageIds: [], readingAngleEnabled: angle, libraryContextEnabled: angle })
      at(1)
      const first = await start('b', 'First', false)
      const quoted = await store.createPassage({ bookId: 'b', correctedText: 'Quoted later', captureMethod: 'manual' })
      await store.saveMessage(message(first.conversation.id, 'user', 'A', at(1)))
      at(2)
      const second = await start('b', 'Second', true)
      await store.saveMessage(message(second.conversation.id, 'user', 'B', at(2), [quoted.id]))
      const other = await start('c', 'Other book', false)
      // The second conversation is changed last, so its settings win even though the first has the latest message.
      await store.saveMessage(message(first.conversation.id, 'user', 'C', at(3)))
      at(4)
      await store.updateConversation(second.conversation.id, { libraryContextEnabled: true })

      const merged = await store.bookConversation('b')
      expect(merged).toMatchObject({ id: first.conversation.id, passageIds: [quoted.id],
        readingAngleEnabled: true, libraryContextEnabled: true })
      expect((await store.listMessages(first.conversation.id)).map(item => item.content)).toEqual(['A', 'B', 'C'])
      expect(await store.getConversation(second.conversation.id)).toBeUndefined()
      expect(await store.getEntry(second.entry.id)).toBeUndefined()
      expect((await store.getEntry(first.entry.id))?.passageIds).toEqual([quoted.id])
      expect(await store.getPassages([quoted.id])).toHaveLength(1)
      // Opening it again changes nothing; other books and books without a conversation are untouched.
      expect(await store.bookConversation('b')).toEqual(merged)
      expect(await store.bookConversation('c')).toMatchObject({ id: other.conversation.id })
      expect(await store.bookConversation('none')).toBeUndefined()
    } finally { vi.useRealTimers() }
  })

  it('saves reading angles and usage records', async () => {
    const store = notebook()
    expect(await store.getReadingAngle('b')).toBeUndefined()
    await store.saveReadingAngle({ bookId: 'b', text: '  Read as an actor studying behaviour. ', enabled: true })
    expect(await store.getReadingAngle('b')).toMatchObject({ text: 'Read as an actor studying behaviour.', enabled: true })
    await expect(store.saveReadingAngle({ bookId: 'b', text: 'x'.repeat(601), enabled: true })).rejects.toThrow('600')

    await store.addUsage({ id: 'u1', createdAt: '2026-01-01T00:00:00.000Z', provider: 'anthropic', model: 'm', tier: 'standard', feature: 'chat', costUsd: 0.001 })
    await store.addUsage({ id: 'u2', createdAt: '2026-01-02T00:00:00.000Z', provider: 'anthropic', model: 'm', tier: 'standard', feature: 'chat', costUsd: 0.02 })
    expect((await store.listUsage()).map(record => record.id)).toEqual(['u2', 'u1'])
  })

  it('removes a book’s Notebook only after the book itself is removed', async () => {
    const store = notebook()
    const asset = await store.saveAsset('b', photo(), { width: 10, height: 10 })
    const passage = await store.createPassage({ bookId: 'b', correctedText: 'Text', captureMethod: 'camera', assetId: asset.id })
    await store.createEntry({ bookId: 'b', passageIds: [passage.id] })
    await store.createConversation({ bookId: 'b', title: 'Q', passageIds: [], readingAngleEnabled: true, libraryContextEnabled: false })
    await store.saveReadingAngle({ bookId: 'b', text: 'Angle', enabled: true })
    const kept = await store.createEntry({ bookId: 'other', passageIds: [(await store.createPassage({ bookId: 'other', correctedText: 'Stays', captureMethod: 'manual' })).id] })

    await expect(store.deleteBooks(['b'], async () => { throw new Error('offline') })).rejects.toThrow('offline')
    expect(await store.listEntries('b')).toHaveLength(2)

    const removeBooks = vi.fn(async () => {})
    await store.deleteBooks(['b'], removeBooks)
    expect(removeBooks).toHaveBeenCalledOnce()
    expect(await store.listEntries('b')).toEqual([])
    expect(await store.getAssetBlob(asset.id)).toBeUndefined()
    expect(await store.getReadingAngle('b')).toBeUndefined()
    expect((await store.listAllEntries()).map(entry => entry.id)).toEqual([kept.id])
  })
})

describe('removing notes', () => {
  it('deletes note entries and strips note fields when an old Notebook is opened', async () => {
    const factory = new IDBFactory()
    const time = '2026-01-01T00:00:00.000Z'
    await new Promise<void>((resolve, reject) => {
      const open = factory.open('folio-notebook:test', 1)
      open.onupgradeneeded = () => {
        const db = open.result
        // The version 1 layout, as it shipped.
        db.createObjectStore('assets', { keyPath: 'id' })
        for (const name of ['passages', 'entries', 'conversations']) db.createObjectStore(name, { keyPath: 'id' }).createIndex('bookId', 'bookId')
        db.createObjectStore('messages', { keyPath: 'id' }).createIndex('conversationId', 'conversationId')
        db.createObjectStore('angles', { keyPath: 'bookId' })
        db.createObjectStore('usage', { keyPath: 'id' }).createIndex('createdAt', 'createdAt')
        db.createObjectStore('meta', { keyPath: 'key' })
        const tx = open.transaction!
        tx.objectStore('meta').put({ key: 'legacy-import', at: time, count: 0 })
        tx.objectStore('passages').put({ id: 'p', bookId: 'b', correctedText: 'Words', captureMethod: 'manual', createdAt: time, updatedAt: time })
        tx.objectStore('entries').put({ id: 'h', bookId: 'b', type: 'highlight', title: 'Words', content: 'Mine', passageIds: ['p'], chapter: 'II', createdAt: time, updatedAt: time })
        tx.objectStore('entries').put({ id: 'n', bookId: 'b', type: 'note', title: 'Thought', content: 'Thought', passageIds: [], pageNumber: 3, createdAt: time, updatedAt: time })
        tx.objectStore('conversations').put({ id: 'c', bookId: 'b', title: 'Q', passageIds: [], contextEntryIds: ['n'], readingAngleEnabled: false, libraryContextEnabled: false, createdAt: time, updatedAt: time })
      }
      open.onsuccess = () => { open.result.close(); resolve() }
      open.onerror = () => reject(open.error)
    })
    const store = notebook(factory)
    const entries = await store.listAllEntries()
    expect(entries.map(entry => entry.id)).toEqual(['h'])
    expect(entries[0]).not.toHaveProperty('content')
    expect(entries[0]).not.toHaveProperty('chapter')
    expect(await store.getConversation('c')).not.toHaveProperty('contextEntryIds')
  })
})

describe('supabase rows', () => {
  it('round-trips records through their row shapes', () => {
    const time = '2026-01-01T00:00:00.000Z'
    const passage = { id: 'p', bookId: 'b', correctedText: 'T', captureMethod: 'camera' as const, pageNumber: 4, createdAt: time, updatedAt: time }
    expect(rows.passage(rows.fromPassage(passage))).toEqual(passage)
    const entry = { id: 'e', bookId: 'b', type: 'highlight' as const, title: 'N', passageIds: ['p'], createdAt: time, updatedAt: time }
    expect(rows.entry(rows.fromEntry(entry))).toEqual(entry)
    const saved: Message = { id: 'm', conversationId: 'c', role: 'assistant', content: 'A', attachedPassageIds: [], model: 'x', modelTier: 'standard',
      usage: { inputTokens: 10, outputTokens: 5 }, createdAt: time }
    expect(rows.message(rows.fromMessage(saved))).toEqual(saved)
    expect(rows.usage({ id: 'u', created_at: time, provider: 'p', model: 'm', tier: 'standard', feature: 'chat', cost_usd: '0.001200' }))
      .toEqual({ id: 'u', createdAt: time, provider: 'p', model: 'm', tier: 'standard', feature: 'chat', costUsd: 0.0012 })
  })
})

describe('discarding photos', () => {
  it('deletes only photos no passage uses', async () => {
    const store = notebook()
    const unused = await store.saveAsset('b', photo(), { width: 1, height: 1 })
    const used = await store.saveAsset('b', photo(), { width: 1, height: 1 })
    await store.createPassage({ bookId: 'b', correctedText: 'T', captureMethod: 'camera', assetId: used.id })
    await store.discardAsset(unused.id)
    await store.discardAsset(used.id)
    expect(await store.getAssetBlob(unused.id)).toBeUndefined()
    expect(await store.getAssetBlob(used.id)).toBeDefined()
  })
})
