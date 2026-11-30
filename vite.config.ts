import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { discoverMiddleware } from './server/discover.ts'

export default defineConfig(({ mode }) => {
  const localKeys = { ...loadEnv(mode, process.cwd(), 'FOLIO_'), ...process.env }
  return {
    plugins: [
      react(), tailwindcss(),
      {
        name: 'folio-discover',
        configureServer(server) { server.middlewares.use(discoverMiddleware({ localKeys })) },
        configurePreviewServer(server) { server.middlewares.use(discoverMiddleware({ localKeys })) },
      },
    ],
  }
})
