// Local text recognition with Tesseract.js. The engine and its English model load on first use.
// Phase 4 replaces this with a reusable worker that reports progress and can be cancelled.
export async function recognize(image: Blob) {
  const { createWorker } = await import('tesseract.js')
  const worker = await createWorker('eng')
  try {
    return (await worker.recognize(image)).data.text
      .replace(/-\n(?=\p{Ll})/gu, '')
      .replace(/([^\n])\n(?!\n)/g, '$1 ')
      .replace(/[ \t]+/g, ' ')
      .trim()
  } finally { await worker.terminate() }
}
