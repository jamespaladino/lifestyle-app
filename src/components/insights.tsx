import { useMemo, useState } from 'react'
import { ArrowUpRight, BookOpen, ChevronDown } from 'lucide-react'
import { localToday, type Entry } from '../library'
import type { ProfileData } from '../insights/classification'
import { defaultFinishedInsightFilters, readingStatistics, type Distribution } from '../insights/statistics'
import type { InsightDrill } from '../insights/library-drill'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Progress } from '@/components/ui/progress'
import { Bar, BarChart, CartesianGrid, Label, Pie, PieChart, XAxis } from 'recharts'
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


// shadcn's donut chart, with the total in the middle: the five largest rows as slices, the rest together as Other.
// The legend below names each slice with its count; selecting a slice or its row opens those books.
const donutColors = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)']

function Donut({ rows, noun, drill, drillOther, empty }: {
  rows: Distribution[]; noun: [one: string, many: string]; drill: Drill; drillOther: Drill; empty: string
}) {
  if (!rows.length) return <BlankState title={empty} />
  const rest = rows.slice(donutColors.length)
  const slices = [
    ...rows.slice(0, donutColors.length).map((row, index) => ({ ...row, key: 'slice' + index, fill: donutColors[index], other: false })),
    ...(rest.length ? [{ label: 'Other', count: rest.reduce((sum, row) => sum + row.count, 0),
      ids: [...new Set(rest.flatMap(row => row.ids))], key: 'other', fill: 'var(--chart-other)', other: true }] : []),
  ]
  const config = Object.fromEntries(slices.map(slice => [slice.key, { label: slice.label, color: slice.fill }])) satisfies ChartConfig
  const open = (slice: typeof slices[number]) => (slice.other ? drillOther : drill)(slice.label, slice.ids)
  return <div className="grid gap-4">
    <ChartContainer config={config} className="mx-auto aspect-square h-48"
      role="img" aria-label={rows.length + ' ' + noun[1] + ': ' + slices.map(slice => slice.label + ' ' + slice.count).join(', ')}>
      <PieChart>
        <ChartTooltip cursor={false} content={<ChartTooltipContent hideLabel nameKey="key" />} />
        <Pie data={slices} dataKey="count" nameKey="key" innerRadius="62%" stroke="var(--card)" strokeWidth={2} className="cursor-pointer"
          onClick={(_, index) => open(slices[index])}>
          <Label content={({ viewBox }) => viewBox && 'cx' in viewBox && 'cy' in viewBox ?
            <text x={viewBox.cx} y={viewBox.cy} textAnchor="middle" dominantBaseline="middle">
              <tspan x={viewBox.cx} y={viewBox.cy} className="fill-foreground font-serif text-3xl tabular-nums">{rows.length}</tspan>
              <tspan x={viewBox.cx} y={(viewBox.cy ?? 0) + 24} className="fill-muted-foreground text-xs">{rows.length === 1 ? noun[0] : noun[1]}</tspan>
            </text> : null} />
        </Pie>
      </PieChart>
    </ChartContainer>
    <ItemGroup className="gap-1 has-data-[size=xs]:gap-1">{slices.map(slice => <div role="listitem" key={slice.key}>
      <Item asChild size="xs"><button type="button" className="w-full text-left hover:bg-muted" onClick={() => open(slice)}>
        <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ background: slice.fill }} />
        <ItemContent><ItemTitle className="font-normal wrap-anywhere">{slice.other ? 'Other (' + rest.length + ')' : slice.label}</ItemTitle></ItemContent>
        <ItemActions className="font-medium tabular-nums">{slice.count}</ItemActions>
      </button></Item>
    </div>)}</ItemGroup>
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

  // On its own page, the Page around it carries the title; inside Profile it's a section with its own heading.
  return <div className="@container grid gap-8">
    {section && <header><h2>Insights</h2></header>}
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
          <Donut rows={stats.genres} noun={['genre', 'genres']} drill={(label, ids) => drill(label, ids, { genre: label })}
            drillOther={(_, ids) => drill('Other genres', ids)} empty="No genres recorded for this selection." />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle><h2 className="text-2xl">Authors</h2></CardTitle>
          <CardDescription>{stats.authoredBooks} of {stats.selected.length} books have recorded authors.</CardDescription>
        </CardHeader>
        <CardContent>
          <Donut rows={stats.authors} noun={['author', 'authors']} drill={(label, ids) => drill(label, ids, { author: label })}
            drillOther={(_, ids) => drill('Other authors', ids)} empty="No authors recorded for this selection." />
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
