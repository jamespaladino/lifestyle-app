import { exportProfile, profileMarkdown } from './insights/export'
import type { ProfileData } from './insights/classification'
import { blankBook, blankReading, statuses, type Entry, type Metadata, type Reading, type Status } from './library'

export type ImportRow = { id: number; section: string; title: string; authors: string; status: Status | ''; year: string; date: string }

export function splitAuthors(value: string) {
  const separator = value.includes(';') ? /;/ : /,| & | and /i
  return value.split(separator).map(author => author.trim()).filter(Boolean)
}

function headingStatus(label: string): Status | '' {
  const heading = label.trim().toLowerCase()
  const direct = (Object.keys(statuses) as Status[]).find(status => statuses[status].toLowerCase() === heading)
  if (direct) return direct
  if (/\b(?:dnf|did not finish|abandoned)\b/i.test(label)) return 'dnf'
  if (/\b(?:currently reading|in progress|reading now)\b/i.test(label)) return 'reading'
  if (/\b(?:up next|want to read|to read|tbr|reading queue)\b/i.test(label)) return 'want'
  if (/\b(?:finished|completed|read earlier|previously read|past reads)\b/i.test(label)) return 'finished'
  return ''
}

export function parseMarkdown(source: string): ImportRow[] {
  let headings: { depth: number; label: string }[] = []
  const rows: ImportRow[] = []
  let fenced = false
  for (const line of source.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    if (/^\s*(?:```|~~~)/.test(line)) {
      fenced = !fenced
      continue
    }
    if (fenced) continue
    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/)
    if (heading) {
      const depth = heading[1].length
      headings = headings.filter(item => item.depth < depth)
      headings.push({ depth, label: heading[2].trim() })
      continue
    }
    const item = line.match(/^\s*(?:\d+[.)]|[-*+])\s+(?:\[[ xX]\]\s*)?(.+?)\s*$/)
    if (!item) continue
    const trail = headings.filter(heading => heading.depth > 1 || headingStatus(heading.label) || /\b\d{4}\b/.test(heading.label))
    const yearHeading = [...trail].reverse().find(heading => /\b(?:1\d{3}|20\d{2}|21\d{2})\b/.test(heading.label))
    const year = yearHeading?.label.match(/\b\d{4}\b/)?.[0] ?? ''
    const statusHeading = [...trail].reverse().find(heading => headingStatus(heading.label))
    const suggested = statusHeading ? headingStatus(statusHeading.label) : ''
    const status = year && suggested !== 'finished' ? '' : suggested
    const date = item[1].match(/\s+\((?:read|finished) (\d{4}-\d{2}-\d{2})\)$/i)?.[1] ?? ''
    const content = item[1].replace(/\s+\((?:read|finished) \d{4}-\d{2}-\d{2}\)$/i, '')
    const dash = content.match(/\s+[-–—]\s+/)
    const by = [...content.matchAll(/\s+by\s+/gi)].at(-1)
    const delimiter = dash ?? by
    const title = delimiter ? content.slice(0, delimiter.index) : content
    const author = delimiter ? content.slice(delimiter.index! + delimiter[0].length) : ''
    const clean = (value: string) => value.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\*\*|__|^\*|\*$/g, '').trim()
    if (!clean(title)) continue
    rows.push({ id: rows.length, section: trail.map(heading => heading.label).join(' / ') || 'Unheaded entries', title: clean(title), authors: clean(author), status, year: year || date.slice(0, 4), date })
  }
  return rows
}

export function importIssues(row: ImportRow): string[] {
  const issues: string[] = []
  if (!row.title.trim()) issues.push('Enter a title.')
  if (!row.status) issues.push('Choose a reading status.')
  if (row.status === 'finished' && row.year && (!/^\d{1,4}$/.test(row.year) || Number(row.year) < 1)) {
    issues.push('Enter a completion year from 1 to 9999.')
  }
  return issues
}

export function importValues(row: ImportRow): { book: Metadata; reading: Reading } {
  const date = row.status === 'finished' ? row.date || null : null
  return {
    book: { ...blankBook, title: row.title.trim(), authors: splitAuthors(row.authors) },
    reading: {
      ...blankReading, status: row.status || 'want', finished_at: date,
      finished_year: row.status === 'finished' ? Number(date?.slice(0, 4) || row.year) || null : null,
    },
  }
}

const statusOrder: Status[] = ['want', 'reading', 'finished', 'dnf']
const entryTitle = (entry: Entry) => entry.book.title.replace(/[\r\n]+/g, ' ')
const authorText = (entry: Entry) => entry.book.authors.join('; ').replace(/[\r\n]+/g, ' ')

export function exportMarkdown(entries: Entry[], concise = false, profile?: ProfileData) {
  const out = ['# Reading List']
  const line = (entry: Entry) => {
    const date = !concise && entry.finished_at ? ' (read ' + entry.finished_at + ')' : ''
    const rating = concise && entry.rating ? ' [' + entry.rating + '/5]' : ''
    return '- ' + entryTitle(entry) + (authorText(entry) ? ' — ' + authorText(entry) : '') + date + rating
  }
  for (const status of statusOrder) {
    const group = entries.filter(entry => entry.status === status)
    if (!group.length) continue
    out.push('', '## ' + statuses[status], '')
    if (status !== 'finished') {
      out.push(...group.map(line))
      continue
    }
    const years = [...new Set(group.map(entry => entry.finished_year ?? 0))].sort((a, b) => b - a)
    for (const year of years) {
      out.push('### ' + (year || 'Unknown year'), '', ...group.filter(entry => (entry.finished_year ?? 0) === year).map(line), '')
    }
  }
  return out.join('\n').trimEnd() + '\n' + (profile ? '\n' + profileMarkdown(entries, profile) : '')
}

export function exportJson(entries: Entry[], profile?: ProfileData) {
  return JSON.stringify({ version: profile ? 2 : 1, library: entries, ...(profile && { profile: exportProfile(entries, profile) }) }, null, 2)
}

export function exportCsv(entries: Entry[]) {
  const columns = ['title', 'subtitle', 'authors', 'publication_year', 'isbn', 'page_count', 'genres', 'subjects', 'description', 'cover_url', 'status', 'rating', 'notes', 'started_at', 'finished_at', 'finished_year'] as const
  const cell = (value: unknown) => {
    const raw = Array.isArray(value) ? value.join('; ') : String(value ?? '')
    const safe = typeof value === 'string' && /^(?:\s*[=+@-]|[\t\r\n])/.test(raw) ? "'" + raw : raw
    return '"' + safe.replaceAll('"', '""') + '"'
  }
  return [columns.join(','), ...entries.map(({ book, ...reading }) => {
    const fields = { ...book, ...reading, status: statuses[reading.status] }
    return columns.map(key => cell(fields[key])).join(',')
  })].join('\r\n') + '\r\n'
}
