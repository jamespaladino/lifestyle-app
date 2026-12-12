import { useMemo, type ComponentProps } from 'react'
import { cn } from '@/lib/utils'
import { localToday, type Entry } from '../library'
import type { ProfileData } from '../insights/classification'
import { defaultFinishedInsightFilters, readingStatistics, type Distribution } from '../insights/statistics'
import type { InsightDrill } from '../insights/library-drill'
import { Bar, BarChart, CartesianGrid, Label, Pie, PieChart, XAxis } from 'recharts'
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Item, ItemActions, ItemContent, ItemGroup, ItemTitle } from '@/components/ui/item'
import { BlankState } from './common'

type Drill = (label: string, ids: string[]) => void

// Insights cards keep shadcn's Card spacing but show the page through, with no fill of their own and a fainter outline
// (half the strength of Card's).
function InsightCard({ className, ...props }: ComponentProps<typeof Card>) {
  return <Card className={cn('bg-transparent ring-foreground/5', className)} {...props} />
}

function Stat({ label, value }: { label: string; value: number | string }) {
  return <InsightCard>
    <CardHeader className="gap-2">
      <CardDescription>{label}</CardDescription>
      <CardTitle className="font-serif text-[clamp(1.65rem,3.4vw,2.5rem)] leading-none font-normal tabular-nums">{value}</CardTitle>
    </CardHeader>
  </InsightCard>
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
        <Pie data={slices} dataKey="count" nameKey="key" innerRadius="62%" stroke="var(--background)" strokeWidth={2} className="cursor-pointer"
          onClick={(_, index) => open(slices[index])}>
          <Label content={({ viewBox }) => viewBox && 'cx' in viewBox && 'cy' in viewBox ?
            <text x={viewBox.cx} y={viewBox.cy} textAnchor="middle" dominantBaseline="middle">
              {/* The count and its noun, centred together as one block on the hole's middle. */}
              <tspan x={viewBox.cx} y={(viewBox.cy ?? 0) - 8} className="fill-foreground font-serif text-3xl tabular-nums">{rows.length}</tspan>
              <tspan x={viewBox.cx} y={(viewBox.cy ?? 0) + 16} className="fill-muted-foreground text-xs">{rows.length === 1 ? noun[0] : noun[1]}</tspan>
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

// Reading statistics as cards: a page of its own, and the content of Profile under the account's name.
export function Insights({ entries, profile, drill }: { entries: Entry[]; profile: ProfileData; drill: InsightDrill }) {
  const year = Number(localToday().slice(0, 4))
  // Insights covers every finished book; the page has no filters.
  const stats = useMemo(() => readingStatistics(entries, profile, { ...defaultFinishedInsightFilters, status: 'finished' }, year), [entries, profile, year])
  const showYear = (label: string, ids: string[]) => drill('Completed · ' + label, ids, { status: 'finished', year: label === 'Unknown year' ? 'unknown' : label })

  // Every card sits on one 24px grid: the same gap across a row as between rows.
  return <div className="@container grid gap-6">
    <section className="grid grid-cols-2 gap-6 @2xl:grid-cols-3" aria-label="Reading overview">
      <Stat label="Books read" value={stats.finished} />
      <Stat label={'Read in ' + year} value={stats.finishedThisYear} />
      <Stat label="Authors" value={stats.authors.length} />
    </section>
    <InsightCard>
      <CardHeader>
        <CardTitle><h2 className="text-2xl">Books read by year</h2></CardTitle>
        <CardDescription>Select a year to see its books.</CardDescription>
      </CardHeader>
      <CardContent><YearChart rows={stats.evolution} select={showYear} /></CardContent>
    </InsightCard>
    <div className="grid gap-6 @xl:grid-cols-2">
      <InsightCard>
        <CardHeader>
          <CardTitle><h2 className="text-2xl">Genres</h2></CardTitle>
          <CardDescription>{stats.genreCoverage} of {stats.selected.length} books have genres.</CardDescription>
        </CardHeader>
        <CardContent>
          <Donut rows={stats.genres} noun={['genre', 'genres']} drill={(label, ids) => drill(label, ids, { genre: label })}
            drillOther={(_, ids) => drill('Other genres', ids)} empty="No genres recorded for this selection." />
        </CardContent>
      </InsightCard>
      <InsightCard>
        <CardHeader>
          <CardTitle><h2 className="text-2xl">Authors</h2></CardTitle>
          <CardDescription>{stats.authoredBooks} of {stats.selected.length} books have recorded authors.</CardDescription>
        </CardHeader>
        <CardContent>
          <Donut rows={stats.authors} noun={['author', 'authors']} drill={(label, ids) => drill(label, ids, { author: label })}
            drillOther={(_, ids) => drill('Other authors', ids)} empty="No authors recorded for this selection." />
        </CardContent>
      </InsightCard>
    </div>
  </div>
}
