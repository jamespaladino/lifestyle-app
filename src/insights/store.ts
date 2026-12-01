import type { ProfileData } from './classification'

export function emptyProfile(): ProfileData {
  return { version: 1, books: {}, authors: {} }
}

export interface ProfileStore {
  load(): ProfileData
  update(change: (latest: ProfileData) => ProfileData): ProfileData
  key: string
}

export function decodeProfile(raw: string | null): ProfileData {
  if (!raw) return emptyProfile()
  type StoredBook = Omit<ProfileData['books'][string], 'assessment'> & {
    assessment?: Omit<NonNullable<ProfileData['books'][string]['assessment']>, 'source'> & { source: string }
    archetypes?: unknown
    classificationUpdatedAt?: unknown
  }
  const data = JSON.parse(raw) as Omit<ProfileData, 'books'> & { books: Record<string, StoredBook> }
  if (data.version !== 1 || !data.books || !data.authors) throw new Error('Unsupported reading profile format.')
  const books = Object.fromEntries(Object.entries(data.books).map(([id, {
    archetypes: _archetypes, classificationUpdatedAt: _updatedAt, assessment, ...book
  }]) => {
    const source = assessment?.source
    if (assessment?.weights && (source === 'ai' || source === 'external-ai')) {
      return [id, { ...book, assessment: { ...assessment, source } }]
    }
    return [id, book]
  }))
  return { version: data.version, authors: data.authors, external: data.external, books }
}

export function createProfileStore(account: string, storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage): ProfileStore {
  const key = 'folio-reading-profile-v1:' + account
  const load = () => decodeProfile(storage.getItem(key))
  return {
    key, load,
    update(change) {
      const next = change(load())
      storage.setItem(key, JSON.stringify(next))
      return next
    },
  }
}
