import type { Entry } from '../library'
import { archetypes, authorRecordId, classification, defaultRules, type ProfileData } from './classification'
import { externalProviders } from './external-classification'
import { readingStatistics } from './statistics'

export function exportProfile(entries: Entry[], profile: ProfileData) {
  const books = entries.map(entry => ({
    entryId: entry.id,
    ...classification(entry, profile),
    authors: entry.book.authors.map(name => {
      const saved = profile.authors[authorRecordId(entry, name)]
      return { id: authorRecordId(entry, name), name, gender: saved?.gender || 'Unknown',
        nationality: saved?.nationality || 'Unknown', source: saved?.source ?? null }
    }),
  }))
  return { version: 2, rules: profile.rules ?? defaultRules, books, statistics: readingStatistics(entries, profile) }
}

export function profileMarkdown(entries: Entry[], profile: ProfileData) {
  const data = exportProfile(entries, profile)
  const stat = data.statistics
  const clean = (text: string) => text.replace(/[\r\n]+/g, ' ').replace(/([\\|`*_<>])/g, '\\$1')
  const rank = (rows: { label: string; count: number }[]) => rows.map(row => clean(row.label) + ' (' + row.count + ')').join(', ') || 'Unknown'
  const list = (values: string[]) => values.map(clean).join(', ') || '—'
  return [
    '## Reading profile',
    'Books read: ' + stat.finished + ' · Unique recorded authors: ' + stat.authors.length + ' · Average rating: ' + (stat.averageRating?.toFixed(2) ?? 'Unknown'),
    'Archetype coverage: ' + stat.archetype.classified + ' of ' + stat.archetype.total + ' books read.',
    'Archetype exposure: ' + stat.archetype.weights.map(row => row.label + ' ' + (stat.archetype.classified ? (row.share * 100).toFixed(1) + '%' : '—')).join(', '),
    'Completions by year: ' + rank(stat.evolution.map(row => ({ label: String(row.year ?? 'Unknown'), count: row.count }))),
    'Subjects: ' + rank(stat.subjects), 'Genres: ' + rank(stat.genres), 'Authors: ' + rank(stat.authors),
    'Author gender: ' + rank(stat.genders), 'Author nationality: ' + rank(stat.nationalities),
    'Cultural perspectives: ' + rank(stat.perspectives), 'Geographical settings: ' + rank(stat.settings),
    '### Book classifications',
    ['| Book | Genres | Subjects | Tags | Archetype weights | Sources | Classification rationale | Updated | Cultural perspectives | Settings |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
      ...data.books.map((book, index) => '| ' + [
        clean(entries[index].book.title), list(book.genres), list(book.subjects), list(book.tags),
        (book.weights ? archetypes.map(name => name + ' ' + book.weights![name] + '%').join(', ') : 'Unclassified'), (book.source ?? '—') + (book.provider ? ' · ' + externalProviders[book.provider.id].label + (book.provider.model ? ' · ' + clean(book.provider.model) : '') + (book.provider.url ? ' (' + clean(book.provider.url) + ')' : '') : '') + ' (genres: ' + book.genresSource + ', subjects: ' + book.subjectsSource + ')'
          + (book.matchedRules.length ? ' · ' + list(book.matchedRules) : ''), clean(book.rationale ?? '—'), clean(book.updatedAt ?? '—'), list(book.perspectives), list(book.settings),
      ].join(' | ') + ' |')].join('\n'),
    '### Author metadata',
    ['| Book | Author | Gender | Nationality | Linked record |', '| --- | --- | --- | --- | --- |',
      ...data.books.flatMap((book, index) => book.authors.map(author => '| ' + [entries[index].book.title, author.name, author.gender, author.nationality, author.source ?? '—'].map(clean).join(' | ') + ' |'))].join('\n'),
  ].join('\n\n') + '\n'
}
