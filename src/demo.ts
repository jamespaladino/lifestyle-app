import { blankBook, blankReading, type Entry, type Status } from './library'

const collection: [string, string, string, number, Status, number | null, string, string][] = [
  ['The Creative Act', 'Rick Rubin', '9780593652886', 2023, 'reading', null, 'Creativity', 'A reflection on creativity as a way of paying attention and moving through the world.'],
  ['The Art of Learning', 'Josh Waitzkin', '9780743277464', 2007, 'finished', 5, 'Learning', 'A chess champion and martial artist reflects on the process of learning and performing under pressure.'],
  ['The Little Prince', 'Antoine de Saint-Exupéry', '9780156012195', 1943, 'finished', 5, 'Fiction', 'A pilot stranded in the desert meets a young prince from a distant asteroid.'],
  ['Walden', 'Henry David Thoreau', '9780486284958', 1854, 'want', null, 'Philosophy', 'Thoreau’s account of living simply beside Walden Pond.'],
  ['Man’s Search for Meaning', 'Viktor E. Frankl', '9780807014295', 1946, 'finished', 5, 'Psychology', 'Frankl recounts his experiences in concentration camps and explores the search for meaning.'],
  ['The Odyssey', 'Homer', '9780393356250', -700, 'want', null, 'Poetry', 'An epic poem about Odysseus’s journey home after the Trojan War.'],
  ['Letters to a Young Poet', 'Rainer Maria Rilke', '9780393310399', 1929, 'reading', null, 'Literature', 'Letters on solitude, love, and the work of becoming a writer.'],
  ['The Republic', 'Plato', '9780140455113', -375, 'want', null, 'Philosophy', 'A dialogue on justice and the design of an ideal city.'],
]

export function demoEntries(): Entry[] {
  return collection.map(([title, author, isbn, publication_year, status, rating, genre, description], i) => {
    const id = 'demo-' + i
    const date = '2026-01-' + String(20 - i).padStart(2, '0') + 'T12:00:00Z'
    return { ...blankReading, id, book_id: id, created_at: date, updated_at: date, status, rating,
      finished_year: status === 'finished' ? (i === 4 ? 2025 : 2026) : null,
      book: { ...blankBook, id, created_at: date, updated_at: date, title, authors: [author], isbn,
        cover_url: 'https://covers.openlibrary.org/b/isbn/' + isbn + '-L.jpg?default=false',
        publication_year, genres: [genre], description } }
  })
}
