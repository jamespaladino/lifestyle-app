import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

async function demoStore() {
  vi.stubEnv('VITE_SUPABASE_URL', '')
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', '')
  const values = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  })
  const { createStore } = await import('../src/store')
  return createStore
}

it('persists an empty demo library after deletion and keeps preferences', async () => {
  const createStore = await demoStore()
  const store = createStore()
  expect((await store.load()).entries.length).toBeGreaterThan(0)
  await store.preferences({ theme: 'dark', preferred_library_view: 'list' })
  await store.clear()

  const reloaded = await createStore().load()
  expect(reloaded.entries).toEqual([])
  expect(reloaded.preferences).toMatchObject({ theme: 'dark', preferred_library_view: 'list' })
})

it('updates and removes only the selected books', async () => {
  const createStore = await demoStore()
  const store = createStore()
  const { entries } = await store.load()
  const [first, second, other] = entries
  await store.updateReadingMany([first.id, second.id], {
    status: 'finished', finished_at: null, finished_year: 2025,
  })
  const updated = (await createStore().load()).entries
  expect(updated.slice(0, 2).map(item => [item.status, item.finished_at, item.finished_year])).toEqual([
    ['finished', null, 2025], ['finished', null, 2025],
  ])
  expect(updated[2]).toEqual(other)

  await store.removeMany([first, second])
  expect((await createStore().load()).entries).toEqual(entries.slice(2))
})
