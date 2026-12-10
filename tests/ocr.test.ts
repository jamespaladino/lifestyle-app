import { beforeEach, describe, expect, it, vi } from 'vitest'
import { greyAndLevel } from '../src/capture/image'

// A fake Tesseract worker: records lifecycle calls and returns a two-paragraph page.
const calls = vi.hoisted(() => ({ created: 0, terminated: 0, logger: undefined as undefined | ((message: { status: string; progress: number }) => void), hold: false }))
vi.mock('tesseract.js', () => ({
  createWorker: vi.fn(async (_lang: string, _oem: unknown, options: { logger: typeof calls.logger }) => {
    calls.created++
    calls.logger = options.logger
    return {
      recognize: vi.fn(() => {
        calls.logger?.({ status: 'recognizing text', progress: 0.5 })
        if (calls.hold) return new Promise(() => {})
        return Promise.resolve({ data: {
          text: 'ignored', confidence: 70,
          blocks: [{ paragraphs: [
            { confidence: 91, lines: [{ text: 'The courage to be is the ethical act in which man affirms his own be-\n' }, { text: 'ing in spite of anxiety.\n' }] },
            { confidence: 22, lines: [{ text: '|\n' }] },
          ] }],
        } })
      }),
      reinitialize: vi.fn(async () => ({})),
      terminate: vi.fn(async () => { calls.terminated++ }),
    }
  }),
}))

const ocr = await import('../src/capture/ocr')
const image = new Blob(['x'])

describe('text clean-up', () => {
  it('joins wrapped lines and rejoins words hyphenated across lines', () => {
    expect(ocr.joinLines(['A self-made man of', 'great re-', 'nown and ﬁne', '  ', 'Taste-', 'Makers'])).toBe('A self-made man of great renown and fine Taste- Makers')
  })

  it('keeps paragraphs apart and falls back to blank-line breaks without layout data', () => {
    expect(ocr.paragraphsFrom(null, 'First line\nwraps here.\n\nSecond paragraph.')).toEqual([
      { text: 'First line wraps here.', confidence: 0 }, { text: 'Second paragraph.', confidence: 0 },
    ])
    expect(ocr.combine([{ text: 'One', confidence: 90 }, { text: 'Two', confidence: 90 }])).toBe('One\n\nTwo')
  })

  it('reports paragraph positions as fractions of the image', () => {
    const blocks = [{ paragraphs: [{ confidence: 88, bbox: { x0: 100, y0: 50, x1: 900, y1: 250 }, lines: [{ text: 'Placed text' }] }] }]
    expect(ocr.paragraphsFrom(blocks as never, '', { width: 1000, height: 500 })).toEqual([
      { text: 'Placed text', confidence: 88, box: { x0: 0.1, y0: 0.1, x1: 0.9, y1: 0.5 } },
    ])
  })

  it('flags short, illegible fragments as noise and weights confidence by length', () => {
    expect(ocr.likelyNoise({ text: '| ~', confidence: 20 })).toBe(true)
    expect(ocr.likelyNoise({ text: 'Chapter Seven', confidence: 35 })).toBe(false)
    expect(ocr.likelyNoise({ text: '12', confidence: 90 })).toBe(false)
    expect(ocr.overallConfidence([{ text: 'x'.repeat(90), confidence: 90 }, { text: 'y'.repeat(10), confidence: 10 }], 50)).toBe(82)
    expect(ocr.overallConfidence([], 47.6)).toBe(48)
  })
})

describe('contrast', () => {
  const page = (values: number[]) => new Uint8ClampedArray(values.flatMap(value => [value, value, value, 255]))
  it('stretches a flat, dim page to full range', () => {
    const pixels = page([...Array(50).fill(60), ...Array(50).fill(140)])
    expect(greyAndLevel(pixels)).toBe(true)
    expect([pixels[0], pixels[pixels.length - 4]]).toEqual([0, 255])
  })
  it('leaves a well-exposed page and a blank page alone, apart from greying', () => {
    const crisp = page([...Array(50).fill(10), ...Array(50).fill(245)])
    expect(greyAndLevel(crisp)).toBe(false)
    expect(crisp[0]).toBe(10)
    const colour = new Uint8ClampedArray([255, 0, 0, 255, 255, 0, 0, 255])
    expect(greyAndLevel(colour)).toBe(false)
    expect([...colour.slice(0, 3)]).toEqual([76, 76, 76])
  })
})

describe('shared reader', () => {
  beforeEach(() => { calls.hold = false })

  it('reuses one worker, reports progress and keeps paragraphs', async () => {
    const stages: string[] = []
    const first = await ocr.recognize(image, { onProgress: progress => stages.push(progress.stage) })
    expect(first.text).toBe('The courage to be is the ethical act in which man affirms his own being in spite of anxiety.\n\n|')
    expect(first.paragraphs).toHaveLength(2)
    expect(first.loadMs).toBeTypeOf('number')
    expect(stages).toEqual(['loading', 'reading'])
    const created = calls.created
    const second = await ocr.recognize(image)
    expect(calls.created).toBe(created)
    expect(second.loadMs).toBeUndefined()
  })

  it('cancels a stuck job, ends the worker, and starts fresh afterwards', async () => {
    await ocr.recognize(image)
    calls.hold = true
    const controller = new AbortController()
    const job = ocr.recognize(image, { signal: controller.signal })
    await new Promise(resolve => setTimeout(resolve, 0))
    const created = calls.created
    const terminated = calls.terminated
    controller.abort()
    await expect(job).rejects.toBeInstanceOf(ocr.OcrCancelledError)
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(calls.terminated).toBe(terminated + 1)

    calls.hold = false
    const next = await ocr.recognize(image)
    expect(calls.created).toBe(created + 1)
    expect(next.paragraphs).toHaveLength(2)
  })

  it('rejects at once when already cancelled', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(ocr.recognize(image, { signal: controller.signal })).rejects.toBeInstanceOf(ocr.OcrCancelledError)
  })
})
