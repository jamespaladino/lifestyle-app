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
export type AssessmentSource = 'ai' | 'external-ai'
export type Assessment = {
  weights: Weights
  source: AssessmentSource
  rationale?: string
  updatedAt: string | null
  provider?: { id: ExternalProvider; url?: string; model?: string }
}
export function zeroWeights(): Weights {
  return { Artist: 0, Warrior: 0, Philosopher: 0 }
}

export function weightTotal(weights: Weights) {
  return archetypes.reduce((sum, name) => sum + weights[name], 0)
}

function hasValidWeights(weights: Weights) {
  return Math.abs(weightTotal(weights) - 100) <= 1e-9 &&
    archetypes.every(name => Number.isFinite(weights[name]) && weights[name] >= 0 && weights[name] <= 100)
}

export function validateWeights(weights: Weights) {
  if (!hasValidWeights(weights)) throw new Error('Enter percentages from 0 to 100 that total 100%.')
}

export function createAssessment(weights: Weights, source: AssessmentSource, rationale?: string, updatedAt = new Date().toISOString()): Assessment {
  validateWeights(weights)
  return { weights, source, rationale: rationale?.trim() || undefined, updatedAt }
}
export type ClassificationEdit = {
  genres?: string[]; subjects?: string[]; tags?: string[]; assessment?: Assessment
  settings?: string[]; perspectives?: string[]
}
export type AuthorProfile = {
  gender?: string; nationality?: string; source?: string; name?: string
}
export type ProfileData = {
  version: 1; books: Record<string, ClassificationEdit>; authors: Record<string, AuthorProfile>
  external?: ExternalPreferences
}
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
  const saved = data.books[entry.id]
  const genres = labels(saved?.genres ?? entry.book.genres)
  const subjects = labels(saved?.subjects ?? entry.book.subjects)
  const tags = labels(saved?.tags ?? [])
  const assessment = saved?.assessment
  const assigned = assessment?.weights
  const weights = assigned && hasValidWeights(assigned) ? assigned : null
  return {
    genres, subjects, tags, archetypes: weights ? archetypes.filter(name => weights[name] > 0) : [],
    weights, classified: weights !== null, source: weights ? assessment?.source ?? null : null,
    updatedAt: weights ? assessment?.updatedAt ?? null : null,
    provider: weights ? assessment?.provider ?? null : null,
    rationale: weights ? assessment?.rationale ?? null : null,
    genresSource: saved?.genres ? 'manual' : 'metadata',
    subjectsSource: saved?.subjects ? 'manual' : 'metadata',
    settings: labels(saved?.settings ?? []), perspectives: labels(saved?.perspectives ?? []),
  } as const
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
