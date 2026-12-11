import { useMemo, useState } from 'react'
import { ArrowUpRight, BookOpen, ChevronDown } from 'lucide-react'
import { localToday, type Entry } from '../library'
import type { ProfileData } from '../insights/classification'
import { defaultFinishedInsightFilters, readingStatistics, type Distribution } from '../insights/statistics'
import type { InsightDrill } from '../insights/library-drill'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Progress } from '@/components/ui/progress'
import { Bar, BarChart, CartesianGrid, XAxis } from 'recharts'
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Item, ItemActions, ItemContent, ItemGroup, ItemTitle } from '@/components/ui/item'
import { BlankState } from './common'

type Drill = (label: string, ids: string[]) => void
const wholePercent = (value: number) => new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 }).format(value)
const colors = ['var(--artist)', 'var(--warrior)', 'var(--philosopher)']

function Stat({ label, value }: { label: string; value: number | string }) {
  return <Card>
    <CardHeader className="gap-2">
      <CardDescription>{label}</CardDescription>
      <CardTitle className="font-serif text-[clamp(1.65rem,3.4vw,2.5rem)] leading-none font-normal tabular-nums">{value}</CardTitle>
    </CardHeader>
  </Card>
}

function Ranking({ rows, drill, empty, limit = 8 }: { rows: Distribution[]; drill: Drill; empty: string; limit?: number }) {
  const [expanded, setExpanded] = useState(false)
  if (!rows.length) return <BlankState title={empty} />
  const maximum = Math.max(...rows.map(row => row.count))
  return <div className="grid gap-2">
    <ItemGroup className="gap-1 has-data-[size=xs]:gap-1">{(expanded ? rows : rows.slice(0, limit)).map(row => <div role="listitem" key={row.label + ':' + row.ids[0]}>
      <Item asChild size="xs"><button type="button" className="w-full gap-y-1.5 text-left hover:bg-muted" onClick={() => drill(row.label, row.ids)}>
        <ItemContent><ItemTitle className="font-normal wrap-anywhere">{row.label}</ItemTitle></ItemContent>
        <ItemActions className="font-medium tabular-nums">{row.count}</ItemActions>
        <Progress aria-hidden="true" className="basis-full *:data-[slot=progress-indicator]:bg-chart" value={row.count / maximum * 100} />
      </button></Item>
    </div>)}</ItemGroup>
    {rows.length > limit && <Button variant="ghost" size="sm" className="justify-self-start" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? 'Show fewer' : 'Show all ' + rows.length}</Button>}
  </div>
}


// shadcn's bar chart: one bar per year with a dated completion, oldest first. Selecting a bar opens that year's books.
const yearChartConfig = { count: { label: 'Books read', color: 'var(--chart)' } } satisfies ChartConfig

function YearChart({ rows, select }: { rows: ReturnType<typeof readingStatistics>['evolution']; select: (label: string, ids: string[]) => void }) {
  const data = rows.filter(row => row.year !== null).map(row => ({ year: String(row.year), count: row.count, ids: row.ids }))
  if (!data.length) return <BlankState title="No completion years in this selection" />
  return <ChartContainer config={yearChartConfig} className="aspect-auto h-56 w-full"
    role="img" aria-label={'Books read by year: ' + data.map(row => row.year + ' ' + row.count).join(', ')}>
    <BarChart accessibilityLayer data={data}>
      <CartesianGrid vertical={false} />
      <XAxis dataKey="year" tickLine={false} tickMargin={10} axisLine={false} />
      <ChartTooltip cursor={false} content={<ChartTooltipContent hideLabel={false} />} />
      <Bar dataKey="count" fill="var(--color-count)" radius={4} className="cursor-pointer"
        onClick={entry => { const row = entry.payload as { year: string; ids: string[] } | undefined; if (row) select(row.year, row.ids) }} />
    </BarChart>
  </ChartContainer>
}

// On the profile page, Insights is a section under the account's name, so its heading is a level down.
export function Insights({ entries, profile, drill, section = false }: { entries: Entry[]; profile: ProfileData; drill: InsightDrill; section?: boolean }) {
  const year = Number(localToday().slice(0, 4))
  // Insights covers every finished book; the page has no filters.
  const stats = useMemo(() => readingStatistics(entries, profile, { ...defaultFinishedInsightFilters, status: 'finished' }, year), [entries, profile, year])
  const largestYear = stats.evolution.reduce((largest, row) => Math.max(largest, row.count), 0)
  const showYear = (label: string, ids: string[]) => drill('Completed · ' + label, ids, { status: 'finished', year: label === 'Unknown year' ? 'unknown' : label })

  return <div className="@container mx-auto grid max-w-6xl gap-8">
    <header>{section ? <h2>Insights</h2> : <h1>Insights</h1>}</header>
    <section className="grid gap-4" aria-label="Reading overview">
      <div className="grid grid-cols-2 gap-4 @2xl:grid-cols-3">
        <Stat label="Books read" value={stats.finished} />
        <Stat label={'Read in ' + year} value={stats.finishedThisYear} />
        <Stat label="Authors" value={stats.authors.length} />
      </div>
    </section>
    <Card>
      <CardHeader>
        <CardTitle><h2 className="text-2xl">Books read by year</h2></CardTitle>
        <CardDescription>Select a year to see its books.</CardDescription>
      </CardHeader>
      <CardContent><YearChart rows={stats.evolution} select={showYear} /></CardContent>
    </Card>
    <div className="grid gap-4 @xl:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle><h2 className="text-2xl">Genres</h2></CardTitle>
          <CardDescription>{stats.genreCoverage} of {stats.selected.length} books have genres.</CardDescription>
        </CardHeader>
        <CardContent>
          <Ranking rows={stats.genres} drill={(label, ids) => drill(label, ids, { genre: label })} empty="No genres recorded for this selection." />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle><h2 className="text-2xl">Authors</h2></CardTitle>
          <CardDescription>{stats.authoredBooks} of {stats.selected.length} books have recorded authors.</CardDescription>
        </CardHeader>
        <CardContent>
          <Ranking rows={stats.authors} drill={(label, ids) => drill(label, ids, { author: label })} empty="No authors recorded for this selection." />
        </CardContent>
      </Card>
    </div>
    <section className="grid gap-4" aria-labelledby="reading-evolution">
      <h2 className="text-2xl" id="reading-evolution">Reading evolution</h2>
      {stats.evolution.length > 0 ? <div className="grid gap-2">
        {[...stats.evolution].reverse().map(row => <Collapsible key={row.year ?? 'unknown'}>
          <Card className="gap-0 py-0">
            <CollapsibleTrigger asChild>
              <Button variant="ghost" className="group grid h-auto w-full grid-cols-[minmax(0,1fr)_auto_auto] gap-x-3 gap-y-2 rounded-xl p-4 text-left focus-visible:ring-inset">
                <span className="font-medium">{row.year ?? 'Unknown year'}</span>
                <span className="text-muted-foreground">{row.count} {row.count === 1 ? 'book read' : 'books read'}</span>
                <ChevronDown className="text-muted-foreground group-data-[state=open]:rotate-180" aria-hidden="true" />
                <Progress aria-hidden="true" className="col-span-full *:data-[slot=progress-indicator]:bg-chart" value={row.count / largestYear * 100} />
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <CardContent className="grid gap-4 border-t py-4">
                <div className="grid gap-2">
                  <h3 className="text-lg">Genres</h3>
                  <Ranking rows={row.genres} drill={(label, ids) => drill(label, ids, { genre: label, status: 'finished', year: String(row.year ?? 'unknown') })} empty="No genres recorded." limit={4} />
                </div>
                <div className="flex flex-wrap gap-2">{row.exposure.weights.map((weight, index) => <Button key={weight.label} variant="outline" size="sm" disabled={!weight.count}
                  onClick={() => drill(weight.label + ' · ' + (row.year ?? 'Unknown year'), weight.ids, { archetype: weight.label, status: 'finished', year: String(row.year ?? 'unknown') })}>
                  <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: colors[index] }} />
                  {weight.label} {row.exposure.classified ? wholePercent(weight.share) : '—'}
                </Button>)}</div>
                <Button variant="ghost" className="justify-self-start" onClick={() => showYear(String(row.year ?? 'Unknown year'), row.ids)}><BookOpen /> Explore books <ArrowUpRight /></Button>
              </CardContent>
            </CollapsibleContent>
          </Card>
        </Collapsible>)}
      </div> : <BlankState title="No completed books in this selection." />}
    </section>
  </div>
}
