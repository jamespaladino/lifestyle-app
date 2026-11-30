import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer, type ServerResponse } from 'node:http'
import { fileURLToPath } from 'node:url'
import { extname, resolve, sep } from 'node:path'
import { discoverMiddleware } from './discover.ts'

const root = fileURLToPath(new URL('../dist', import.meta.url))
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
}
const discover = discoverMiddleware()

function status(response: ServerResponse, code: number) {
  response.writeHead(code)
  response.end()
}

const server = createServer((request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff')
  void discover(request, response, () => {
    void (async () => {
      if (request.method !== 'GET' && request.method !== 'HEAD') return status(response, 405)
      const pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname)
      const file = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname))
      const contentType = types[extname(file)]
      if (!file.startsWith(root + sep) || !contentType) return status(response, 404)
      const info = await stat(file).catch(() => undefined)
      if (!info?.isFile()) return status(response, 404)
      response.writeHead(200, {
        'Content-Type': contentType, 'Content-Length': info.size,
        'Cache-Control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      })
      if (request.method === 'HEAD') return response.end()
      createReadStream(file).on('error', () => response.destroy()).pipe(response)
    })().catch(() => {
      if (response.headersSent) response.destroy()
      else status(response, 400)
    })
  }).catch(() => {
    if (response.headersSent) response.destroy()
    else status(response, 500)
  })
})

const host = process.env.FOLIO_HOST || '127.0.0.1'
const port = Number(process.env.PORT || 4173)
server.listen(port, host, () => console.info(`Folio listening on ${host}:${port}`))
