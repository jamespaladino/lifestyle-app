import { useMemo, useState, type Dispatch, type SetStateAction } from 'react'
import { ArrowUpRight, BookOpen, ChevronDown } from 'lucide-react'
import { localToday, type Entry } from '../library'
import { archetypes, classification, labels, unclassified, type ArchetypeFilter, type ProfileData } from '../insights/classification'
import { defaultFinishedInsightFilters, filterValues, readingStatistics, type Distribution, type FinishedInsightFilters } from '../insights/statistics'
import type { InsightDrill } from '../insights/library-drill'
import { ActiveLibraryFilters, LibraryFilterMenu, type FilterGroup } from './library-filters'
import { Button, Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui'

type Drill = (label: string, ids: string[]) => void
const wholePercent = (value: number) => new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 }).format(value)
const colors = ['var(--artist)', 'var(--warrior)', 'var(--philosopher)']

function Ranking({ rows, drill, empty, limit = 8 }: { rows: Distribution[]; drill: Drill; empty: string; limit?: number }) {
  const [expanded, setExpanded] = useState(false)
  if (!rows.length) return <p className="muted">{empty}</p>
  const maximum = Math.max(...rows.map(row => row.count))
  return <div className="insight-ranking">
    <ul>{(expanded ? rows : rows.slice(0, limit)).map(row => <li key={row.label + ':' + row.ids[0]}>
      <button className="insight-rank" onClick={() => drill(row.label, row.ids)}>
        <span>{row.label}</span><strong>{row.count}</strong><span className="insight-track" aria-hidden="true"><span style={{ width: (row.count / maximum * 100) + '%' }} /></span>
      </button>
    </li>)}</ul>
    {rows.length > limit && <Button variant="ghost" onClick={() => setExpanded(!expanded)}>{expanded ? 'Show fewer' : 'Show all ' + rows.length}</Button>}
  </div>
}

function Radar({ exposure, drill }: { exposure: ReturnType<typeof readingStatistics>['archetype']; drill: InsightDrill }) {
  const center = [160, 121]
  const vertices = [[160, 23], [257, 193], [63, 193]]
  const point = (index: number, ratio: number) => center.map((origin, axis) => origin + (vertices[index][axis] - origin) * ratio).join(',')
  const polygon = (ratios: number[]) => ratios.map((ratio, index) => point(index, ratio)).join(' ')
  return <div className="insight-radar">
    <svg viewBox="0 0 320 223" role="img" aria-label={exposure.classified ? 'Archetype radar, ' +
      exposure.weights.map(row => row.label + ' ' + wholePercent(row.share)).join(', ') : 'No classified books in this selection'}>
      {[1, .75, .5, .25].map(level => <polygon key={level} points={polygon([level, level, level])} className="radar-grid" />)}
      {vertices.map(([x, y], index) => <line key={index} x1={center[0]} y1={center[1]} x2={x} y2={y} stroke={colors[index]} opacity=".45" />)}
      {exposure.classified > 0 && <polygon points={polygon(exposure.weights.map(row => row.share))} className="radar-data" />}
      {exposure.weights.map((row, index) => {
        const [x, y] = point(index, row.share).split(',')
        return <g key={row.label}>
          {exposure.classified > 0 && <circle cx={x} cy={y} r={3.5} fill={colors[index]} />}
          <text x={vertices[index][0]} y={index ? 216 : 13} textAnchor="middle" fill={colors[index]}>{row.label}</text>
        </g>
      })}
    </svg>
    <div className="insight-radar-numbers">
      {exposure.weights.map((row, index) => <button key={row.label} className="insight-radar-row"
        disabled={!row.ids.length} onClick={() => drill(row.label, row.ids, { archetype: row.label })}>
        <span><i style={{ background: colors[index] }} />{row.label}</span><strong>{exposure.classified ? wholePercent(row.share) : '—'}</strong><small>{row.count} {row.count === 1 ? 'book' : 'books'}</small>
      </button>)}
      <p className="muted">{exposure.classified} of {exposure.total} selected books classified.</p>
      {exposure.unclassifiedIds.length > 0 && <Button variant="ghost" onClick={() => drill('Unclassified', exposure.unclassifiedIds, { archetype: unclassified })}>
        View unclassified books ({exposure.unclassifiedIds.length}) <ArrowUpRight size={14} />
      </Button>}
    </div>
  </div>
}

export function Insights({ entries, profile, filters, setFilters, drill }: {
  entries: Entry[]; profile: ProfileData; filters: FinishedInsightFilters; setFilters: Dispatch<SetStateAction<FinishedInsightFilters>>
  drill: InsightDrill
}) {
  const year = Number(localToday().slice(0, 4))
  const stats = useMemo(() => readingStatistics(entries, profile, { ...filters, status: 'finished' }, year), [entries, profile, filters, year])
  const classes = useMemo(() => entries.filter(entry => entry.status === 'finished').map(entry => classification(entry, profile)), [entries, profile])
  const thisYear = { from: year + '-01-01', to: year + '-12-31' }
  const lastYear = { from: (year - 1) + '-01-01', to: (year - 1) + '-12-31' }
  const equals = (value: typeof thisYear) => filters.from === value.from && filters.to === value.to
  const [custom, setCustom] = useState(false)
  const period = custom || (filters.from || filters.to) && !equals(thisYear) && !equals(lastYear) ? 'custom' :
    equals(thisYear) ? 'this' : equals(lastYear) ? 'last' : 'all'
  const patch = (value: Partial<FinishedInsightFilters>) => setFilters(current => ({ ...current, ...value }))
  function changeFacet(key: 'genre' | 'subject' | 'archetype', value: string, checked: boolean) {
    setFilters(current => {
      const selected = filterValues<string>(current[key])
      return { ...current, [key]: checked ? [...new Set([...selected, value])] : selected.filter(option => option !== value) }
    })
  }
  const datesInvalid = Boolean(filters.from && filters.to && filters.from > filters.to)
  const metadataOptions = (key: 'genres' | 'subjects'): FilterGroup['options'] =>
    labels(classes.flatMap(row => row[key])).sort().map(label => [label, label])
  const groups: FilterGroup[] = [
    { label: 'Period', values: period === 'all' ? [] : [period],
      options: [['this', 'This year'], ['last', 'Last year'], ['custom', 'Custom range']],
      change: (value, checked) => {
        setCustom(checked && value === 'custom')
        if (!checked) patch({ from: '', to: '' })
        else if (value === 'this') patch(thisYear)
        else if (value === 'last') patch(lastYear)
      } },
    { label: 'Genre', searchPlaceholder: 'Search genres', values: filterValues(filters.genre), options: metadataOptions('genres'),
      change: (value, checked) => changeFacet('genre', value, checked) },
    { label: 'Subject', searchPlaceholder: 'Search subjects', values: filterValues(filters.subject), options: metadataOptions('subjects'),
      change: (value, checked) => changeFacet('subject', value, checked) },
    { label: 'Archetype', values: filterValues<ArchetypeFilter>(filters.archetype),
      options: [...archetypes.map((name): [string, string] => [name, name]), [unclassified, 'Unclassified']],
      change: (value, checked) => changeFacet('archetype', value, checked) },
  ]
  const largestYear = stats.evolution.reduce((largest, row) => Math.max(largest, row.count), 0)
  const showYear = (label: string, ids: string[]) => drill('Completed · ' + label, ids, { status: 'finished', year: label === 'Unknown year' ? 'unknown' : label })

  return <div className="insights-page">
    <header className="page-heading"><div><h1>Insights</h1><p>Explore the subjects, authors, and perspectives in the books you’ve read.</p></div></header>
    <div className="insight-filters" aria-label="Insights filters">
      <div className="insight-filter-toolbar">
        <LibraryFilterMenu groups={groups} />
      </div>
      <ActiveLibraryFilters groups={groups} label="Active Insights filters" clearAll={() => {
        setCustom(false)
        setFilters(defaultFinishedInsightFilters)
      }} />
      {period === 'custom' && <div className="insight-filter-dates">
        <label>From<input type="date" max="9999-12-31" value={filters.from} onChange={event => patch({ from: event.target.value })} /></label>
        <label>Through<input type="date" max="9999-12-31" value={filters.to} onChange={event => patch({ to: event.target.value })} /></label>
      </div>}
    </div>
    {datesInvalid && <p role="alert" className="error">Choose an end date on or after the start date.</p>}
    {stats.observations.length > 0 && <section className="insight-section"><h2>Reading observations</h2><ul className="insight-observations">{stats.observations.map(observation => <li key={observation}>{observation}</li>)}</ul></section>}
    <section className="insight-section" aria-labelledby="reading-overview">
      <h2 id="reading-overview">Reading overview</h2>
      <div className="insight-metrics">
        <button disabled={!stats.finished} onClick={() => drill('Read', stats.selected, { status: 'finished' })}>
          <strong>{stats.finished}</strong><span>Books read</span>
        </button>
        <div><strong>{stats.finishedThisYear}</strong><span>Read in {year}</span></div>
        <div><strong>{stats.authors.length}</strong><span>Unique authors</span></div>
        <div><strong>{stats.averageRating?.toFixed(1) ?? '—'}</strong><span>Average rating{stats.rated ? ' · ' + stats.rated + ' rated' : ''}</span></div>
      </div>
    </section>
    <section className="insight-section" aria-labelledby="reading-exposure">
      <h2 id="reading-exposure">Archetype exposure</h2>
      <p className="muted">Each classified book contributes according to its estimated thematic emphasis. The chart averages those percentages.</p>
      <Radar exposure={stats.archetype} drill={drill} />
      <p className="muted insight-caption">The chart describes reading exposure. Unclassified books are excluded from the percentages.</p>
    </section>
    <div className="insight-columns">
      <section className="insight-section"><h2>Subjects</h2>
        <Ranking rows={stats.subjects} drill={(label, ids) => drill(label, ids, { subject: label })} empty="No subjects recorded for this selection." />
        <p className="muted insight-caption">{stats.subjectCoverage} of {stats.selected.length} books have subjects.</p>
      </section>
      <section className="insight-section"><h2>Genres</h2>
        <Ranking rows={stats.genres} drill={(label, ids) => drill(label, ids, { genre: label })} empty="No genres recorded for this selection." />
        <p className="muted insight-caption">{stats.genreCoverage} of {stats.selected.length} books have genres. Books can appear in multiple genres and subjects.</p>
      </section>
    </div>
    <section className="insight-section"><h2>Authors & perspectives</h2>
      <p className="muted">Gender and nationality count unique recorded authors. Book perspectives and settings are recorded separately.</p>
      <p className="muted insight-caption">{stats.authoredBooks} of {stats.selected.length} selected books have recorded authors.</p>
      <div className="insight-perspectives">
        {([
          ['Most read authors', stats.authors], ['Author gender', stats.genders], ['Author nationality', stats.nationalities],
          ['Book cultural perspectives', stats.perspectives], ['Book geographical settings', stats.settings],
        ] as const).map(([title, rows]) => <div key={title}><h3>{title}</h3><Ranking rows={rows} drill={(label, ids) => drill(
          title === 'Most read authors' ? label : title + ' · ' + label, ids, title === 'Most read authors' ? { author: label } : undefined
        )} empty="No records in this selection." limit={5} /></div>)}
      </div>
    </section>
    <section className="insight-section"><h2>Reading evolution</h2>
      <p className="muted">See how many books you completed each year. Expand a year to explore its subjects, genres, and archetype exposure.</p>
      <div className="insight-evolution">{[...stats.evolution].reverse().map(row => <Collapsible key={row.year ?? 'unknown'} className="insight-year">
        <CollapsibleTrigger asChild>
          <Button variant="ghost" className="insight-year-trigger">
            <strong>{row.year ?? 'Unknown year'}</strong>
            <span>{row.count} {row.count === 1 ? 'book read' : 'books read'}</span>
            <ChevronDown size={15} aria-hidden="true" />
            <span className="insight-track" aria-hidden="true"><span style={{ width: (row.count / largestYear * 100) + '%' }} /></span>
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="insight-year-content">
          <div className="insight-columns">
            <div><h3>Subjects</h3><Ranking rows={row.subjects} drill={(label, ids) => drill(label, ids, { subject: label, status: 'finished', year: String(row.year ?? 'unknown') })} empty="No subjects recorded." limit={4} /></div>
            <div><h3>Genres</h3><Ranking rows={row.genres} drill={(label, ids) => drill(label, ids, { genre: label, status: 'finished', year: String(row.year ?? 'unknown') })} empty="No genres recorded." limit={4} /></div>
          </div>
          <div className="insight-year-exposure">{row.exposure.weights.map((weight, index) => <Button key={weight.label} variant="ghost" disabled={!weight.count}
            onClick={() => drill(weight.label + ' · ' + (row.year ?? 'Unknown year'), weight.ids, { archetype: weight.label, status: 'finished', year: String(row.year ?? 'unknown') })}><i style={{ background: colors[index] }} />{weight.label} {row.exposure.classified ? wholePercent(weight.share) : '—'}</Button>)}</div>
          <Button variant="ghost" onClick={() => showYear(String(row.year ?? 'Unknown year'), row.ids)}><BookOpen size={16} /> Explore books <ArrowUpRight size={14} /></Button>
        </CollapsibleContent>
      </Collapsible>)}</div>
      {!stats.evolution.length && <p className="muted">No completed books in this selection.</p>}
    </section>
  </div>
}
