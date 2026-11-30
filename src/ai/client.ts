import type { ChatEvent, ChatRequest, Model, Provider } from './types'

async function request(path: string, body: unknown, key?: string, signal?: AbortSignal) {
  const response = await fetch('/api/discover/' + path, {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: 'Bearer ' + key } : {}) },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    const error = await response.json().catch(() => null)
    throw new Error(error?.message ?? 'The Discover server is unavailable. Check your connection or try again.')
  }
  return response
}

export async function listModels(provider: Provider, key?: string): Promise<{ models: Model[]; environment: boolean }> {
  return (await request('models', { provider }, key)).json()
}

export async function streamChat(input: ChatRequest, key: string | undefined, signal: AbortSignal, receive: (event: ChatEvent) => void) {
  const response = await request('chat', input, key, signal)
  const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader()
  if (!reader) throw new Error('The provider returned an empty stream. Try again.')
  let buffer = ''
  let finished = false
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += value
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        if (!line) continue
        const event: ChatEvent = JSON.parse(line)
        if (event.type === 'error') throw new Error(event.message)
        if (event.type === 'done') finished = true
        receive(event)
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
  if (!finished) throw new Error('The response was interrupted. Retry to generate it again.')
}
