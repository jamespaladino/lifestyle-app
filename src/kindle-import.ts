// Turns text recognized from photos or screenshots of a Kindle library (list view) into import entries.
// Kindle shows each book as a title line followed by an author line, mixed with status labels
// ("Sample", "54%", "Downloaded"), so this keeps title/author pairs and drops the rest.

export type KindleBook = { title: string; authors: string[] }

// Words from the Kindle app's own interface (tabs, filters, sort options, badges). A line made only
// of these, like "All | Downloaded" or "Sort by: Recent", is a label, not a title or author.
const interfaceWords = new Set(('sample new read unread downloaded download in progress finished not started library all books book ' +
  'collection collections filter filters sort by recent recents title author kindle unlimited home more cloud on device only search ' +
  'your archived archive comics periodicals docs audible narration prime reading borrowed purchased shared grid list view date ' +
  'added last opened owned samples').split(' '))
const isLabel = (line: string) => {
  const words = line.toLowerCase().match(/\p{L}+/gu) ?? []
  return words.length > 0 && words.length <= 6 && words.every(word => interfaceWords.has(word))
}
const status = /^(?:\d{1,3}\s*%(?:\s*(?:read|complete))?|page \d+.*|location \d+.*|\d+\s*(?:min|hrs?|hours?)\b.*(?:left|remaining)?.*|(?:\d{1,2}:\d{2})\s*(?:[ap]m)?|[\d\s%·•|]+)$/i

export function cleanLine(line: string) {
  return line
    .replace(/[|»«©®™•·■□◆◇▶►]+/g, ' ')            // OCR picks up icons and separators as stray symbols
    .replace(/^[^\p{L}\p{N}"'“‘(]+|[^\p{L}\p{N}.!?)"'”’:,;&–—-]+$/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function isNoise(line: string) {
  return line.length < 2 || !/\p{L}/u.test(line) || isLabel(line) || status.test(line)
}

const particle = /^(?:de|da|del|della|di|du|der|den|van|von|la|le|y|bin|ibn|al|st\.?)$/i

// An author line: one or more names separated by commas, "and" or "&". Every word is capitalized,
// an initial, or a name particle, and there are no digits.
export function looksLikeAuthors(line: string) {
  if (/\d/.test(line) || line.length > 80 || /[:;?!]/.test(line)) return false
  const names = line.split(/\s*(?:,|&|\band\b)\s*/i).filter(Boolean)
  if (!names.length || names.length > 4) return false
  return names.every(name => {
    const words = name.split(/\s+/)
    if (words.length < 2 || words.length > 5 || /^(?:the|a|an)$/i.test(words[0])) return false
    return words.every(word => particle.test(word) || /^(?:\p{Lu}\.)+$/u.test(word) || /^\p{Lu}[\p{L}'’.-]*$/u.test(word))
  })
}

const continues = /(?:\s(?:a|an|and|at|by|for|from|in|into|of|on|or|the|to|with|without)|[,:;&–—-])$/i
const splitAuthors = (line: string) => line.split(/\s*(?:,|&|\band\b)\s*/i).map(name => name.trim()).filter(Boolean)
const key = (title: string) => title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

export function parseKindleText(text: string): KindleBook[] {
  const lines = text.split(/\r?\n/).map(cleanLine).filter(line => !isNoise(line))
  const books: KindleBook[] = []
  const seen = new Set<string>()
  for (let index = 0; index < lines.length; index++) {
    // A stray name (say, an author whose title was cut off at the screen edge) is kept as a title:
    // it is easier to exclude in the import review than a dropped book is to notice.
    // A long title wraps onto the next line when this line ends mid-phrase ("…of Self in" / "Everyday Life").
    let title = lines[index]
    while (index + 1 < lines.length && continues.test(title)) title += ' ' + lines[++index]
    const next = lines[index + 1]
    const authors = next && looksLikeAuthors(next) ? splitAuthors(next) : []
    if (authors.length) index++
    if (!seen.has(key(title))) { seen.add(key(title)); books.push({ title, authors }) }
  }
  return books
}

// Folio's Markdown import format: "- Title — First Author; Second Author" under a section heading.
export function kindleMarkdown(books: KindleBook[], heading = 'Kindle library') {
  return ['## ' + heading, '', ...books.map(book => '- ' + book.title + (book.authors.length ? ' — ' + book.authors.join('; ') : ''))].join('\n')
}
