import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'
import { collectNotebook, conversationMarkdown, matchBooks, notebookMarkdown, parseBackup, restoreNotebook } from '../src/notebook/backup'
import { createLocalNotebook } from '../src/notebook/local'
import type { Entry } from '../src/library'

const empty = { getItem: () => null }
const notebook = () => createLocalNotebook('test', { factory: new IDBFactory(), storage: empty })
const book = (id: string, title: string, author: string) => ({ id, status: 'finished', book: { title, authors: [author] } }) as unknown as Entry

async function filled() {
  const repo = notebook()
  const asset = await repo.saveAsset('book-a', new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }), { width: 10, height: 20 })
  const passage = await repo.createPassage({ bookId: 'book-a', correctedText: 'The unexamined life\nis not worth living.', captureMethod: 'camera', assetId: asset.id, pageNumber: 38 })
  await repo.createEntry({ bookId: 'book-a', type: 'highlight', content: 'Why this matters', passageIds: [passage.id] })
  const { conversation } = await repo.createConversation({ bookId: 'book-a', title: 'What is he arguing?', passageIds: [passage.id], readingAngleEnabled: true, libraryContextEnabled: false })
  await repo.saveMessage({ id: 'q1', conversationId: conversation.id, role: 'user', content: 'What is he arguing?', attachedPassageIds: [passage.id], createdAt: '2026-01-01T00:00:00.000Z' })
  await repo.saveMessage({ id: 'a1', conversationId: conversation.id, role: 'assistant', content: 'That reflection gives life meaning.', attachedPassageIds: [], createdAt: '2026-01-01T00:00:01.000Z' })
  await repo.saveReadingAngle({ bookId: 'book-a', text: 'Apply it daily', enabled: true })
  await repo.createEntry({ bookId: 'book-b', type: 'note', content: 'Another book' })
  return repo
}

describe('notebook backup', () => {
  it('collects one book’s entries, passages, conversation, messages, angle and photos', async () => {
    const backup = await collectNotebook(await filled(), [book('book-a', 'Apology', 'Plato')], { bookIds: ['book-a'], photos: true })
    expect(backup.entries).toHaveLength(2)
    expect(backup.passages).toHaveLength(1)
    expect(backup.messages.map(message => message.id)).toEqual(expect.arrayContaining(['q1', 'a1']))
    expect(backup.readingAngles).toEqual([expect.objectContaining({ text: 'Apply it daily' })])
    expect(backup.assets).toEqual([expect.objectContaining({ id: backup.passages[0].assetId, mimeType: 'image/jpeg', data: 'AQID' })])
    expect(backup.books).toEqual([{ id: 'book-a', title: 'Apology', authors: ['Plato'] }])
  })

  it('writes Markdown that keeps the author’s words, notes and AI answers apart', async () => {
    const backup = await collectNotebook(await filled(), [book('book-a', 'Apology', 'Plato')], { bookIds: ['book-a'] })
    const markdown = notebookMarkdown(backup, backup.books[0])
    expect(markdown).toContain('# Apology')
    expect(markdown).toContain('**Reading angle:** Apply it daily')
    expect(markdown).toContain('> The unexamined life\n> is not worth living.')
    expect(markdown).toContain('**Note:** Why this matters')
    expect(markdown).toContain('**You:** What is he arguing?')
    expect(markdown).toContain('**Companion (AI):**\n\nThat reflection gives life meaning.')
    expect(conversationMarkdown(backup.conversations[0], backup.messages, backup.passages)).toContain('— p. 38')
  })

  it('restores into another library by title and author, with new ids and the photo', async () => {
    const backup = parseBackup(JSON.stringify(await collectNotebook(await filled(), [book('book-a', 'Apology', 'Plato'), book('book-b', 'Missing', 'Nobody')], { photos: true })))
    const target = notebook()
    const library = [book('other-id', 'Apology', 'Plato')]
    expect(matchBooks(backup, library).get('book-a')).toBe('other-id')
    expect(await restoreNotebook(target, backup, library)).toEqual({ restored: 2, skipped: 1 })
    const entries = await target.listEntries('other-id')
    expect(entries.map(entry => entry.type).sort()).toEqual(['conversation', 'highlight'])
    const highlight = entries.find(entry => entry.type === 'highlight')!
    const [passage] = await target.getPassages(highlight.passageIds)
    expect(passage).toMatchObject({ bookId: 'other-id', correctedText: 'The unexamined life\nis not worth living.', pageNumber: 38 })
    expect(passage.id).not.toBe(backup.passages[0].id)
    expect(await target.getAssetBlob(passage.assetId!)).toBeDefined()
    const conversation = entries.find(entry => entry.type === 'conversation')!
    const messages = await target.listMessages(conversation.conversationId!)
    expect(messages.map(message => message.content)).toEqual(['What is he arguing?', 'That reflection gives life meaning.'])
    expect(messages[0].attachedPassageIds).toEqual([passage.id])
    expect((await target.getReadingAngle('other-id'))?.text).toBe('Apply it daily')
  })

  it('rejects files that aren’t a Notebook backup', () => {
    expect(() => parseBackup('{"library": []}')).toThrow('isn’t a Folio Notebook backup')
    expect(() => parseBackup('not json')).toThrow('isn’t a Folio Notebook backup')
  })
})
