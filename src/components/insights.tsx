import { Fragment, useMemo, useState, type Dispatch, type SetStateAction } from 'react'
import { ArrowUpRight, BookOpen, CalendarDays, ChevronDown } from 'lucide-react'
import { localToday, type Entry } from '../library'
import { archetypes, classification, labels, unclassified, words, type ArchetypeFilter, type ProfileData } from '../insights/classification'
import { defaultFinishedInsightFilters, filterValues, readingStatistics, type Distribution, type FinishedInsightFilters } from '../insights/statistics'
import type { InsightDrill } from '../insights/library-drill'
import { ActiveLibraryFilters, type FilterGroup } from './library-filters'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Empty, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Button } from '@/components/ui/button'
import { PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar as RechartsRadar, RadarChart } from 'recharts'
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Progress } from '@/components/ui/progress'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Item, ItemActions, ItemContent, ItemGroup, ItemMedia, ItemSeparator, ItemTitle } from '@/components/ui/item'
import { FormField } from './common'

type Drill = (label: string, ids: string[]) => void
const wholePercent = (value: number) => new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 }).format(value)
const colors = ['var(--artist)', 'var(--warrior)', 'var(--philosopher)']

function InsightFacet({ group }: { group: FilterGroup }) {
  return <Popover>
    <PopoverTrigger asChild>
      <Button variant="outline" disabled={!group.options.length}>
        {group.label}
        {group.values.length > 0 && <Badge variant="secondary" className="px-1.5">{group.values.length}</Badge>}
        <ChevronDown className="text-muted-foreground" aria-hidden="true" />
      </Button>
    </PopoverTrigger>
    <PopoverContent align="start" collisionPadding={8} aria-label={group.label}
      className="w-64 max-w-[calc(100vw-1rem)] p-0">
      <Command label={group.label} filter={(value, search) => {
        const label = words(value)
        return words(search).split(' ').every(term => label.includes(term)) ? 1 : 0
      }}>
        <CommandInput placeholder={group.searchPlaceholder ?? 'Search ' + group.label.toLowerCase()} />
        <CommandList className="max-h-[min(16rem,calc(var(--radix-popover-content-available-height)-3rem))] px-1 pt-2">
          <CommandEmpty>No matches</CommandEmpty>
          {group.options.map(([value, label]) => {
            const checked = group.values.includes(value)
            return <CommandItem key={value} value={label} data-checked={checked} aria-label={checked ? label + ', selected' : label}
              onSelect={() => group.change(value, !checked)}>{label}</CommandItem>
          })}
        </CommandList>
      </Command>
    </PopoverContent>
  </Popover>
}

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
  if (!rows.length) return <p className="text-sm text-muted-foreground">{empty}</p>
  const maximum = Math.max(...rows.map(row => row.count))
  return <div className="grid gap-2">
    <ItemGroup className="gap-1 has-data-[size=xs]:gap-1">{(expanded ? rows : rows.slice(0, limit)).map(row => <div role="listitem" key={row.label + ':' + row.ids[0]}>
      <Item asChild size="xs"><button type="button" className="w-full gap-y-1.5 text-left hover:bg-muted" onClick={() => drill(row.label, row.ids)}>
        <ItemContent><ItemTitle className="font-normal wrap-anywhere">{row.label}</ItemTitle></ItemContent>
        <ItemActions className="font-medium tabular-nums">{row.count}</ItemActions>
        <Progress aria-hidden="true" className="basis-full" value={row.count / maximum * 100} />
      </button></Item>
    </div>)}</ItemGroup>
    {rows.length > limit && <Button variant="ghost" size="sm" className="justify-self-start" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? 'Show fewer' : 'Show all ' + rows.length}</Button>}
  </div>
}

const radarConfig = {
  share: { label: 'Exposure', color: 'var(--foreground)' },
  ...Object.fromEntries(archetypes.map((name, index) => [name, { label: name, color: colors[index] }])),
} satisfies ChartConfig

function Radar({ exposure, drill }: { exposure: ReturnType<typeof readingStatistics>['archetype']; drill: InsightDrill }) {
  const data = exposure.weights.map((row, index) => ({ ...row, color: colors[index] }))
  return <div className="grid min-w-0 items-center gap-4 @2xl:grid-cols-2">
    {exposure.classified > 0 ? <ChartContainer config={radarConfig} className="aspect-square max-h-64 w-full min-w-0"
      role="img" aria-label={'Archetype radar, ' +
        exposure.weights.map(row => row.label + ' ' + wholePercent(row.share)).join(', ')}>
      <RadarChart data={data} outerRadius="72%">
        <PolarGrid stroke="var(--border)" />
        <PolarAngleAxis dataKey="label" tick={{ fill: 'var(--foreground)', fontSize: 12, fontWeight: 600 }} />
        <PolarRadiusAxis domain={[0, 1]} tick={false} axisLine={false} />
        <ChartTooltip cursor={false} content={<ChartTooltipContent hideIndicator
          formatter={(_value, _name, item) => <span className="tabular-nums">
            {item.payload.label} · {wholePercent(item.payload.share)} · {item.payload.count} {item.payload.count === 1 ? 'book' : 'books'}
          </span>} />} />
        <RechartsRadar dataKey="share" stroke="var(--color-share)" strokeWidth={2} fill="var(--color-share)" fillOpacity={0.12}
          dot={({ cx, cy, payload }) => <circle key={payload.label} cx={cx} cy={cy} r={5} fill={payload.color} stroke="var(--card)" strokeWidth={2} />}
          activeDot={false} isAnimationActive={false} />
      </RadarChart>
    </ChartContainer> : <Empty className="min-h-32 border border-dashed p-4 md:p-6">
      <EmptyHeader><EmptyTitle>No classified books in this selection</EmptyTitle></EmptyHeader>
    </Empty>}
    <div className="grid min-w-0 gap-3">
      <ItemGroup className="gap-0 has-data-[size=sm]:gap-0">{exposure.weights.map((row, index) => <Fragment key={row.label}>
        {index > 0 && <ItemSeparator className="my-0" />}
        <div role="listitem"><Item asChild size="sm"><button type="button" className="w-full text-left hover:bg-muted disabled:opacity-60"
          disabled={!row.ids.length} onClick={() => drill(row.label, row.ids, { archetype: row.label })}>
          <ItemMedia><span className="size-2.5 rounded-full" style={{ background: colors[index] }} /></ItemMedia>
          <ItemContent><ItemTitle>{row.label}</ItemTitle></ItemContent>
          <ItemActions className="gap-2 sm:gap-4">
            <span className="font-semibold tabular-nums">{exposure.classified ? wholePercent(row.share) : '—'}</span>
            <span className="w-16 text-right text-xs text-muted-foreground tabular-nums">{row.count} {row.count === 1 ? 'book' : 'books'}</span>
          </ItemActions>
        </button></Item></div>
      </Fragment>)}</ItemGroup>
      <p className="text-sm text-muted-foreground">{exposure.classified} of {exposure.total} selected books classified.</p>
      {exposure.unclassifiedIds.length > 0 && <Button variant="outline" size="sm" className="justify-self-start" onClick={() => drill('Unclassified', exposure.unclassifiedIds, { archetype: unclassified })}>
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
  function changeFacet(key: 'genre' | 'archetype', value: string, checked: boolean) {
    setFilters(current => {
      const selected = filterValues<string>(current[key])
      return { ...current, [key]: checked ? [...new Set([...selected, value])] : selected.filter(option => option !== value) }
    })
  }
  const datesInvalid = Boolean(filters.from && filters.to && filters.from > filters.to)
  const genreOptions: FilterGroup['options'] = labels(classes.flatMap(row => row.genres)).sort().map(label => [label, label])
  const groups: FilterGroup[] = [
    { label: 'Period', values: period === 'all' ? [] : [period],
      options: [['this', 'This year'], ['last', 'Last year'], ['custom', 'Custom range']],
      change: (value, checked) => {
        setCustom(checked && value === 'custom')
        if (!checked) patch({ from: '', to: '' })
        else if (value === 'this') patch(thisYear)
        else if (value === 'last') patch(lastYear)
      } },
    { label: 'Genre', searchPlaceholder: 'Search genres', values: filterValues(filters.genre), options: genreOptions,
      change: (value, checked) => changeFacet('genre', value, checked) },
    { label: 'Archetype', values: filterValues<ArchetypeFilter>(filters.archetype),
      options: [...archetypes.map((name): [string, string] => [name, name]), [unclassified, 'Unclassified']],
      change: (value, checked) => changeFacet('archetype', value, checked) },
  ]
  const [periodGroup, ...facets] = groups
  const periods: [string, string][] = [['all', 'All time'], ...periodGroup.options]
  const periodLabel = periods.find(([value]) => value === period)?.[1]
  const largestYear = stats.evolution.reduce((largest, row) => Math.max(largest, row.count), 0)
  const showYear = (label: string, ids: string[]) => drill('Completed · ' + label, ids, { status: 'finished', year: label === 'Unknown year' ? 'unknown' : label })

  return <div className="@container mx-auto grid max-w-6xl gap-8">
    <header><h1>Insights</h1></header>
    <div className="grid gap-3" role="group" aria-label="Insights filters">
      <div className="flex flex-wrap items-center gap-2">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" aria-label={'Period: ' + periodLabel}>
              <CalendarDays />{periodLabel}
              <ChevronDown className="text-muted-foreground" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuRadioGroup value={period} onValueChange={value => periodGroup.change(value, value !== 'all')}>
              {periods.map(([value, label]) => <DropdownMenuRadioItem key={value} value={value}>{label}</DropdownMenuRadioItem>)}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        {facets.map(group => <InsightFacet key={group.label} group={group} />)}
      </div>
      <ActiveLibraryFilters groups={groups} label="Active Insights filters" clearAll={() => {
        setCustom(false)
        setFilters(defaultFinishedInsightFilters)
      }} />
      {period === 'custom' && <Card size="sm" className="w-full max-w-md">
        <CardContent className="grid gap-3 @sm:grid-cols-2">
          <FormField label="From">{id => <Input id={id} type="date" max="9999-12-31" value={filters.from} aria-invalid={datesInvalid}
            onChange={event => patch({ from: event.target.value })} />}</FormField>
          <FormField label="Through">{id => <Input id={id} type="date" max="9999-12-31" value={filters.to} aria-invalid={datesInvalid}
            onChange={event => patch({ to: event.target.value })} />}</FormField>
        </CardContent>
      </Card>}
      {datesInvalid && <Alert variant="destructive"><AlertDescription>Choose an end date on or after the start date.</AlertDescription></Alert>}
    </div>
    {stats.observations.length > 0 && <Card>
      <CardHeader><CardTitle><h2 className="text-xl">Reading observations</h2></CardTitle></CardHeader>
      <CardContent>
        <ul className="grid list-disc gap-1.5 pl-4 text-muted-foreground">
          {stats.observations.map(observation => <li key={observation}>{observation}</li>)}
        </ul>
      </CardContent>
    </Card>}
    <section className="grid gap-4" aria-labelledby="reading-overview">
      <h2 className="text-2xl" id="reading-overview">Reading overview</h2>
      <div className="grid grid-cols-2 gap-4 @2xl:grid-cols-4">
        <Stat label="Books read" value={stats.finished} />
        <Stat label={'Read in ' + year} value={stats.finishedThisYear} />
        <Stat label="Unique authors" value={stats.authors.length} />
        <Stat label={'Average rating' + (stats.rated ? ' · ' + stats.rated + ' rated' : '')} value={stats.averageRating?.toFixed(1) ?? '—'} />
      </div>
    </section>
    <Card>
      <CardHeader>
        <CardTitle><h2 className="text-2xl">Archetype exposure</h2></CardTitle>
        <CardDescription>Average archetype weights across classified books in this selection.</CardDescription>
      </CardHeader>
      <CardContent><Radar exposure={stats.archetype} drill={drill} /></CardContent>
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
                <Progress aria-hidden="true" className="col-span-full" value={row.count / largestYear * 100} />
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
      </div> : <Card><CardContent className="text-muted-foreground">No completed books in this selection.</CardContent></Card>}
    </section>
  </div>
}
