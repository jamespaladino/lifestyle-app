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
  it('imports browser highlights and notes once, keeping their ids', async () => {
    const legacy = [
      { id: 'h1', entry_id: 'book-a', text: 'A passage', page: 12, kind: 'highlight', note: 'Why it matters', created_at: '2026-01-02T00:00:00.000Z' },
      { id: 'n1', entry_id: 'book-a', text: 'My own thought', page: 3, kind: 'note', created_at: '2026-01-03T00:00:00.000Z' },
      { id: 'h0', entry_id: 'book-b', text: 'Old style', page: null, created_at: '2026-01-01T00:00:00.000Z' },
    ]
    const storage = { getItem: (key: string) => key === 'folio-highlights-v1:test' ? JSON.stringify(legacy) : null }
    const factory = new IDBFactory()
    const first = notebook(factory, storage)
    const entries = await first.listEntries('book-a')
    expect(entries.map(entry => [entry.id, entry.type])).toEqual([['n1', 'note'], ['h1', 'highlight']])
    expect(entries[0]).toMatchObject({ content: 'My own thought', pageNumber: 3 })
    expect(entries[1]).toMatchObject({ content: 'Why it matters', passageIds: ['h1'] })
    expect(await first.getPassages(['h1'])).toEqual([expect.objectContaining({ correctedText: 'A passage', pageNumber: 12, captureMethod: 'imported' })])

    await first.deleteEntry('n1')
    // Reopening never imports again, so deleted entries stay deleted.
    expect((await notebook(factory, storage).listAllEntries()).map(entry => entry.id).sort()).toEqual(['h0', 'h1'])
  })

  it('skips blank legacy entries', () => {
    expect(convertLegacy([{ id: 'x', entry_id: 'b', text: '  ', page: null, created_at: '' }]).entries).toEqual([])
  })
})

describe('local notebook', () => {
  it('validates entries and passages', async () => {
    const store = notebook()
    await expect(store.createEntry({ bookId: 'b', type: 'note', content: '   ' })).rejects.toThrow('Enter a note')
    await expect(store.createEntry({ bookId: 'b', type: 'highlight', content: '' })).rejects.toThrow('needs a passage')
    await expect(store.createPassage({ bookId: 'b', correctedText: 'x', captureMethod: 'manual', pageNumber: 0 })).rejects.toThrow('page')
    const passage = await store.createPassage({ bookId: 'b', correctedText: 'x', captureMethod: 'manual' })
    await expect(store.createEntry({ bookId: 'other', type: 'highlight', content: '', passageIds: [passage.id] })).rejects.toThrow('could not be found')
  })

  it('creates, edits, renames and searches entries', async () => {
    const store = notebook()
    const passage = await store.createPassage({ bookId: 'b', correctedText: '  Courage is a kind of preservation.  ', captureMethod: 'paste-text', chapter: ' IV ' })
    expect(passage).toMatchObject({ correctedText: 'Courage is a kind of preservation.', chapter: 'IV' })
    const highlight = await store.createEntry({ bookId: 'b', type: 'highlight', content: '', passageIds: [passage.id] })
    expect(highlight.title).toBe('Courage is a kind of preservation.')
    const note = await store.createEntry({ bookId: 'b', type: 'note', content: 'Compare with Aristotle on the mean.', pageNumber: 40 })

    const renamed = await store.updateEntry(note.id, { title: 'On the mean', content: 'Compare with Aristotle.', pageNumber: undefined })
    expect(renamed).toMatchObject({ title: 'On the mean', content: 'Compare with Aristotle.' })
    expect(renamed).not.toHaveProperty('pageNumber')
    await expect(store.updateEntry(note.id, { title: ' ' })).rejects.toThrow('Enter a title')

    const corrected = await store.updatePassage(passage.id, { correctedText: 'Courage is a kind of salvation.', chapter: undefined })
    expect(corrected).not.toHaveProperty('chapter')
    expect((await store.searchEntries('salvation')).map(entry => entry.id)).toEqual([highlight.id])
    expect((await store.searchEntries('ARISTOTLE')).map(entry => entry.id)).toEqual([note.id])
    expect(await store.searchEntries('  ')).toEqual([])
  })

  it('colours highlights and switches them between quoting a passage and a note alone', async () => {
    const store = notebook()
    await expect(store.createEntry({ bookId: 'b', type: 'note', content: 'x', color: 'orange' as never })).rejects.toThrow('colours')
    const note = await store.createEntry({ bookId: 'b', type: 'note', content: 'My thought', pageNumber: 4, color: 'green' })
    expect(note.color).toBe('green')
    const passage = await store.createPassage({ bookId: 'b', correctedText: 'The words', captureMethod: 'manual', pageNumber: 4 })
    const quoting = await store.updateEntry(note.id, { type: 'highlight', passageIds: [passage.id], pageNumber: undefined, color: 'blue' })
    expect(quoting).toMatchObject({ type: 'highlight', passageIds: [passage.id], color: 'blue', content: 'My thought' })
    expect(quoting.pageNumber).toBeUndefined()
    const alone = await store.updateEntry(note.id, { type: 'note', passageIds: [], content: 'My thought', pageNumber: 4 })
    expect(alone).toMatchObject({ type: 'note', passageIds: [], pageNumber: 4, color: 'blue' })
    // The passage nothing quotes any more is removed.
    expect(await store.getPassages([passage.id])).toEqual([])
    const { conversation } = await store.createConversation({ bookId: 'b', title: 'Q', passageIds: [], readingAngleEnabled: false, libraryContextEnabled: false })
    const talk = (await store.listEntries('b')).find(entry => entry.conversationId === conversation.id)!
    await expect(store.updateEntry(talk.id, { type: 'note' })).rejects.toThrow('conversation')
  })

  it('shares passages and photos between entries and deletes them only when unused', async () => {
    const store = notebook()
    const asset = await store.saveAsset('b', photo(), { width: 1200, height: 1600 })
    expect(asset).toMatchObject({ mimeType: 'image/jpeg', sizeBytes: 4, width: 1200 })
    expect(await (await store.getAssetBlob(asset.id))?.arrayBuffer()).toEqual(new Uint8Array([1, 2, 3, 4]).buffer)

    const passage = await store.createPassage({ bookId: 'b', correctedText: 'Shared words', captureMethod: 'camera', assetId: asset.id,
      originalOcrText: 'Shared wcrds', recognition: { engine: 'tesseract', language: 'eng', confidence: 81 } })
    const highlight = await store.createEntry({ bookId: 'b', type: 'highlight', content: 'Mine', passageIds: [passage.id] })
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

  it('saves reading angles and usage records', async () => {
    const store = notebook()
    expect(await store.getReadingAngle('b')).toBeUndefined()
    await store.saveReadingAngle({ bookId: 'b', text: '  Read as an actor studying behaviour. ', enabled: true })
    expect(await store.getReadingAngle('b')).toMatchObject({ text: 'Read as an actor studying behaviour.', enabled: true })
    await expect(store.saveReadingAngle({ bookId: 'b', text: 'x'.repeat(601), enabled: true })).rejects.toThrow('600')

    await store.addUsage({ id: 'u1', createdAt: '2026-01-01T00:00:00.000Z', provider: 'anthropic', model: 'm', tier: 'standard', feature: 'chat', costUsd: 0.001 })
    await store.addUsage({ id: 'u2', createdAt: '2026-01-02T00:00:00.000Z', provider: 'anthropic', model: 'm', tier: 'deep', feature: 'chat', costUsd: 0.02 })
    expect((await store.listUsage()).map(record => record.id)).toEqual(['u2', 'u1'])
  })

  it('removes a book’s Notebook only after the book itself is removed', async () => {
    const store = notebook()
    const asset = await store.saveAsset('b', photo(), { width: 10, height: 10 })
    const passage = await store.createPassage({ bookId: 'b', correctedText: 'Text', captureMethod: 'camera', assetId: asset.id })
    await store.createEntry({ bookId: 'b', type: 'highlight', content: '', passageIds: [passage.id] })
    await store.createConversation({ bookId: 'b', title: 'Q', passageIds: [], readingAngleEnabled: true, libraryContextEnabled: false })
    await store.saveReadingAngle({ bookId: 'b', text: 'Angle', enabled: true })
    const kept = await store.createEntry({ bookId: 'other', type: 'note', content: 'Stays' })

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

describe('supabase rows', () => {
  it('round-trips records through their row shapes', () => {
    const time = '2026-01-01T00:00:00.000Z'
    const passage = { id: 'p', bookId: 'b', correctedText: 'T', captureMethod: 'camera' as const, pageNumber: 4, createdAt: time, updatedAt: time }
    expect(rows.passage(rows.fromPassage(passage))).toEqual(passage)
    const entry = { id: 'e', bookId: 'b', type: 'note' as const, title: 'N', content: 'N', passageIds: [], chapter: 'II', createdAt: time, updatedAt: time }
    expect(rows.entry(rows.fromEntry(entry))).toEqual(entry)
    const saved: Message = { id: 'm', conversationId: 'c', role: 'assistant', content: 'A', attachedPassageIds: [], model: 'x', modelTier: 'deep',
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
