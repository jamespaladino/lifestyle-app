import { archetypes, normalizeWeights, zeroWeights, type Archetype, type ProfileData, type Rule } from './classification'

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
  type LegacyBook = ProfileData['books'][string] & { archetypes?: Archetype[] }
  type LegacyRule = Rule | { keyword: string; archetypes: Archetype[] }
  const data = JSON.parse(raw) as Omit<ProfileData, 'books' | 'rules'> & { books: Record<string, LegacyBook>; rules?: LegacyRule[] }
  if (data.version !== 1 || !data.books || !data.authors) throw new Error('Unsupported reading profile format.')
  const books = Object.fromEntries(Object.entries(data.books).map(([id, { archetypes: legacy, ...book }]) => {
    if (!legacy || book.assessment) return [id, book]
    const points = zeroWeights()
    for (const name of legacy) if (archetypes.includes(name)) points[name] = 1
    return [id, { ...book, assessment: { weights: normalizeWeights(points), source: 'manual' as const, updatedAt: null } }]
  }))
  const rules = data.rules?.map(rule => 'points' in rule ? rule :
    { keyword: rule.keyword, points: Object.fromEntries(rule.archetypes.map(name => [name, 100 / rule.archetypes.length])) })
  return { ...data, books, rules }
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

export function parseRules(text: string): Rule[] {
  return text.split(/\r?\n/).filter(line => line.trim()).map((line, index) => {
    const [keyword, assignments, extra] = line.split('=')
    const values = assignments?.split(',').map(value => value.trim()) ?? []
    const points: Rule['points'] = {}
    const invalid = () => new Error('Rule ' + (index + 1) + ' must use Subject = Artist: 60, Warrior: 40 with positive points and unique archetypes.')
    if (!keyword.trim() || extra !== undefined || !values.length) throw invalid()
    for (const value of values) {
      const match = /^(Artist|Warrior|Philosopher)(?:\s*:\s*(\d+(?:\.\d+)?))?$/.exec(value)
      if (!match) throw invalid()
      const name = match[1] as Archetype
      const score = match[2] === undefined ? 100 / values.length : Number(match[2])
      if (points[name] !== undefined || !Number.isFinite(score) || score <= 0 || score > 100) throw invalid()
      points[name] = score
    }
    return { keyword: keyword.trim(), points }
  })
}

export function formatRule(rule: Rule) {
  const present = archetypes.filter(name => rule.points[name] !== undefined)
  const legacyEqual = present.every(name => rule.points[name] === 100 / present.length)
  return rule.keyword + ' = ' + present.map(name => legacyEqual ? name : name + ': ' + rule.points[name]).join(', ')
}
