import { describe, expect, it } from 'vitest'
import { blankBook, blankReading, changeStatus, duplicate, emptyFilters, localToday, selectLibrary, type Entry, type Status } from '../src/library'
import { exportCsv, exportJson, exportMarkdown, importIssues, importValues, parseMarkdown, splitAuthors } from '../src/markdown'
import { bestMatch } from '../src/open-library'
import excerpt from './fixtures/reading-list.md?raw'

function entry(title: string, status: Status, year: number | null = null): Entry {
  const date = '2026-01-01T00:00:00Z'
  return {
    ...blankReading, id: title, book_id: title, status, finished_year: year, created_at: date, updated_at: date,
    book: { ...blankBook, id: title, title, authors: ['Jane Austen'], genres: ['Fiction'], created_at: date, updated_at: date },
  }
}

describe('reading-list import', () => {
  it('preserves ambiguous section years and asks for status', () => {
    const rows = parseMarkdown(excerpt)
    expect(rows).toHaveLength(6)
    expect(rows[0]).toMatchObject({ title: 'On Killing', authors: 'Lt. Col. Dave Grossman', year: '2026', status: '', section: 'Up Next / 2026' })
    expect(splitAuthors(rows[1].authors)).toEqual(['Bruder', 'Cohn', 'Olnek', 'Pollack', 'Previto', 'Zigler'])
    expect(rows[2]).toMatchObject({ year: '2025', status: '' })
    expect(importValues(rows[4]).reading).toMatchObject({ status: 'finished', finished_year: null, finished_at: null })
    expect(importValues({ ...rows[0], status: 'finished' }).reading).toMatchObject({ finished_year: 2026, finished_at: null })
    expect(importValues({ ...rows[0], status: 'want' }).reading.finished_year).toBeNull()
  })

  it('handles bullets, checkboxes, emphasis, multiple authors, and fenced text', () => {
    const rows = parseMarkdown('## Did not finish\n~~~\n- Ignore me\n~~~\n* [x] **Learning by Doing** — A. Ng & B. Lee\n## Finished\n### 2012\n2) Next – C. Quinn')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ title: 'Learning by Doing', status: 'want' })
    expect(importValues(rows[0]).book.authors).toEqual(['A. Ng', 'B. Lee'])
    expect(rows[1]).toMatchObject({ status: 'finished', year: '2012' })
  })

  it('identifies missing statuses and rejects invalid completion years only for finished books', () => {
    const [row] = parseMarkdown(excerpt)
    expect(importIssues(row)).toEqual(['Choose a reading status.'])
    expect(importIssues({ ...row, status: 'finished', title: '', year: '10000' })).toEqual([
      'Enter a title.', 'Enter a completion year from 1 to 9999.',
    ])
    expect(importIssues({ ...row, status: 'want', year: '10000' })).toEqual([])
    expect(importIssues({ ...row, status: 'finished', year: '' })).toEqual([])
  })

  it('keeps an explicitly recorded completion date on Markdown reimport', () => {
    const book = { ...entry('Persuasion', 'finished', 2026), finished_at: '2026-02-17' }
    expect(importValues(parseMarkdown(exportMarkdown([book]))[0]).reading.finished_at).toBe('2026-02-17')
  })
})

describe('matching and duplication', () => {
  it('matches work IDs across editions and normalizes ISBN-10 to ISBN-13', () => {
    expect(duplicate({ ...blankBook, external_id: 'OL123W', external_source: 'open_library', isbn: '123' },
      { ...blankBook, external_id: 'OL123W', external_source: 'open_library', isbn: '456' })).toBe(true)
    expect(duplicate({ ...blankBook, isbn: '0-306-40615-2' }, { ...blankBook, isbn: '9780306406157' })).toBe(true)
  })
  it('normalizes diacritics and author initials while distinguishing homonymous titles', () => {
    const book = { ...blankBook, title: 'L’Étranger', authors: ['Albert Camus'] }
    expect(duplicate(book, { ...book, title: 'L Etranger', authors: ['A. Camus'] })).toBe(true)
    expect(duplicate(book, { ...book, authors: ['Another Author'] })).toBe(false)
  })
  it('picks the best match automatically and only skips low-confidence results', () => {
    const book = entry('Persuasion', 'want').book
    const result = (title: string, authors: string[], editions = 1, external_id = title) =>
      ({ book: { ...blankBook, title, authors, external_id, external_source: 'open_library' }, editions })
    expect(bestMatch(book, [result('Persuasion', ['Jane Austen'])])?.book.title).toBe('Persuasion')
    // Several works with the same title and author: the one with the most editions wins.
    expect(bestMatch(book, [result('Persuasion', ['Jane Austen'], 3, 'a'), result('Persuasion', ['Jane Austen'], 120, 'b')])?.book.external_id).toBe('b')
    // No author given: an exact title is enough.
    expect(bestMatch({ ...book, authors: [] }, [result('Persuasion', ['Jane Austen'])])).toBeDefined()
    // A missing subtitle, or a title that differs slightly, still matches when the author does.
    expect(bestMatch({ ...book, title: 'Sapiens', authors: ['Yuval Noah Harari'] },
      [result('Sapiens: A Brief History of Humankind', ['Yuval Noah Harari'])])).toBeDefined()
    expect(bestMatch({ ...book, title: 'presentation of self in everyday life', authors: ['Erving Goffman'] },
      [result('The Presentation of Self in Everyday Life', ['Erving Goffman'])])).toBeDefined()
    // The full title beats a record that cuts it short, and a leading "The" doesn't matter.
    expect(bestMatch({ ...book, title: 'presentation of self in everyday life', authors: ['Erving Goffman'] }, [
      result('Presentation of Self', ['Erving Goffman'], 40, 'short'),
      result('The Presentation of Self in Everyday Life', ['Erving Goffman'], 10, 'full'),
    ])?.book.external_id).toBe('full')
    // A different author, or a weak title match, is left for the reader.
    expect(bestMatch(book, [result('Persuasion', ['Robert Cialdini'])])).toBeUndefined()
    expect(bestMatch(book, [result('Pride and Prejudice', ['Jane Austen'])])).toBeUndefined()
  })
})

describe('library selection and completion', () => {
  it('combines text, status, author, genre, year, and rating', () => {
    const target = { ...entry('Pride and Prejudice', 'finished', 2025), rating: 5 }
    const results = selectLibrary([target, entry('Pride and Prejudice', 'want')], {
      ...emptyFilters, query: 'prejudice austen', status: 'finished', author: 'Jane Austen', genre: 'Fiction', year: '2025', rating: '5',
    })
    expect(results).toEqual([target])
  })
  it('sorts dated and year-only completions and filters unknown years', () => {
    const unknown = entry('Emma', 'finished')
    const earlier = entry('Persuasion', 'finished', 2024)
    const latest = entry('Northanger Abbey', 'finished', 2025)
    expect(selectLibrary([earlier, unknown, latest], emptyFilters, 'finished')).toEqual([latest, earlier, unknown])
    expect(selectLibrary([earlier, unknown, latest], { ...emptyFilters, year: 'unknown' })).toEqual([unknown])
  })
  it('defaults newly finished books to the local year, with no day', () => {
    expect(changeStatus(blankReading, 'finished')).toMatchObject({ finished_at: null, finished_year: Number(localToday().slice(0, 4)) })
  })
})

describe('export', () => {
  it('groups Markdown by status and year with an unknown-year section', () => {
    const data = [entry('Emma', 'reading'), entry('Persuasion', 'finished', 2025), entry('Mansfield Park', 'finished')]
    expect(exportMarkdown(data)).toContain('## Read\n\n### 2025\n\n- Persuasion — Jane Austen')
    expect(exportMarkdown(data)).toContain('### Unknown year\n\n- Mansfield Park')
  })
  it('retains IDs and metadata in JSON', () => {
    const items = [{ ...entry('Emma', 'reading'), book: { ...entry('Emma', 'reading').book, description: 'first\nsecond' } }]
    expect(JSON.parse(exportJson(items))).toEqual({ version: 1, library: items })
  })
  it('escapes quotes, preserves newlines, and neutralizes spreadsheet formulas in CSV', () => {
    const base = entry('Title, "Subtitle"', 'want')
    const book = { ...base, book: { ...base.book, description: '=1+1\nsecond line' } }
    const csv = exportCsv([book])
    expect(csv).toContain('"Title, ""Subtitle"""')
    expect(csv).toContain('"\'=1+1\nsecond line"')
  })
})

it('matches any checked option within a filter group and intersects groups', () => {
  const books = [
    entry('Finished previously', 'finished', 2025),
    entry('Finished this year', 'finished', 2026),
    entry('Unknown completion', 'finished'),
    entry('Queued title', 'want'),
  ]
  const filtered = selectLibrary(books, {
    ...emptyFilters,
    status: ['finished', 'want'],
    year: ['2025', 'unknown'],
    author: ['Jane Austen'],
  })
  expect(filtered.map(({ book }) => book.title)).toEqual(['Finished previously', 'Unknown completion'])
})

it('round-trips the current status labels and still accepts old reading-list headings', () => {
  const books = [entry('Persuasion', 'want'), entry('Emma', 'reading'),
    { ...entry('Northanger Abbey', 'finished', 2025), finished_at: '2025-04-12' }]
  const markdown = exportMarkdown(books)
  expect(markdown).toContain('## To Read')
  expect(markdown).toContain('## Reading')
  expect(markdown).toContain('## Read\n')
  expect(markdown).toContain('(read 2025-04-12)')
  const legacy = markdown.replace('## To Read', '## Want to Read').replace('## Reading', '## Currently Reading')
    .replace('## Read\n', '## Finished\n').replace('(read 2025', '(finished 2025')
  for (const source of [markdown, legacy]) {
    const parsed = parseMarkdown(source)
    expect(parsed.map(row => row.status)).toEqual(['want', 'reading', 'finished'])
    expect(parsed[2].date).toBe('2025-04-12')
  }
})
