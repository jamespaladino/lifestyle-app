import { localToday, statuses, type Entry, type Status } from '../library'
import { archetypes, authorIdentity, authorRecordId, classification, labels, matchesArchetype, words, type ArchetypeFilter, type ProfileData } from './classification'

export type DateRange = { from: string; to: string }
type Facet<T extends string> = T | '' | readonly T[]
export type InsightFilters = DateRange & { status: Facet<Status>; genre: Facet<string>; subject: Facet<string>; archetype: Facet<ArchetypeFilter> }

export function filterValues<T extends string>(value: Facet<T>): readonly T[] {
  return typeof value === 'string' ? value ? [value] : [] : value
}
export type FinishedInsightFilters = Omit<InsightFilters, 'status'>
export const defaultFinishedInsightFilters: FinishedInsightFilters = { from: '', to: '', genre: '', subject: '', archetype: '' }
export const defaultInsightFilters: InsightFilters = { ...defaultFinishedInsightFilters, status: 'finished' }

export type Distribution = { label: string; count: number; ids: string[] }

export function datesMatch(entry: Entry, { from, to }: DateRange) {
  if (!from && !to) return true
  const exact = entry.status === 'finished' ? entry.finished_at : entry.status === 'reading' ? entry.started_at : entry.created_at.slice(0, 10)
  if (exact) return (!from || exact >= from) && (!to || exact <= to)
  const year = entry.status === 'finished' && entry.finished_year
  if (!year) return false
  const prefix = String(year).padStart(4, '0')
  return (!from || prefix + '-01-01' >= from) && (!to || prefix + '-12-31' <= to)
}

export function readingStatistics(entries: Entry[], profile: ProfileData, filters = defaultInsightFilters, year = Number(localToday().slice(0, 4))) {
  const all = entries.map(entry => ({ entry, classification: classification(entry, profile) }))
  const selectedStatuses = filterValues<Status>(filters.status)
  const includesStatus = (status: Status) => !selectedStatuses.length || selectedStatuses.includes(status)
  const selectedGenres = filterValues(filters.genre).map(words)
  const selectedSubjects = filterValues(filters.subject).map(words)
  const assigned = filterValues(filters.archetype)
  const scoped = all.filter(({ entry, classification: book }) => datesMatch(entry, filters)
    && (!selectedGenres.length || book.genres.some(value => selectedGenres.includes(words(value))))
    && (!selectedSubjects.length || book.subjects.some(value => selectedSubjects.includes(words(value))))
    && (!assigned.length || assigned.some(option => matchesArchetype(book.archetypes, option))))
  const selected = scoped.filter(({ entry }) => includesStatus(entry.status))

  type Row = typeof all[number]
  function distribution(rows: Row[], values: (row: Row) => string[]) {
    const buckets = new Map<string, Distribution>()
    for (const row of rows) for (const label of labels(values(row))) {
      const key = words(label)
      const bucket = buckets.get(key) ?? { label, count: 0, ids: [] }
      bucket.count++
      bucket.ids.push(row.entry.id)
      buckets.set(key, bucket)
    }
    return [...buckets.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
  }

  function exposure(rows: Row[]) {
    const classified = rows.filter(row => row.classification.classified)
    return {
      total: rows.length, classified: classified.length,
      unclassifiedIds: rows.filter(row => !row.classification.classified).map(row => row.entry.id),
      weights: archetypes.map(name => {
        const contributing = classified.filter(row => (row.classification.weights?.[name] ?? 0) > 0)
        const weight = contributing.reduce((sum, row) => sum + (row.classification.weights?.[name] ?? 0) / 100, 0)
        return { label: name, weight, count: contributing.length, share: classified.length ? weight / classified.length : 0,
          ids: contributing.map(row => row.entry.id) }
      }),
    }
  }

  const byStatus = Object.keys(statuses).map(status => {
    const ids = scoped.filter(row => row.entry.status === status).map(row => row.entry.id)
    return { label: status as Status, count: ids.length, ids }
  })
  const completed = selected.filter(row => row.entry.status === 'finished')
  const scopedCompleted = scoped.filter(row => row.entry.status === 'finished')
  const datedYear = (row: Row) => row.entry.finished_at ? Number(row.entry.finished_at.slice(0, 4)) : row.entry.finished_year
  const years = [...new Set(completed.map(datedYear))].sort((a, b) => (a ?? 0) - (b ?? 0))
  const evolution = years.map(value => {
    const rows = completed.filter(row => datedYear(row) === value)
    return { year: value, count: rows.length, ids: rows.map(row => row.entry.id),
      subjects: distribution(rows, row => row.classification.subjects), genres: distribution(rows, row => row.classification.genres),
      exposure: exposure(rows) }
  })

  const authorMap = new Map<string, Distribution & { genders: Set<string>; nationalities: Set<string> }>()
  for (const { entry } of selected) for (const name of labels(entry.book.authors)) {
    const id = authorIdentity(entry, name, profile)
    const saved = profile.authors[authorRecordId(entry, name)]
    const record = authorMap.get(id) ?? { label: name, count: 0, ids: [], genders: new Set(), nationalities: new Set() }
    if (!record.ids.includes(entry.id)) record.ids.push(entry.id)
    record.count = record.ids.length
    if (saved?.gender) record.genders.add(saved.gender)
    if (saved?.nationality) record.nationalities.add(saved.nationality)
    authorMap.set(id, record)
  }
  const authors = [...authorMap.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
  function demographics(field: 'genders' | 'nationalities') {
    const groups = new Map<string, Distribution>()
    for (const author of authors) {
      const values = labels([...author[field]])
      const label = values.length === 1 ? values[0] : 'Unknown'
      const key = words(label)
      const bucket = groups.get(key) ?? { label, count: 0, ids: [] }
      bucket.count++
      bucket.ids = [...new Set([...bucket.ids, ...author.ids])]
      groups.set(key, bucket)
    }
    return [...groups.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
  }
  const ratings = selected.flatMap(row => row.entry.rating == null ? [] : [row.entry.rating])
  const subjects = distribution(selected, row => row.classification.subjects)
  const genres = distribution(selected, row => row.classification.genres)
  const archetype = exposure(selected)
  const observations: string[] = []
  if (subjects[0] && subjects[0].count > (subjects[1]?.count ?? 0)) observations.push(subjects[0].label + ' is the most frequently recorded subject (' + subjects[0].count + ' books).')
  const least = [...archetype.weights].sort((a, b) => a.weight - b.weight)
  if (archetype.classified && least[0].weight + 1e-10 < least[1].weight) observations.push(least[0].label + ' has the smallest share among classified books.')
  if (archetype.total > archetype.classified) observations.push((archetype.total - archetype.classified) + ' of ' + archetype.total + ' books in this selection have no assigned archetype.')
  if (selected.length && subjects.length === 0) observations.push('None of these books has recorded subjects.')
  const recent = evolution.find(bucket => bucket.year === year)
  const previous = evolution.find(bucket => bucket.year === year - 1)
  if (recent && previous) {
    const fiction = (bucket: typeof recent) => bucket.genres.find(row => words(row.label) === 'fiction')?.count ?? 0
    const [current, last] = [fiction(recent), fiction(previous)]
    if (current !== last) observations.push('Books explicitly labeled Fiction: ' + current + ' in ' + year + ' and ' + last + ' in ' + (year - 1) + ' within this selection.')
  }
  return {
    selected: selected.map(row => row.entry.id), byStatus,
    finished: completed.length, finishedThisYear: scopedCompleted.filter(row => datedYear(row) === year).length,
    averageRating: ratings.length ? ratings.reduce((sum, rating) => sum + rating, 0) / ratings.length : null, rated: ratings.length,
    authors: authors.map(({ label, count, ids }) => ({ label, count, ids })),
    genders: demographics('genders'), nationalities: demographics('nationalities'),
    subjects, genres, evolution, archetype, observations,
    exposureByStatus: byStatus.filter(row => includesStatus(row.label) && row.count > 0).map(row => ({
      status: row.label, ...exposure(selected.filter(book => book.entry.status === row.label)),
    })),
    authoredBooks: selected.filter(row => labels(row.entry.book.authors).length).length,
    perspectives: distribution(selected, row => row.classification.perspectives),
    settings: distribution(selected, row => row.classification.settings),
    subjectCoverage: selected.filter(row => row.classification.subjects.length).length,
    genreCoverage: selected.filter(row => row.classification.genres.length).length,
  }
}
