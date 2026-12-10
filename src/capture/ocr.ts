// Local text recognition with Tesseract.js. Nothing here sends the photo anywhere: the engine and its
// language model are downloaded once (from the jsDelivr CDN, cached by the browser) and run on the device.
// One worker is shared and reused; it loads on first use and shuts down after a few idle minutes.
import type { Block, LoggerMessage, Worker } from 'tesseract.js'

export const ocrLanguages = { eng: 'English' } as const
export type OcrLanguage = keyof typeof ocrLanguages

export type OcrProgress = { stage: 'loading' | 'reading'; progress: number }
// `box` is the paragraph's position as fractions (0–1) of the image that was read.
export type Box = { x0: number; y0: number; x1: number; y1: number }
export type OcrParagraph = { text: string; confidence: number; box?: Box }
export type OcrResult = {
  text: string
  paragraphs: OcrParagraph[]
  confidence: number
  language: OcrLanguage
  // Recognition time, excluding the one-off engine load reported separately in loadMs.
  durationMs: number
  loadMs?: number
}

// Below this mean confidence (0–100) the reader is offered a retake, a tighter crop, or manual editing.
export const poorConfidence = 60
const idleMs = 3 * 60_000

export class OcrCancelledError extends Error {
  constructor() { super('Text reading was cancelled.') }
}

const ligatures: Record<string, string> = { 'ﬁ': 'fi', 'ﬂ': 'fl', 'ﬀ': 'ff', 'ﬃ': 'ffi', 'ﬄ': 'ffl' }

function tidy(text: string) {
  return text.replace(/[ﬁﬂﬀﬃﬄ]/g, character => ligatures[character]).replace(/[ \t]+/g, ' ').trim()
}

// Joins a paragraph's lines into running text, rejoining words hyphenated across line ends.
export function joinLines(lines: string[]) {
  let text = ''
  for (const raw of lines) {
    const line = tidy(raw)
    if (!line) continue
    if (!text) text = line
    else if (/\p{L}-$/u.test(text) && /^\p{Ll}/u.test(line)) text = text.slice(0, -1) + line
    else text += ' ' + line
  }
  return text
}

export function paragraphsFrom(blocks: Block[] | null, fallbackText: string, size?: { width: number; height: number }): OcrParagraph[] {
  const found = (blocks ?? []).flatMap(block => block.paragraphs.map(({ lines, confidence, bbox }) => ({
    text: joinLines(lines.map(line => line.text)),
    confidence: Math.round(confidence),
    ...(size && bbox && { box: { x0: bbox.x0 / size.width, y0: bbox.y0 / size.height, x1: bbox.x1 / size.width, y1: bbox.y1 / size.height } }),
  }))).filter(paragraph => paragraph.text)
  if (found.length || !fallbackText.trim()) return found
  // Without layout data, blank lines separate paragraphs and single line breaks are wrapping.
  return fallbackText.split(/\n\s*\n/).map(part => ({ text: joinLines(part.split('\n')), confidence: 0 })).filter(paragraph => paragraph.text)
}

// Fragments Tesseract finds at page edges and in the gutter: short and barely legible.
export function likelyNoise({ text, confidence }: OcrParagraph) {
  return confidence < 40 && text.replace(/[^\p{L}\p{N}]/gu, '').length < 12
}

export function combine(paragraphs: OcrParagraph[]) {
  return paragraphs.map(paragraph => paragraph.text).join('\n\n')
}

// Averages paragraph confidence weighted by length, so a stray mark doesn't sink a clean page.
export function overallConfidence(paragraphs: OcrParagraph[], pageConfidence: number) {
  const total = paragraphs.reduce((sum, paragraph) => sum + paragraph.text.length, 0)
  if (!total) return Math.round(pageConfidence)
  return Math.round(paragraphs.reduce((sum, paragraph) => sum + paragraph.confidence * paragraph.text.length, 0) / total)
}

type Engine = { worker: Worker; language: OcrLanguage }
let engine: Promise<Engine> | undefined
let listener: ((message: LoggerMessage) => void) | undefined
let queue: Promise<unknown> = Promise.resolve()
let idle: ReturnType<typeof setTimeout> | undefined

function shutDown() {
  const current = engine
  engine = undefined
  void current?.then(({ worker }) => worker.terminate()).catch(() => undefined)
}

async function start(language: OcrLanguage): Promise<Engine> {
  const { createWorker } = await import('tesseract.js')
  const worker = await createWorker(language, undefined, { logger: message => listener?.(message) })
  return { worker, language }
}

async function ready(language: OcrLanguage) {
  if (engine) {
    const current = await engine.catch(() => undefined)
    if (current?.language === language) return { current, loaded: false }
    if (current) { await current.worker.reinitialize(language); current.language = language; return { current, loaded: true } }
  }
  engine = start(language)
  engine.catch(() => { engine = undefined })
  return { current: await engine, loaded: true }
}

// Recognizes text in an image. Jobs run one at a time; aborting stops the engine.
export function recognize(image: Blob, { language = 'eng', signal, onProgress, size }: {
  language?: OcrLanguage; signal?: AbortSignal; onProgress?: (progress: OcrProgress) => void
  // The image's pixel size, so paragraph positions can be reported as fractions.
  size?: { width: number; height: number }
} = {}): Promise<OcrResult> {
  const job = queue.then(async () => {
    if (signal?.aborted) throw new OcrCancelledError()
    clearTimeout(idle)
    let cancelled = false
    let abort = () => {}
    // Ending a worker mid-job may leave its promise pending, so each step also races the abort.
    const aborted = new Promise<never>((_, reject) => {
      abort = () => { cancelled = true; shutDown(); reject(new OcrCancelledError()) }
      signal?.addEventListener('abort', abort, { once: true })
    })
    aborted.catch(() => undefined)
    listener = ({ status, progress }) => onProgress?.({ stage: status === 'recognizing text' ? 'reading' : 'loading', progress })
    try {
      const loadStart = performance.now()
      onProgress?.({ stage: 'loading', progress: 0 })
      const { current, loaded } = await Promise.race([ready(language), aborted])
      const loadMs = loaded ? Math.round(performance.now() - loadStart) : undefined
      const readStart = performance.now()
      const { data } = await Promise.race([current.worker.recognize(image, {}, { text: true, blocks: true }), aborted])
      const paragraphs = paragraphsFrom(data.blocks, data.text, size)
      return {
        text: combine(paragraphs), paragraphs, language, confidence: overallConfidence(paragraphs, data.confidence),
        durationMs: Math.round(performance.now() - readStart), ...(loadMs !== undefined && { loadMs }),
      }
    } catch (error) {
      if (cancelled || signal?.aborted) throw new OcrCancelledError()
      throw new Error('Could not read text from the photo. ' + (error instanceof Error ? error.message : ''))
    } finally {
      signal?.removeEventListener('abort', abort)
      listener = undefined
      clearTimeout(idle)
      idle = setTimeout(shutDown, idleMs)
    }
  })
  queue = job.catch(() => undefined)
  return job
}
