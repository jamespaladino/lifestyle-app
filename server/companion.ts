// The reading companion's HTTP endpoint. It holds the API key, enforces the monthly budget and decides who may
// make paid requests: this computer always, other devices only after entering FOLIO_ACCESS_TOKEN once.
import { createHash, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { resolve } from 'node:path'
import { z } from 'zod'
import { contextBlock, fitContext, recentTurns, systemPrompt } from '../src/ai/prompt.ts'
import type { ChatEvent, ChatRequest, CompanionStatus, ImageReadRequest, ImageReadResult, UsageSummary } from '../src/ai/types.ts'
import { BudgetExceeded, createBudget, type Budget } from './budget.ts'
import { costOf, imageReading, imageTokenAllowance, ratesFor, tiers, worstCaseCost } from './pricing.ts'
import { anthropicProvider, mockProvider, ProviderError, type ChatProvider } from './providers.ts'

export type CompanionEnv = Record<string, string | undefined>
export type Middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => void

const base = '/api/companion'
const cookieName = 'folio_companion'
const maxBodyBytes = 256 * 1024
// A photo for AI reading, base64-encoded. The browser sends a JPEG of a few hundred kilobytes.
const maxImageBodyBytes = 8 * 1024 * 1024
const imageSystemPrompt = 'You transcribe photos of printed book pages. Reply with the book text exactly as printed, and nothing else. ' +
  'Separate paragraphs with a blank line and join the lines within a paragraph. Leave out page numbers, running headers and footers, ' +
  'and anything that is not the book\'s text, such as fingers or the facing page. If there is no readable book text, reply with nothing.'

const text = (max: number) => z.string().max(max)
const chatSchema = z.object({
  tier: z.enum(['standard']),
  feature: z.literal('conversation'),
  bookId: text(100).optional(),
  conversationId: text(100).optional(),
  book: z.object({
    title: text(500).min(1),
    authors: z.array(text(200)).max(10),
    publicationYear: z.number().int().optional(),
    description: text(20_000).optional(),
  }),
  context: z.array(z.object({
    kind: z.enum(['passage', 'note']),
    text: text(50_000).min(1),
    pageNumber: z.number().int().optional(),
    chapter: text(100).optional(),
  })).max(20),
  angle: text(2_000).optional(),
  library: z.array(z.object({
    title: text(500), authors: z.array(text(200)).max(10), status: z.enum(['read', 'reading']), rating: z.number().int().min(1).max(5).optional(),
  })).max(200).optional(),
  messages: z.array(z.object({ role: z.enum(['user', 'assistant']), content: text(50_000).min(1) })).min(1).max(200),
}) satisfies z.ZodType<ChatRequest>
const imageSchema = z.object({
  image: z.string().min(1).regex(/^[A-Za-z0-9+/]+=*$/),
  mediaType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  bookId: text(100).optional(),
}) satisfies z.ZodType<ImageReadRequest>

export function providerFor(env: CompanionEnv): ChatProvider | undefined {
  if (env.FOLIO_AI_PROVIDER === 'mock') return mockProvider()
  if (env.ANTHROPIC_API_KEY) return anthropicProvider(env.ANTHROPIC_API_KEY)
  return undefined
}

export function createCompanion({ env, provider = providerFor(env), budget }: { env: CompanionEnv; provider?: ChatProvider; budget?: Budget }): Middleware {
  const limitUsd = Number(env.FOLIO_MONTHLY_BUDGET_USD ?? 5)
  const ledger = budget ?? createBudget({ file: resolve(env.FOLIO_DATA_DIR ?? '.folio', 'ai-ledger.json'), limitUsd: Number.isFinite(limitUsd) ? limitUsd : 5 })
  const accessDigest = env.FOLIO_ACCESS_TOKEN ? digest(env.FOLIO_ACCESS_TOKEN) : undefined
  const inFlight = new Set<string>()
  const attempts = new Map<string, { count: number; since: number }>()
  // The mock provider costs nothing, so it never touches the ledger.
  const free = provider?.name === 'mock'

  function allowed(req: IncomingMessage) {
    if (isLoopback(req.socket.remoteAddress)) return true
    const cookie = readCookie(req, cookieName)
    return !!(accessDigest && cookie && safeEqual(digest(cookie), accessDigest))
  }

  async function status(req: IncomingMessage): Promise<CompanionStatus> {
    return {
      available: !!provider,
      locked: !allowed(req),
      provider: provider?.name ?? 'none',
      budget: { limitUsd: await ledger.limit(), spentUsd: free ? 0 : await ledger.spent() },
      message: provider ? undefined : 'No AI provider is set up on the server. Add ANTHROPIC_API_KEY to .env.local and restart, or set FOLIO_AI_PROVIDER=mock to try it without one.',
    }
  }

  async function unlock(req: IncomingMessage, res: ServerResponse) {
    const address = req.socket.remoteAddress ?? ''
    const now = Date.now()
    const record = attempts.get(address)
    const recent = record && now - record.since < 10 * 60_000 ? record : { count: 0, since: now }
    if (recent.count >= 10) return json(res, 429, { error: 'Too many attempts. Wait ten minutes and try again.' })
    attempts.set(address, { ...recent, count: recent.count + 1 })
    const { token } = z.object({ token: text(500) }).parse(JSON.parse(await readBody(req)))
    if (!accessDigest) return json(res, 403, { error: 'FOLIO_ACCESS_TOKEN is not set on the server, so only this computer can use the companion.' })
    if (!safeEqual(digest(token), accessDigest)) return json(res, 401, { error: 'That access code is not right.' })
    attempts.delete(address)
    res.setHeader('Set-Cookie', `${cookieName}=${encodeURIComponent(token)}; Path=${base}; HttpOnly; SameSite=Strict; Max-Age=31536000`)
    return json(res, 200, await status(req))
  }

  async function chat(req: IncomingMessage, res: ServerResponse) {
    if (!provider) return json(res, 503, { error: (await status(req)).message })
    const request = chatSchema.parse(JSON.parse(await readBody(req)))
    if (request.messages.at(-1)?.role !== 'user') return json(res, 400, { error: 'The last message must be a question.' })

    const tier = tiers[request.tier]
    const model = provider.model ?? tier.model
    const system = systemPrompt + '\n\nReading context:\n\n' + contextBlock(request.book, fitContext(request.context), { angle: request.angle, library: request.library })
    const messages = recentTurns(request.messages)
    const inputChars = system.length + messages.reduce((sum, turn) => sum + turn.content.length, 0)

    // One answer at a time per conversation, so a double tap cannot pay twice.
    const key = request.conversationId ?? ''
    if (key && inFlight.has(key)) return json(res, 409, { error: 'This conversation is already answering.' })

    let settle: Awaited<ReturnType<Budget['reserve']>> | undefined
    if (!free) {
      try {
        settle = await ledger.reserve(worstCaseCost(model, inputChars, tier.maxOutputTokens))
      } catch (error) {
        if (error instanceof BudgetExceeded) return json(res, 402, { error: error.message })
        throw error
      }
    }

    if (key) inFlight.add(key)
    const controller = new AbortController()
    res.on('close', () => { if (!res.writableFinished) controller.abort() })
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
    const emit = (event: ChatEvent) => { if (!res.writableEnded) res.write(JSON.stringify(event) + '\n') }
    const started = Date.now()
    let streamed = false
    try {
      const result = await provider.stream({ ...tier, model, system, messages, signal: controller.signal }, text => {
        streamed = true
        emit({ type: 'text', text })
      })
      const priced = hasRates(result.model) ? result.model : model
      const costUsd = free ? 0 : costOf(priced, result)
      await settle?.({ model: result.model, feature: request.feature, costUsd, bookId: request.bookId, conversationId: request.conversationId,
        inputTokens: result.inputTokens + result.cacheReadTokens + result.cacheWriteTokens, outputTokens: result.outputTokens, durationMs: Date.now() - started })
      emit({
        type: 'done', provider: provider.name, model: result.model, tier: request.tier, warning: result.warning,
        usage: { inputTokens: result.inputTokens, outputTokens: result.outputTokens, cacheReadTokens: result.cacheReadTokens, cacheWriteTokens: result.cacheWriteTokens, reasoningTokens: result.reasoningTokens, costUsd, durationMs: Date.now() - started },
      })
    } catch (error) {
      // A request stopped or broken after it began may still be billed, so it counts at its worst case.
      const begun = streamed || controller.signal.aborted
      await settle?.(begun ? { model, feature: request.feature, costUsd: worstCaseCost(model, inputChars, tier.maxOutputTokens),
        bookId: request.bookId, conversationId: request.conversationId } : undefined)
      if (!controller.signal.aborted) {
        if (!(error instanceof ProviderError)) console.error('[companion] request failed:', error instanceof Error ? error.message : error)
        emit({ type: 'error', message: error instanceof ProviderError ? error.message : 'The AI request failed.' })
      }
    } finally {
      if (key) inFlight.delete(key)
      res.end()
    }
  }

  // Reads a photo's text with the AI. Only ever called when the reader taps Read with AI.
  async function readImage(req: IncomingMessage, res: ServerResponse) {
    if (!provider) return json(res, 503, { error: (await status(req)).message })
    const request = imageSchema.parse(JSON.parse(await readBody(req, maxImageBodyBytes)))
    const model = provider.model ?? imageReading.model
    const maxCost = worstCaseCost(model, imageSystemPrompt.length + imageTokenAllowance, imageReading.maxOutputTokens)
    let settle: Awaited<ReturnType<Budget['reserve']>> | undefined
    if (!free) {
      try { settle = await ledger.reserve(maxCost) } catch (error) {
        if (error instanceof BudgetExceeded) return json(res, 402, { error: error.message })
        throw error
      }
    }
    const controller = new AbortController()
    res.on('close', () => { if (!res.writableFinished) controller.abort() })
    const started = Date.now()
    try {
      const result = await provider.readImage({ ...imageReading, model, system: imageSystemPrompt, image: request.image, mediaType: request.mediaType, signal: controller.signal })
      const costUsd = free ? 0 : costOf(hasRates(result.model) ? result.model : model, result)
      const durationMs = Date.now() - started
      await settle?.({ model: result.model, feature: 'image-reading', costUsd, bookId: request.bookId,
        inputTokens: result.inputTokens + result.cacheReadTokens + result.cacheWriteTokens, outputTokens: result.outputTokens, durationMs })
      const body: ImageReadResult = { text: result.text, model: result.model, usage: {
        inputTokens: result.inputTokens, outputTokens: result.outputTokens, cacheReadTokens: result.cacheReadTokens,
        cacheWriteTokens: result.cacheWriteTokens, reasoningTokens: result.reasoningTokens, costUsd, durationMs } }
      return json(res, 200, body)
    } catch (error) {
      // Stopped or failed after it was sent, the request may still be billed, so it counts at its worst case.
      await settle?.(controller.signal.aborted ? { model, feature: 'image-reading', costUsd: maxCost, bookId: request.bookId } : undefined)
      if (controller.signal.aborted) return res.end()
      if (error instanceof ProviderError) return json(res, error.status, { error: error.message })
      throw error
    }
  }

  async function usage(req: IncomingMessage): Promise<UsageSummary> {
    return { ...await ledger.summary(), canEditBudget: isLoopback(req.socket.remoteAddress) }
  }

  // Only the computer running Folio may change the budget, so an unlocked phone cannot raise its own spending.
  async function setBudget(req: IncomingMessage, res: ServerResponse) {
    if (!isLoopback(req.socket.remoteAddress)) return json(res, 403, { error: 'Change the budget on the computer running Folio.' })
    const { limitUsd } = z.object({ limitUsd: z.number().min(0).max(1000) }).parse(JSON.parse(await readBody(req)))
    await ledger.setLimit(Math.round(limitUsd * 100) / 100)
    return json(res, 200, await usage(req))
  }

  return (req, res, next) => {
    const path = (req.url ?? '').split('?')[0]
    if (!path.startsWith(base + '/')) return next()
    const route = path.slice(base.length)
    const handle = async () => {
      if (route === '/status' && req.method === 'GET') return json(res, 200, await status(req))
      if (route === '/usage' && req.method === 'GET') {
        if (!allowed(req)) return json(res, 401, { error: 'Enter the access code to see spending on this device.', locked: true })
        return json(res, 200, await usage(req))
      }
      if (req.method !== 'POST') return json(res, 405, { error: 'Not allowed.' })
      if (!sameOrigin(req)) return json(res, 403, { error: 'Requests must come from Folio itself.' })
      if (!(req.headers['content-type'] ?? '').startsWith('application/json')) return json(res, 415, { error: 'Send JSON.' })
      if (route === '/session') return unlock(req, res)
      if (!allowed(req)) return json(res, 401, { error: 'Enter the access code to use the companion on this device.', locked: true })
      if (route === '/chat') return chat(req, res)
      if (route === '/read-image') return readImage(req, res)
      if (route === '/budget') return setBudget(req, res)
      return json(res, 404, { error: 'Not found.' })
    }
    handle().catch(error => {
      if (res.headersSent) return res.end()
      if (error instanceof z.ZodError || error instanceof SyntaxError) return json(res, 400, { error: 'The request was not valid.' })
      if (error instanceof BodyTooLarge) return json(res, 413, { error: 'The request is too large.' })
      console.error('[companion]', error instanceof Error ? error.message : error)
      json(res, 500, { error: 'The companion server hit an error.' })
    })
  }
}

function hasRates(model: string) {
  try { ratesFor(model); return true } catch { return false }
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(body))
}

class BodyTooLarge extends Error {}
function readBody(req: IncomingMessage, limit = maxBodyBytes) {
  return new Promise<string>((resolveBody, reject) => {
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > limit) { reject(new BodyTooLarge()); req.destroy() } else chunks.push(chunk)
    })
    req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

// Blocks other websites from spending through a browser that can reach this server.
function sameOrigin(req: IncomingMessage) {
  const site = req.headers['sec-fetch-site']
  if (site && site !== 'same-origin' && site !== 'none') return false
  const origin = req.headers.origin
  if (!origin) return true
  try { return new URL(origin).host === req.headers.host } catch { return false }
}

export function isLoopback(address = '') {
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'
}

function readCookie(req: IncomingMessage, name: string) {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [key, ...value] = part.trim().split('=')
    if (key === name) {
      try { return decodeURIComponent(value.join('=')) } catch { return undefined }
    }
  }
}

const digest = (value: string) => createHash('sha256').update(value).digest()
const safeEqual = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b)

