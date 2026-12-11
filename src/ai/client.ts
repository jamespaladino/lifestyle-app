// The browser side of the companion: talks only to Folio's own server, which holds the API key.
import type { ChatEvent, ChatRequest, CompanionStatus, ImageReadRequest, ImageReadResult, UsageSummary } from './types'

const base = '/api/companion'

export class CompanionError extends Error {
  constructor(message: string, readonly locked = false) { super(message) }
}

async function failure(response: Response) {
  const body = await response.json().catch(() => ({})) as { error?: string; locked?: boolean }
  return new CompanionError(body.error ?? `The companion server answered ${response.status}.`, body.locked || response.status === 401)
}

export async function companionStatus(): Promise<CompanionStatus> {
  const response = await fetch(base + '/status', { cache: 'no-store' }).catch(() => undefined)
  if (!response?.ok) {
    // A static deployment has no companion server at all.
    return { available: false, locked: false, provider: 'none', budget: { limitUsd: 0, spentUsd: 0 }, message: 'The companion server is not running. Start Folio with npm run dev or npm run preview.' }
  }
  return response.json()
}

export async function unlockCompanion(token: string): Promise<CompanionStatus> {
  const response = await fetch(base + '/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) })
  if (!response.ok) throw await failure(response)
  return response.json()
}

export async function companionUsage(): Promise<UsageSummary> {
  const response = await fetch(base + '/usage', { cache: 'no-store' }).catch(() => undefined)
  if (!response) throw new CompanionError('The companion server is not running. Start Folio with npm run dev or npm run preview.')
  if (!response.ok) throw await failure(response)
  return response.json()
}

export async function setMonthlyBudget(limitUsd: number): Promise<UsageSummary> {
  const response = await fetch(base + '/budget', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ limitUsd }) })
  if (!response.ok) throw await failure(response)
  return response.json()
}

// Sends one photo to the AI to read its text. Only call this after the reader has explicitly asked for it.
export async function readPhotoWithAi(photo: Blob, bookId: string | undefined, signal: AbortSignal): Promise<ImageReadResult> {
  const bytes = new Uint8Array(await photo.arrayBuffer())
  let binary = ''
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
  const request: ImageReadRequest = { image: btoa(binary), mediaType: photo.type as ImageReadRequest['mediaType'], ...(bookId && { bookId }) }
  const response = await fetch(base + '/read-image', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request), signal })
  if (!response.ok) throw await failure(response)
  return response.json()
}

// Streams one answer. Resolves with the final event; throws CompanionError for errors the reader should see and
// an AbortError when stopped.
export async function streamChat(request: ChatRequest, onText: (text: string) => void, signal: AbortSignal) {
  const response = await fetch(base + '/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request), signal })
  if (!response.ok || !response.body) throw await failure(response)
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += value
    let newline
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline).trim()
      buffer = buffer.slice(newline + 1)
      if (!line) continue
      const event = JSON.parse(line) as ChatEvent
      if (event.type === 'text') onText(event.text)
      else if (event.type === 'error') throw new CompanionError(event.message)
      else return event
    }
  }
  throw new CompanionError('The answer stopped before it finished. Try again.')
}
