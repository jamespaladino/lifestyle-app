import { duplicate, normalize, statuses, type Entry } from '../library'
import type { ContextOptions, Message } from './types'

const contextLimit = 18_000

export function buildReadingContext(entries: Entry[], options: ContextOptions, question: string) {
  const query = normalize(question)
  const terms = new Set(query.split(' ').filter(word => word.length >= 4))
  const relevance = ({ book }: Entry) => {
    const title = normalize(book.title)
    const words = new Set(normalize([book.title, ...book.authors, ...book.genres, ...book.subjects].join(' ')).split(' '))
    return (title.length > 3 && query.includes(title) ? 12 : 0)
      + [...terms].filter(term => words.has(term)).length
  }
  const attached = options.attachment
  const match = attached && (attached.entryId
    ? entries.find(entry => entry.id === attached.entryId)
    : entries.find(entry => duplicate(entry.book, attached.book)))
  const book = attached && (match?.book ?? attached.book)
  const groups = Object.fromEntries(Object.entries(statuses).map(([key, label]) => [label, entries.filter(entry => entry.status === key).length]))
  const years: Record<number, number> = {}
  const topics = new Map<string, number>()
  if (options.library) for (const entry of entries) {
    if (entry.status === 'finished' && entry.finished_year) years[entry.finished_year] = (years[entry.finished_year] ?? 0) + 1
    for (const topic of new Set([...entry.book.genres, ...entry.book.subjects])) topics.set(topic, (topics.get(topic) ?? 0) + 1)
  }
  const overview = {
    attachedBook: book && {
      title: book.title.slice(0, 300), authors: book.authors.slice(0, 8).map(author => author.slice(0, 120)),
      year: book.publication_year, isbn: book.isbn, description: book.description?.slice(0, 1600),
      topics: [...book.genres, ...book.subjects].slice(0, 12).map(topic => topic.slice(0, 80)),
      status: options.library && match ? statuses[match.status] : undefined,
      notes: options.library && options.notes ? match?.notes.slice(0, 500) : undefined,
    },
    library: options.library ? {
      counts: groups, finishedByYear: Object.fromEntries(Object.entries(years).sort((a, b) => Number(b[0]) - Number(a[0])).slice(0, 100)),
      topics: [...topics].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([topic, count]) => [topic.slice(0, 80), count]),
    } : undefined,
  }
  if (!book && !options.library) return ''
  const header = JSON.stringify(overview)
  const rows: string[] = []
  let length = header.length
  if (options.library) {
    const ranked = entries.map(entry => ({ entry, score: relevance(entry) }))
      .sort((a, b) => b.score - a.score || Number(b.entry.status === 'reading') - Number(a.entry.status === 'reading')
        || b.entry.updated_at.localeCompare(a.entry.updated_at))
    for (const { entry, score } of ranked) {
      const row = JSON.stringify([
        entry.book.title.slice(0, 250), entry.book.authors.slice(0, 5).map(author => author.slice(0, 100)),
        statuses[entry.status], entry.finished_year, entry.rating,
        [...entry.book.genres, ...entry.book.subjects].slice(0, 3).map(topic => topic.slice(0, 65)),
        ...(options.notes && score > 0 && entry.notes ? [entry.notes.slice(0, 350)] : []),
      ])
      if (length + row.length + 1 > contextLimit) continue
      rows.push(row)
      length += row.length + 1
    }
  }
  return [
    header,
    ...(options.library ? [
      `Showing ${rows.length} of ${entries.length} books. Rows contain title, authors, status, completion year, rating, topics, and optional relevant notes.`,
      ...rows,
    ] : []),
  ].join('\n')
}

export function recentMessages(messages: Message[]) {
  const recent: Pick<Message, 'role' | 'content'>[] = []
  let remaining = 26_000
  for (const message of messages.slice(-17).reverse()) {
    if (message.error) continue
    const recommendations = message.recommendations?.map(book => book.title + ' — ' + book.authors.join(', '))
    const content = [message.content, recommendations?.length && 'Recommended in book cards: ' + recommendations.join(' | ')]
      .filter(Boolean).join('\n\n')
    if (!content) continue
    if (content.length > remaining) break
    recent.unshift({ role: message.role, content })
    remaining -= content.length
  }
  if (recent[0]?.role === 'assistant') recent.shift()
  return recent
}
