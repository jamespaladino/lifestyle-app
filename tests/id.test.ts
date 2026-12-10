import { afterEach, describe, expect, it, vi } from 'vitest'
import { newId } from '../src/lib/id'

describe('newId', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('makes v4 UUIDs without crypto.randomUUID, as on plain HTTP', () => {
    const real = globalThis.crypto
    vi.stubGlobal('crypto', { getRandomValues: real.getRandomValues.bind(real) })
    const ids = new Set(Array.from({ length: 50 }, newId))
    expect(ids.size).toBe(50)
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })
})
