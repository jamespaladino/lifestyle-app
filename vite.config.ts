import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // `@/` maps to src/, matching tsconfig paths and components.json aliases.
  resolve: { alias: [{ find: /^@\//, replacement: '/src/' }] },
})
