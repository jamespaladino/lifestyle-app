// The companion server, run against mock and test providers only: no request here reaches a paid API.
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createBudget } from '../server/budget.ts'
import { createCompanion, type Middleware } from '../server/companion.ts'
import { costOf, worstCaseCost } from '../server/pricing.ts'
import { mockProvider, type ChatProvider } from '../server/providers.ts'
import { contextBlock, recentTurns } from '../src/ai/prompt.ts'
import type { ChatEvent, ChatRequest } from '../src/ai/types.ts'

const request: ChatRequest = {
  tier: 'standard',
  feature: 'conversation',
  conversationId: 'c1',
  book: { title: 'Meditations', authors: ['Marcus Aurelius'] },
  context: [{ kind: 'passage', text: 'You have power over your mind, not outside events.', pageNumber: 12 }],
  messages: [{ role: 'user', content: 'What does this mean?' }],
}

const testProvider: ChatProvider = {
  name: 'test',
  async stream(_request, onText) {
    onText('An answer.')
    return { model: 'claude-haiku-5-5', inputTokens: 1000, outputTokens: 2000, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 500 }
  },
  async readImage() {
    return { text: 'Page text.', model: 'claude-haiku-5-5', inputTokens: 1600, outputTokens: 400, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 }
  },
}
const photo = { image: Buffer.from('not really a jpeg').toString('base64'), mediaType: 'image/jpeg', bookId: 'b1' }

let dir: string
let server: Server | undefined
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'folio-companion-')) })
afterEach(async () => {
  server?.closeAllConnections()
  await new Promise(resolve => server ? server.close(resolve) : resolve(undefined))
  server = undefined
  await rm(dir, { recursive: true, force: true })
})

// Serves the middleware on a free port. `remote` makes every request look like it came from another device.
async function serve(middleware: Middleware, { remote = false } = {}) {
  server = createServer((req, res) => {
    if (remote) Object.defineProperty(req.socket, 'remoteAddress', { value: '192.168.1.50', configurable: true })
    middleware(req, res, () => { res.statusCode = 404; res.end() })
  })
  await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${(server!.address() as AddressInfo).port}/api/companion`
}

const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })

async function events(response: Response) {
  return (await response.text()).trim().split('\n').map(line => JSON.parse(line) as ChatEvent)
}

describe('companion server', () => {
  it('streams a mock answer to this computer without touching the ledger', async () => {
    const url = await serve(createCompanion({ env: { FOLIO_DATA_DIR: dir }, provider: mockProvider({ delayMs: 0 }) }))
    const status = await (await fetch(url + '/status')).json()
    expect(status).toMatchObject({ available: true, locked: false, provider: 'mock' })

    const response = await post(url + '/chat', request)
    expect(response.headers.get('content-type')).toContain('application/x-ndjson')
    const all = await events(response)
    const text = all.filter(event => event.type === 'text').map(event => event.type === 'text' ? event.text : '').join('')
    expect(text).toContain('What does this mean?')
    expect(all.at(-1)).toMatchObject({ type: 'done', provider: 'mock', tier: 'standard', usage: { costUsd: 0 } })
    await expect(readFile(join(dir, 'ai-ledger.json'))).rejects.toThrow()
  })

  it('says when no provider is configured', async () => {
    const url = await serve(createCompanion({ env: { FOLIO_DATA_DIR: dir } }))
    expect(await (await fetch(url + '/status')).json()).toMatchObject({ available: false })
    const response = await post(url + '/chat', request)
    expect(response.status).toBe(503)
  })

  it('refuses requests from other sites and malformed requests', async () => {
    const url = await serve(createCompanion({ env: { FOLIO_DATA_DIR: dir }, provider: mockProvider({ delayMs: 0 }) }))
    expect((await post(url + '/chat', request, { Origin: 'https://evil.example' })).status).toBe(403)
    expect((await post(url + '/chat', request, { 'Sec-Fetch-Site': 'cross-site' })).status).toBe(403)
    expect((await post(url + '/chat', { ...request, messages: [] })).status).toBe(400)
    expect((await post(url + '/chat', { ...request, messages: [{ role: 'assistant', content: 'Hi' }] })).status).toBe(400)
  })

  it('locks other devices until they enter the access code', async () => {
    const url = await serve(createCompanion({ env: { FOLIO_DATA_DIR: dir, FOLIO_ACCESS_TOKEN: 'correct horse' }, provider: mockProvider({ delayMs: 0 }) }), { remote: true })
    expect(await (await fetch(url + '/status')).json()).toMatchObject({ locked: true })
    expect((await post(url + '/chat', request)).status).toBe(401)
    expect((await post(url + '/session', { token: 'wrong' })).status).toBe(401)

    const unlocked = await post(url + '/session', { token: 'correct horse' })
    expect(unlocked.status).toBe(200)
    const cookie = unlocked.headers.get('set-cookie')!
    expect(cookie).toContain('HttpOnly')
    const pair = cookie.split(';')[0]
    expect((await post(url + '/chat', request, { Cookie: pair })).status).toBe(200)
  })

  it('keeps other devices out entirely when no access code is set', async () => {
    const url = await serve(createCompanion({ env: { FOLIO_DATA_DIR: dir }, provider: mockProvider({ delayMs: 0 }) }), { remote: true })
    expect((await post(url + '/session', { token: 'anything' })).status).toBe(403)
    expect((await post(url + '/chat', request)).status).toBe(401)
  })

  it('records reported cost and blocks requests once the budget is spent', async () => {
    const budget = createBudget({ file: join(dir, 'ai-ledger.json'), limitUsd: 0.0018 })
    const url = await serve(createCompanion({ env: {}, provider: testProvider, budget }))
    const first = await events(await post(url + '/chat', request))
    expect(first.at(-1)).toMatchObject({ type: 'done', model: 'claude-haiku-5-5', usage: { costUsd: 0.0011, reasoningTokens: 500 } })
    const ledger = JSON.parse(await readFile(join(dir, 'ai-ledger.json'), 'utf8'))
    expect(Object.values(ledger.months)).toEqual([{ spentUsd: 0.0011, requests: 1 }])

    const second = await post(url + '/chat', request)
    expect(second.status).toBe(402)
    expect((await second.json()).error).toContain('budget')
  })

  it('reads a photo only when asked, and records it as photo reading', async () => {
    const budget = createBudget({ file: join(dir, 'ai-ledger.json'), limitUsd: 1 })
    const url = await serve(createCompanion({ env: {}, provider: testProvider, budget }))
    const response = await post(url + '/read-image', photo)
    expect(await response.json()).toMatchObject({ text: 'Page text.', usage: { costUsd: 0.00036 } })
    expect((await post(url + '/read-image', { ...photo, mediaType: 'image/gif' })).status).toBe(400)
    expect((await post(url + '/read-image', { ...photo, image: 'not base64!' })).status).toBe(400)
    await events(await post(url + '/chat', { ...request, bookId: 'b1' }))

    const usage = await (await fetch(url + '/usage')).json()
    expect(usage).toMatchObject({ limitUsd: 1, requests: 2, conversations: 1, canEditBudget: true })
    expect(usage.monthUsd).toBeCloseTo(0.00146)
    expect(usage.todayUsd).toBeCloseTo(0.00146)
    expect(usage.perConversationUsd).toBeCloseTo(0.0011)
    expect(usage.byFeature.map((group: { name: string }) => group.name)).toEqual(['conversation', 'image-reading'])
  })

  it('lets only this computer change the budget, and enforces the new one', async () => {
    const budget = createBudget({ file: join(dir, 'ai-ledger.json'), limitUsd: 5 })
    const local = await serve(createCompanion({ env: {}, provider: testProvider, budget }))
    const changed = await post(local + '/budget', { limitUsd: 0.001 })
    expect(await changed.json()).toMatchObject({ limitUsd: 0 })
    expect((await post(local + '/budget', { limitUsd: -1 })).status).toBe(400)
    expect((await post(local + '/chat', request)).status).toBe(402)
    expect(JSON.parse(await readFile(join(dir, 'ai-ledger.json'), 'utf8'))).toMatchObject({ limitUsd: 0 })
  })

  it('refuses budget changes from other devices', async () => {
    const env = { FOLIO_DATA_DIR: dir, FOLIO_ACCESS_TOKEN: 'correct horse' }
    const url = await serve(createCompanion({ env, provider: mockProvider({ delayMs: 0 }) }), { remote: true })
    expect((await fetch(url + '/usage')).status).toBe(401)
    const pair = (await post(url + '/session', { token: 'correct horse' })).headers.get('set-cookie')!.split(';')[0]
    expect(await (await fetch(url + '/usage', { headers: { Cookie: pair } })).json()).toMatchObject({ canEditBudget: false })
    expect((await post(url + '/budget', { limitUsd: 100 }, { Cookie: pair })).status).toBe(403)
  })
})

describe('budget', () => {
  it('reads ledgers written before the full request history was kept', async () => {
    const file = join(dir, 'ledger.json')
    await writeFile(file, JSON.stringify({ months: { '2026-11': { spentUsd: 0.5, requests: 1 } },
      recent: [{ at: '2026-11-02T10:00:00Z', model: 'claude-haiku-5-5', feature: 'conversation', costUsd: 0.5 }] }))
    const budget = createBudget({ file, limitUsd: 5, now: () => new Date('2026-12-10T12:00:00') })
    expect(await budget.summary()).toMatchObject({ totalUsd: 0.5, monthUsd: 0, requests: 1, byModel: [{ name: 'claude-haiku-5-5', costUsd: 0.5 }] })
  })

  it('holds back concurrent reservations', async () => {
    const budget = createBudget({ file: join(dir, 'ledger.json'), limitUsd: 1 })
    const settle = await budget.reserve(0.6)
    await expect(budget.reserve(0.6)).rejects.toThrow('budget')
    await settle()
    await expect(budget.reserve(0.6)).resolves.toBeTypeOf('function')
  })
})

describe('pricing', () => {
  it('prices reasoning once, as part of output', () => {
    expect(costOf('claude-haiku-5-5', { inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadTokens: 1_000_000, cacheWriteTokens: 0 })).toBeCloseTo(0.61)
  })
  it('reserves at least the full output allowance', () => {
    expect(worstCaseCost('claude-haiku-5-5', 0, 1500)).toBeCloseTo(0.00075)
    expect(() => worstCaseCost('unknown-model', 0, 1)).toThrow('pricing.json')
  })
})

describe('prompt', () => {
  it('sends recent turns, starting with a question', () => {
    const turns = Array.from({ length: 30 }, (_, index) => ({ role: index % 2 ? 'assistant' as const : 'user' as const, content: 'x'.repeat(2000) }))
    const recent = recentTurns(turns)
    expect(recent[0].role).toBe('user')
    expect(recent.length).toBeLessThan(turns.length)
    expect(recent.at(-1)).toEqual(turns.at(-1))
  })
  it('separates the author\'s words from the reader\'s notes and says when no passage is attached', () => {
    const block = contextBlock(request.book, [{ kind: 'note', text: 'My thought', chapter: '2' }])
    expect(block).toContain("Reader's note (chapter 2)")
    expect(block).toContain('No passage is attached')
    expect(contextBlock(request.book, request.context)).toContain('Passage from the book (page 12)')
  })
  it('includes the reading angle and other books only when given', () => {
    const block = contextBlock(request.book, request.context, { angle: 'Read it as an actor', library: [{ title: 'Meditations', authors: ['Marcus Aurelius'], status: 'read', rating: 5 }] })
    expect(block).toContain("Reader's angle for this book")
    expect(block).toContain('- Meditations by Marcus Aurelius (rated 5/5)')
    expect(contextBlock(request.book, request.context)).not.toContain('angle')
  })
})
