import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { createCompanion, type Middleware } from './server/companion.ts'

// Serves the reading companion's API from the dev and preview servers. Its settings, including the API key, are
// read here on the server; only VITE_-prefixed variables ever reach the browser.
function companion(): Plugin {
  let middleware: Middleware | undefined
  const use: Middleware = (req, res, next) => middleware ? middleware(req, res, next) : next()
  return {
    name: 'folio-companion',
    configResolved(config) {
      middleware = createCompanion({ env: { ...loadEnv(config.mode, process.cwd(), ''), ...process.env } })
    },
    configureServer(server) { server.middlewares.use(use) },
    configurePreviewServer(server) { server.middlewares.use(use) },
  }
}

export default defineConfig({
  // GitHub Pages serves the site from /<repo>/; the deploy workflow sets FOLIO_BASE. Locally it's the root.
  base: process.env.FOLIO_BASE ?? '/',
  plugins: [react(), tailwindcss(), companion()],
  // `@/` maps to src/, matching tsconfig paths and components.json aliases.
  resolve: { alias: [{ find: /^@\//, replacement: '/src/' }] },
})
