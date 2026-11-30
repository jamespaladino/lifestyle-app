// Home: a quiet welcome that puts the books you're reading front and centre.
import { FileUp, Library, Plus } from 'lucide-react'
import type { Entry } from '@/library'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Cover } from './common'

const upNextCount = 3

export function Home({ entries, addBook, importLibrary }: { entries: Entry[]; addBook: () => void; importLibrary: () => void }) {
  const reading = entries.filter(entry => entry.status === 'reading')
  const upNext = reading.length ? [] : entries.filter(entry => entry.status === 'want').slice(0, upNextCount)
  const shelf = reading.length ? reading : upNext

  const subtitle = !entries.length ? 'Your library is empty. Add a book or import your reading list to get started.'
    : reading.length ? `You're reading ${reading.length} ${reading.length === 1 ? 'book' : 'books'} right now`
      : upNext.length ? "You're not reading anything right now. Here's what's up next."
        : "You're not reading anything right now."

  return <section className="home" aria-labelledby="home-title">
    <header className="home-header">
      <h1 id="home-title" className="home-title">Welcome back!</h1>
      <p className="home-subtitle">{subtitle}</p>
    </header>

    {shelf.length > 0 && <ul className="home-shelf" aria-label={reading.length ? 'Currently reading' : 'Up next'}>
      {shelf.map(entry => <li key={entry.id}>
        <Tooltip>
          <TooltipTrigger asChild>
            <a className="home-book" href={'#book/' + entry.id}
              aria-label={entry.book.title + (entry.book.authors.length ? ' by ' + entry.book.authors.join(', ') : '')}>
              <Cover book={entry.book} index={entries.indexOf(entry)} className="home-cover" />
            </a>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            <span className="font-medium">{entry.book.title}</span>
            {entry.book.authors.length > 0 && <span className="text-muted-foreground"> · {entry.book.authors.join(', ')}</span>}
          </TooltipContent>
        </Tooltip>
      </li>)}
    </ul>}

    <div className="home-actions">
      {!entries.length ? <>
        <Button onClick={addBook}><Plus /> Add a book</Button>
        <Button variant="outline" onClick={importLibrary}><FileUp /> Import library</Button>
      </> : !reading.length && <Button variant="ghost" asChild><a href="#all"><Library /> Browse your library</a></Button>}
    </div>
  </section>
}
