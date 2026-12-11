// Home: a quiet welcome that puts the books you're reading front and centre.
import { ChartNoAxesColumn, ArrowDownToLine, Library, Plus } from 'lucide-react'
import type { Entry } from '@/library'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { BlankState, Cover } from './common'

const upNextCount = 3

export function Home({ entries, addBook, importLibrary }: { entries: Entry[]; addBook: () => void; importLibrary: () => void }) {
  const reading = entries.filter(entry => entry.status === 'reading')
  const upNext = reading.length ? [] : entries.filter(entry => entry.status === 'want').slice(0, upNextCount)
  const shelf = reading.length ? reading : upNext

  if (!shelf.length) return <BlankState icon={<Library />}
    title={entries.length ? 'You’re not reading anything right now' : 'Your library is empty'}
    description={entries.length ? undefined : 'Add a book or import your reading list to get started.'}>
    {entries.length ? <>
      <Button variant="outline" asChild><a href="#all">Browse your library</a></Button>
      <Button variant="outline" asChild><a href="#insights"><ChartNoAxesColumn /> See insights</a></Button>
    </> : <>
      <Button onClick={addBook}><Plus /> Add a book</Button>
      <Button variant="outline" onClick={importLibrary}><ArrowDownToLine /> Import</Button>
    </>}
  </BlankState>

  const subtitle = reading.length ? `You're reading ${reading.length} ${reading.length === 1 ? 'book' : 'books'} right now`
    : "You're not reading anything right now. Here's what's up next."

  return <section className="home" aria-labelledby="home-title">
    <header className="home-header">
      <h1 id="home-title" className="home-title">Welcome back!</h1>
      <p className="home-subtitle">{subtitle}</p>
    </header>

    <ul className="home-shelf" aria-label={reading.length ? 'Currently reading' : 'Up next'}>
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
    </ul>

    <div className="home-actions">
      {!reading.length && <Button variant="ghost" asChild><a href="#all"><Library /> Browse your library</a></Button>}
      <Button variant="ghost" asChild><a href="#insights"><ChartNoAxesColumn /> See insights</a></Button>
    </div>
  </section>
}
