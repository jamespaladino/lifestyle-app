import { describe, expect, it } from 'vitest'
import { kindleMarkdown, looksLikeAuthors, parseKindleText } from '../src/kindle-import'
import { parseMarkdown } from '../src/markdown'

// Text as Tesseract returns it from a screenshot of the Kindle app's list view, stray symbols included.
const screenshot = `9:41 ® 87%
Library
All | Downloaded
Sort by: Recent
» The Presentation of Self in Everyday Life
Erving Goffman
54%
Clear and Present Danger
Tom Clancy
Sample
The Left Hand of Darkness
Ursula K. Le Guin
Downloaded
Man's Search for Meaning
Viktor E. Frankl
100%
Good Omens
Terry Pratchett and Neil Gaiman
Walden
Henry David Thoreau
The Little Prince
Antoine de Saint-Exupéry
Clear and Present Danger
Tom Clancy`

describe('Kindle photo import', () => {
  it('pairs titles with authors and drops app labels and duplicates', () => {
    expect(parseKindleText(screenshot)).toEqual([
      { title: 'The Presentation of Self in Everyday Life', authors: ['Erving Goffman'] },
      { title: 'Clear and Present Danger', authors: ['Tom Clancy'] },
      { title: 'The Left Hand of Darkness', authors: ['Ursula K. Le Guin'] },
      { title: "Man's Search for Meaning", authors: ['Viktor E. Frankl'] },
      { title: 'Good Omens', authors: ['Terry Pratchett', 'Neil Gaiman'] },
      { title: 'Walden', authors: ['Henry David Thoreau'] },
      { title: 'The Little Prince', authors: ['Antoine de Saint-Exupéry'] },
    ])
  })

  it('joins a title that wraps onto a second line', () => {
    expect(parseKindleText('The Presentation of Self in\nEveryday Life\nErving Goffman\n54%\nSapiens:\nA Brief History of Humankind\nYuval Noah Harari')).toEqual([
      { title: 'The Presentation of Self in Everyday Life', authors: ['Erving Goffman'] },
      { title: 'Sapiens: A Brief History of Humankind', authors: ['Yuval Noah Harari'] },
    ])
  })

  it('keeps a title whose author line was not recognized', () => {
    expect(parseKindleText('Meditations\n12%\nThe Odyssey\nHomer')).toEqual([
      { title: 'Meditations', authors: [] }, { title: 'The Odyssey', authors: [] }, { title: 'Homer', authors: [] },
    ])
  })

  it('recognizes author lines', () => {
    expect(looksLikeAuthors('J.R.R. Tolkien')).toBe(true)
    expect(looksLikeAuthors('Ursula K. Le Guin')).toBe(true)
    expect(looksLikeAuthors('Terry Pratchett and Neil Gaiman')).toBe(true)
    expect(looksLikeAuthors('The Little Prince')).toBe(false)
    expect(looksLikeAuthors('Clear and Present Danger')).toBe(false)
    expect(looksLikeAuthors('The 7 Habits of Highly Effective People')).toBe(false)
    expect(looksLikeAuthors('Sapiens: A Brief History of Humankind')).toBe(false)
  })

  it('produces Markdown the importer reads back', () => {
    const rows = parseMarkdown(kindleMarkdown(parseKindleText(screenshot)))
    expect(rows).toHaveLength(7)
    expect(rows[4]).toMatchObject({ section: 'Kindle library', title: 'Good Omens', authors: 'Terry Pratchett; Neil Gaiman' })
  })
})
