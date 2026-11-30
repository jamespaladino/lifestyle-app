import type { Entry } from '../library'
import type { ExternalPreferences, ExternalProvider } from './external-classification'

export const archetypes = ['Artist', 'Warrior', 'Philosopher'] as const
export type Archetype = typeof archetypes[number]
export const unclassified = 'unclassified'
export type ArchetypeFilter = Archetype | typeof unclassified | ''

export function matchesArchetype(assigned: readonly Archetype[], filter: ArchetypeFilter) {
  if (filter === unclassified) return assigned.length === 0
  return !filter || assigned.includes(filter)
}
export type Weights = Record<Archetype, number>
export type AssessmentSource = 'rule-based' | 'manual' | 'ai' | 'external-ai'
export type Assessment = {
  weights: Weights | null
  source: AssessmentSource
  rationale?: string
  updatedAt: string | null
  provider?: { id: ExternalProvider; url?: string; model?: string }
}
export type Rule = { keyword: string; points: Partial<Weights> }

export function zeroWeights(): Weights {
  return { Artist: 0, Warrior: 0, Philosopher: 0 }
}

export function weightTotal(weights: Weights) {
  return archetypes.reduce((sum, name) => sum + weights[name], 0)
}

export const archetypeWeightStep = 5

export function rebalanceWeights(weights: Weights, changed: Archetype, value: number): Weights {
  const [first, second] = archetypes.filter(name => name !== changed)
  const remaining = 100 - value
  const others = weights[first] + weights[second]
  const share = others > 0 ? weights[first] / others : .5
  const allocation = Math.round(remaining * share / archetypeWeightStep) * archetypeWeightStep
  return { ...weights, [changed]: value, [first]: Math.min(remaining, allocation), [second]: Math.max(0, remaining - allocation) }
}

export function normalizeWeights(weights: Weights): Weights | null {
  if (archetypes.some(name => !Number.isFinite(weights[name]) || weights[name] < 0)) return null
  const sum = weightTotal(weights)
  if (!sum || !Number.isFinite(sum)) return null
  const shares = archetypes.map(name => {
    const exact = (weights[name] / sum) * 100
    return { name, whole: Math.floor(exact), remainder: exact - Math.floor(exact) }
  })
  const left = 100 - shares.reduce((total, share) => total + share.whole, 0)
  shares.sort((a, b) => b.remainder - a.remainder)
  const normalized = zeroWeights()
  shares.forEach(({ name, whole }, index) => { normalized[name] = whole + Number(index < left) })
  return normalized
}

export function validateWeights(weights: Weights) {
  if (Math.abs(weightTotal(weights) - 100) > 1e-9 ||
    archetypes.some(name => !Number.isFinite(weights[name]) || weights[name] < 0 || weights[name] > 100))
    throw new Error('Enter percentages from 0 to 100 that total 100%.')
}

export function createAssessment(weights: Weights | null, source: AssessmentSource, rationale?: string, updatedAt = new Date().toISOString()): Assessment {
  if (weights) validateWeights(weights)
  return { weights, source, rationale: rationale?.trim() || undefined, updatedAt }
}
export type ClassificationEdit = {
  genres?: string[]; subjects?: string[]; tags?: string[]; assessment?: Assessment; classificationUpdatedAt?: string
  settings?: string[]; perspectives?: string[]
}
export type AuthorProfile = {
  gender?: string; nationality?: string; source?: string; name?: string
}
export type ProfileData = {
  version: 1; books: Record<string, ClassificationEdit>; authors: Record<string, AuthorProfile>
  rules?: Rule[]; rulesUpdatedAt?: string; external?: ExternalPreferences
}
const rulesFor = (archetype: Archetype, keywords: string[]) => keywords.map(keyword => ({ keyword, points: { [archetype]: 100 } }))
export const defaultRules: Rule[] = [
  ...rulesFor('Artist', ['literature', 'poetry', 'acting', 'music', 'visual arts', 'storytelling', 'creativity', 'aesthetics', 'literary fiction', 'painting', 'theatre', 'drama', 'emotional expression']),
  ...rulesFor('Warrior', ['martial arts', 'martial art', 'martial artist', 'military history', 'adventure', 'survival', 'leadership', 'athletic performance', 'mastery', 'discipline', 'courage', 'strategy']),
  ...rulesFor('Philosopher', ['philosophy', 'psychology', 'religion', 'spirituality', 'ethics', 'science', 'history', 'human nature', 'relationships', 'political thought']),
  { keyword: 'stoicism', points: { Philosopher: 75, Warrior: 25 } },
  { keyword: 'creative mastery', points: { Artist: 60, Warrior: 40 } },
]
export function words(value: string) {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

export function labels(input: string[]) {
  const unique = new Map<string, string>()
  for (const value of input) {
    const key = words(value)
    if (key && !unique.has(key)) unique.set(key, value.trim())
  }
  return [...unique.values()]
}

export function classification(entry: Entry, data: ProfileData) {
  const manual = data.books[entry.id]
  const genres = labels(manual?.genres ?? entry.book.genres)
  const subjects = labels(manual?.subjects ?? entry.book.subjects)
  const tags = labels(manual?.tags ?? [])
  const values = [...genres, ...subjects, ...tags, entry.book.title, entry.book.subtitle ?? '', entry.book.description ?? '']
    .map(value => ' ' + words(value) + ' ')
  const matchedRules = (data.rules ?? defaultRules).filter(rule => {
    const keyword = words(rule.keyword)
    return keyword && values.some(value => value.includes(' ' + keyword + ' '))
  })
  const points = zeroWeights()
  for (const rule of matchedRules) for (const name of archetypes) points[name] += rule.points[name] ?? 0
  const generated = normalizeWeights(points)
  const assessment = manual?.assessment
  const weights = assessment ? assessment.weights : generated
  const source = assessment?.source ?? (weights ? 'rule-based' : null)
  const matched = assessment ? [] : matchedRules.map(rule => rule.keyword)
  const updatedAt = assessment ? assessment.updatedAt : [entry.book.updated_at,
    manual?.classificationUpdatedAt, data.rulesUpdatedAt].filter(Boolean).sort().at(-1) ?? null
  return {
    genres, subjects, tags, archetypes: weights ? archetypes.filter(name => weights[name] > 0) : [],
    weights, classified: weights !== null, source, updatedAt, provider: assessment?.provider ?? null,
    rationale: assessment?.rationale ?? (matched.length ? 'Matched rules: ' + matched.join(', ') : null),
    matchedRules: matched,
    genresSource: manual?.genres ? 'manual' : 'metadata',
    subjectsSource: manual?.subjects ? 'manual' : 'metadata',
    settings: labels(manual?.settings ?? []), perspectives: labels(manual?.perspectives ?? []),
  } as const
}

// A book counts as processed once it has a stored assessment (manual, AI, or external AI), including one
// deliberately marked unclassified. Keyword-rule weights are a derived guess and don't count.
export function isProcessed(current: ReturnType<typeof classification>) {
  return current.source !== null && current.source !== 'rule-based'
}

export function classificationRevision(current: ReturnType<typeof classification>) {
  return JSON.stringify([current.weights, current.source, current.updatedAt, current.rationale, current.provider])
}

export function authorRecordId(entry: Entry, name: string) {
  return entry.id + ':' + words(name)
}

export function authorIdentity(entry: Entry, name: string, data: ProfileData) {
  const explicit = data.authors[authorRecordId(entry, name)]?.source
  if (explicit?.startsWith('https://openlibrary.org/authors/')) return explicit
  return 'name:' + words(name)
}

export const weightBands = [
  { max: 0, min: 0 }, { max: 24, min: 1 }, { max: 49, min: 25 }, { max: 74, min: 50 }, { max: 100, min: 75 },
] as const
export function matchesWeightBand(weights: Weights | null, name: Archetype, minimum: string) {
  const band = weightBands.find(range => String(range.min) === minimum)
  if (!weights || !band) return false
  const weight = weights[name]
  if (!band.min) return weight === 0
  return weight > 0 && (band.min === 1 || weight >= band.min) && weight < band.max + 1
}
