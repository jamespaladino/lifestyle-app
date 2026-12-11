import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { Metadata } from '@/library'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { Cover, FormField } from './common'
import { answerType } from './conversation'

// A reference page for Folio's styles, at #styles: type and book covers. Each specimen is rendered with
// the app's real classes and selectors, and type values are read back from the browser, so the page
// always shows what the app actually uses at the current window width and theme.

type Specimen = {
  name: string
  where: string
  source: string
  // Renders the sample. The element to measure carries data-measure.
  render: (text: string) => ReactNode
}

const measure = { 'data-measure': true }

const groups: { title: string; description: string; specimens: Specimen[] }[] = [
  {
    title: 'Serif',
    description: 'Titles and book names, set in the serif (Georgia).',
    specimens: [
      { name: 'Page title', where: 'Home, Library, Notebook, Settings, book page', source: 'h1',
        render: text => <h1 {...measure}>{text}</h1> },
      { name: 'Section title', where: 'Year groups, Insights sections', source: 'h2',
        render: text => <h2 {...measure}>{text}</h2> },
      { name: 'Subsection title', where: 'Smaller headings', source: 'h3',
        render: text => <h3 {...measure}>{text}</h3> },
      { name: 'Book subtitle', where: 'Book page, under the title', source: '.subtitle',
        render: text => <p {...measure} className="subtitle">{text}</p> },
      { name: 'Book title', where: 'Library rows and cards', source: '.book-title',
        render: text => <span {...measure} className="book-title">{text}</span> },
    ],
  },
  {
    title: 'Sans',
    description: 'Body text and interface labels, set in Inter.',
    specimens: [
      { name: 'Body', where: 'Default text on pages', source: 'p',
        render: text => <p {...measure}>{text}</p> },
      { name: 'Home subtitle', where: 'Home, under the greeting', source: '.home-subtitle',
        render: text => <p {...measure} className="home-subtitle">{text}</p> },
      { name: 'Page description', where: 'Under page titles', source: '.page-heading p',
        render: text => <div className="page-heading m-0"><p {...measure}>{text}</p></div> },
      { name: 'Book info', where: 'Book page, Book info list', source: '.detail-metadata dl',
        render: text => <div className="detail-metadata m-0"><dl {...measure}><dd>{text}</dd></dl></div> },
      { name: 'Settings row title', where: 'Settings rows', source: '.settings-data-row h3',
        render: text => <div className="settings-data-row p-0"><h3 {...measure}>{text}</h3></div> },
      { name: 'Settings row description', where: 'Settings rows', source: '.settings-data-row p',
        render: text => <div className="settings-data-row p-0"><p {...measure}>{text}</p></div> },
      { name: 'Muted', where: 'Secondary text', source: '.muted',
        render: text => <p {...measure} className="muted">{text}</p> },
      { name: 'Book author', where: 'Library rows and cards', source: '.book-author',
        render: text => <div {...measure} className="book-author">{text}</div> },
    ],
  },
  {
    title: 'Conversation',
    description: 'Answers in the reading companion, using shadcn typography scaled for chat.',
    specimens: [
      { name: 'Answer text', where: 'Conversation answers', source: 'answerType',
        render: text => <div className={answerType}><p {...measure}>{text}</p></div> },
      { name: 'Answer heading 1', where: 'Conversation answers', source: 'answerType h1',
        render: text => <div className={answerType}><h1 {...measure}>{text}</h1></div> },
      { name: 'Answer heading 2', where: 'Conversation answers', source: 'answerType h2',
        render: text => <div className={answerType}><h2 {...measure}>{text}</h2></div> },
      { name: 'Answer heading 3', where: 'Conversation answers', source: 'answerType h3',
        render: text => <div className={answerType}><h3 {...measure}>{text}</h3></div> },
      { name: 'Answer heading 4–6', where: 'Conversation answers', source: 'answerType h4',
        render: text => <div className={answerType}><h4 {...measure}>{text}</h4></div> },
    ],
  },
  {
    title: 'Tailwind scale',
    description: 'The utility sizes used on controls and small text.',
    specimens: (['text-xs', 'text-sm', 'text-base', 'text-lg', 'text-xl', 'text-2xl'] as const).map(size => ({
      name: size, where: 'Utility class', source: size,
      render: (text: string) => <p {...measure} className={size}>{text}</p>,
    })),
  },
]

type Values = { family: string; size: string; weight: string; lineHeight: string; tracking: string; color: string }

const px = (value: string) => value.endsWith('px') ? `${+parseFloat(value).toFixed(2)}px` : value

function read(element: Element): Values {
  const style = getComputedStyle(element)
  const size = parseFloat(style.fontSize)
  const lineHeight = style.lineHeight === 'normal' ? 'normal'
    : `${px(style.lineHeight)} (${+(parseFloat(style.lineHeight) / size).toFixed(2)})`
  const tracking = style.letterSpacing === 'normal' ? '0'
    : `${px(style.letterSpacing)} (${+(parseFloat(style.letterSpacing) / size).toFixed(3)}em)`
  return {
    family: style.fontFamily.split(',')[0].replace(/["']/g, '').trim(),
    size: `${px(style.fontSize)} (${+(size / 16).toFixed(3)}rem)`,
    weight: style.fontWeight,
    lineHeight,
    tracking,
    color: style.color,
  }
}

function Row({ specimen, text, tick }: { specimen: Specimen; text: string; tick: number }) {
  const sample = useRef<HTMLDivElement>(null)
  const [values, setValues] = useState<Values>()
  useLayoutEffect(() => {
    const element = sample.current?.querySelector('[data-measure]')
    if (element) setValues(read(element))
  }, [text, tick])
  const specs: [string, string | undefined][] = [
    ['Font', values?.family], ['Size', values?.size], ['Weight', values?.weight],
    ['Line height', values?.lineHeight], ['Tracking', values?.tracking], ['Colour', values?.color],
  ]
  return <div className="grid gap-4 border-t py-5 first:border-t-0 lg:grid-cols-[minmax(0,1fr)_19rem]">
    <div className="min-w-0">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">{specimen.name}</span>
        <Badge variant="secondary" className="font-mono">{specimen.source}</Badge>
        <span className="text-muted-foreground">{specimen.where}</span>
      </div>
      {/* Cards set small text; samples start from the page's own size and colour, as in the app. */}
      <div ref={sample} className="min-w-0 text-base text-foreground [&_[data-measure]]:m-0">{specimen.render(text)}</div>
    </div>
    <dl className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-3 gap-y-1 self-start text-xs">
      {specs.map(([label, value]) => <div key={label} className="contents">
        <dt className="text-muted-foreground">{label}</dt>
        <dd className="font-mono tabular-nums">{value ?? '…'}</dd>
      </div>)}
    </dl>
  </div>
}

export function StylesPage({ book }: { book?: Metadata }) {
  const [section, setSection] = useState<'type' | 'covers'>('type')
  const [text, setText] = useState('')
  const [width, setWidth] = useState(() => window.innerWidth)
  // Re-read values when the window resizes (titles scale with width) or the theme changes.
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const update = () => { setWidth(window.innerWidth); setTick(value => value + 1) }
    window.addEventListener('resize', update)
    const observer = new MutationObserver(update)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] })
    return () => { window.removeEventListener('resize', update); observer.disconnect() }
  }, [])
  const sample = text.trim() || 'The quick brown fox jumps over the lazy dog'

  return <div className="styles-page">
    <header className="page-heading">
      <div><h1>Styles</h1><p>Folio's type and book covers, with the values the browser applies at {width}px wide.</p></div>
    </header>
    {/* The same buttons as the Library's views: the current one filled grey, the other muted. */}
    <div role="group" aria-label="Show styles for" className="mb-8 flex gap-1">
      {([['type', 'Typography'], ['covers', 'Covers']] as const).map(([value, label]) =>
        <Button key={value} variant={section === value ? 'secondary' : 'ghost'} aria-pressed={section === value}
          className={cn(section !== value && 'text-muted-foreground')} onClick={() => setSection(value)}>{label}</Button>)}
    </div>
    {section === 'covers' ? <Covers book={book} /> : <>
    <FormField label="Sample text" className="mb-8 max-w-md">
      {id => <Input id={id} value={text} placeholder="The quick brown fox jumps over the lazy dog" onChange={event => setText(event.target.value)} />}
    </FormField>
    <div className="grid gap-8">
      {groups.map(group => <section key={group.title} aria-labelledby={`type-${group.title}`}>
        <div className="mb-3">
          <h2 id={`type-${group.title}`} className="font-sans text-base font-semibold tracking-normal">{group.title}</h2>
          <p className="text-sm text-muted-foreground">{group.description}</p>
        </div>
        <Card className="gap-0 px-5 py-0">
          {group.specimens.map(specimen => <Row key={specimen.name} specimen={specimen} text={sample} tick={tick} />)}
        </Card>
      </section>)}
    </div>
    </>}
  </div>
}

// Where covers appear, each at its largest size, with the same classes as the app.
const coverPlaces: { name: string; where: string; source: string; render: (book: Metadata, index: number) => ReactNode }[] = [
  { name: 'Library grid', where: 'Grid cards, up to 9rem wide', source: '.cover',
    render: (book, index) => <div className="w-36"><Cover book={book} index={index} /></div> },
  { name: 'Library list', where: 'List rows and search results', source: '.list .book-cover-link',
    render: (book, index) => <div className="list"><div className="book-cover-link"><Cover book={book} index={index} /></div></div> },
  { name: 'Book page', where: 'Beside the title, up to 230px wide', source: '.detail-sidebar > .cover',
    render: (book, index) => <div className="w-[230px]"><Cover book={book} index={index} /></div> },
  { name: 'Home shelf', where: 'Currently reading on Home', source: '.home-cover',
    render: (book, index) => <Cover book={book} index={index} className="home-cover" /> },
]

function Covers({ book }: { book?: Metadata }) {
  const placeholder: Metadata = book ? { ...book, cover_url: null } : {
    external_source: null, external_id: null, title: 'The Creative Act', subtitle: null, authors: ['Rick Rubin'],
    description: null, cover_url: null, publication_year: null, isbn: null, page_count: null, genres: [], subjects: [],
  }
  return <section aria-labelledby="type-covers">
    <div className="mb-3">
      <h2 id="type-covers" className="font-sans text-base font-semibold tracking-normal">Book covers</h2>
      <p className="text-sm text-muted-foreground">
        {book ? `With ${book.title}’s cover image, and without it, when the app draws a placeholder.`
          : 'Add a book with a cover image to your library to see covers with an image here.'}
      </p>
    </div>
    <Card className="gap-0 px-5 py-0">
      {coverPlaces.map(place => <div key={place.name} className="grid gap-4 border-t py-5 first:border-t-0">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-medium">{place.name}</span>
          <Badge variant="secondary" className="font-mono">{place.source}</Badge>
          <span className="text-muted-foreground">{place.where}</span>
        </div>
        <div className="flex flex-wrap items-end gap-8">
          {book && <figure className="grid gap-2">{place.render(book, 0)}<figcaption className="text-xs text-muted-foreground">Image</figcaption></figure>}
          <figure className="grid gap-2">{place.render(placeholder, 0)}<figcaption className="text-xs text-muted-foreground">Placeholder</figcaption></figure>
        </div>
      </div>)}
      <div className="grid gap-4 border-t py-5">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-medium">Placeholder colours</span>
          <Badge variant="secondary" className="font-mono">.cover-0 – .cover-5</Badge>
          <span className="text-muted-foreground">Books take these in turn</span>
        </div>
        <div className="flex flex-wrap gap-4">
          {Array.from({ length: 6 }, (_, index) => <figure key={index} className="grid w-24 gap-2">
            <Cover book={placeholder} index={index} />
            <figcaption className="font-mono text-xs text-muted-foreground">.cover-{index}</figcaption>
          </figure>)}
        </div>
      </div>
    </Card>
  </section>
}
