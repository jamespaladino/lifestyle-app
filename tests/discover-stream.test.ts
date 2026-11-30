import type { IncomingMessage, ServerResponse } from 'node:http'
import { PassThrough, Readable } from 'node:stream'
import { afterEach, expect, it, vi } from 'vitest'
import { discoverMiddleware } from '../server/discover'
import type { ChatEvent } from '../src/ai/types'

afterEach(() => vi.unstubAllGlobals())

function sse(...chunks: object[]) {
  return new Response([...chunks.map(chunk => 'data: ' + JSON.stringify(chunk)), 'data: [DONE]', ''].join('\n\n'), {
    headers: { 'Content-Type': 'text/event-stream' },
  })
}

async function send(middleware: ReturnType<typeof discoverMiddleware>, path: string, body: object) {
  const request = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
    url: '/api/discover/' + path, method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer test-key', host: 'localhost' },
    socket: { remoteAddress: '127.0.0.1' },
  }) as unknown as IncomingMessage
  let status = 0
  let data = ''
  const response = Object.assign(new PassThrough(), {
    headersSent: false,
    writeHead(code: number) { status = code; this.headersSent = true },
    flushHeaders() {},
  })
  response.on('data', chunk => { data += chunk.toString() })
  await middleware(request, response as unknown as ServerResponse, () => { throw Error('Unhandled route') })
  return { status, data }
}

it.each([true, false])('streams OpenRouter text and validates tool results (valid: %s)', async valid => {
  const model = 'example/reading-model'
  const toolInput = { books: [{ title: 'Example Book', authors: valid ? ['Example Author'] : [],
    rationale: 'For a new perspective', themes: ['Philosophy'], connections: [] }] }
  let completions = 0
  vi.stubGlobal('fetch', vi.fn(async (url: string, request?: RequestInit) => {
    if (url.endsWith('/key')) return Response.json({ data: {} })
    if (url.endsWith('/models/user')) return Response.json({ data: [{
      id: model, supported_parameters: ['tools'], architecture: { output_modalities: ['text'] },
    }] })
    expect(url).toMatch(/\/chat\/completions$/)
    const input = JSON.parse(String(request?.body))
    expect(input.tools[0].function.name).toBe('recommend_books')
    const usage = { prompt_tokens: 12, completion_tokens: 5, total_tokens: 17 }
    if (++completions === 1) {
      return sse({ choices: [{ delta: { tool_calls: [{ id: 'call_1', index: 0, type: 'function',
        function: { name: 'recommend_books', arguments: JSON.stringify(toolInput) } }] }, finish_reason: 'tool_calls' }], usage })
    }
    return sse({ choices: [{ delta: { content: 'A new perspective.' }, finish_reason: 'stop' }], usage })
  }))
  const middleware = discoverMiddleware()
  const catalog = await send(middleware, 'models', { provider: 'openrouter' })
  expect(catalog.status).toBe(200)
  expect(JSON.parse(catalog.data).models[0]).toMatchObject({ id: model, search: false, tools: true })

  const response = await send(middleware, 'chat', {
    model, provider: 'openrouter', context: '', instructions: '', search: false,
    messages: [{ role: 'user', content: 'What should I read?' }],
  })
  expect(response.status).toBe(200)
  const events: ChatEvent[] = response.data.trim().split('\n').map(line => JSON.parse(line))
  expect(events).toContainEqual({ type: 'text', text: 'A new perspective.' })
  if (valid) expect(events).toContainEqual({ type: 'books', books: toolInput.books })
  else expect(events.some(event => event.type === 'books')).toBe(false)
  expect(events.at(-1)).toMatchObject({ type: 'done', usage: { inputTokens: 24, outputTokens: 10 },
    ...(!valid && { warning: expect.stringContaining('invalid recommendation data') }) })
})
