// Inline controls for a library row: reading status and completion year.
import { Bookmark, Calendar, Check, Eye, X } from 'lucide-react'
import { useState } from 'react'
import { statuses, type Entry, type Reading, type Status } from '@/library'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Input } from '@/components/ui/input'
import { FormField } from './common'

export const statusIcons = { want: Bookmark, reading: Eye, finished: Check, dnf: X } satisfies Record<Status, unknown>

export function RowStatus({ entry, change }: { entry: Entry; change: (status: Status) => void }) {
  const Icon = statusIcons[entry.status]
  return <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <Button variant="ghost" size="sm" aria-label={'Reading status for ' + entry.book.title + ': ' + statuses[entry.status]}
        className="row-status text-muted-foreground">
        <Icon data-icon="inline-start" />{statuses[entry.status]}
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start" collisionPadding={8} className="w-auto min-w-44">
      <DropdownMenuRadioGroup value={entry.status} onValueChange={value => change(value as Status)}>
        {(Object.keys(statuses) as Status[]).map(status => {
          const ItemIcon = statusIcons[status]
          return <DropdownMenuRadioItem key={status} value={status}><ItemIcon />{statuses[status]}</DropdownMenuRadioItem>
        })}
      </DropdownMenuRadioGroup>
    </DropdownMenuContent>
  </DropdownMenu>
}

export function RowYear({ entry, save }: { entry: Entry; save: (patch: Partial<Reading>) => Promise<void> }) {
  const [open, setOpen] = useState(false)
  const [date, setDate] = useState('')
  const [year, setYear] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const label = entry.finished_year ? String(entry.finished_year) : 'Add year'

  if (entry.status !== 'finished') {
    return <Button variant="ghost" size="sm" disabled className="row-year tabular-nums text-muted-foreground"
      aria-label={'Completion year for ' + entry.book.title + ': available once the book is marked Read'}><Calendar data-icon="inline-start" />—</Button>
  }

  async function submit(patch: Partial<Reading>) {
    setBusy(true); setError('')
    try { await save(patch); setOpen(false) }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save the year.') }
    finally { setBusy(false) }
  }

  const parsedYear = Number(year)
  const yearValid = Number.isInteger(parsedYear) && parsedYear >= 1 && parsedYear <= 9999
  return <Popover open={open} onOpenChange={next => {
    if (next) { setDate(entry.finished_at ?? ''); setYear(entry.finished_year ? String(entry.finished_year) : ''); setError('') }
    setOpen(next)
  }}>
    <PopoverTrigger asChild>
      <Button variant="ghost" size="sm" className={'row-year tabular-nums ' + (entry.finished_year ? '' : 'text-muted-foreground')}
        aria-label={'Completion year for ' + entry.book.title + ': ' + (entry.finished_year ?? 'not set')}><Calendar data-icon="inline-start" />{label}</Button>
    </PopoverTrigger>
    <PopoverContent align="start" collisionPadding={8} className="w-64">
      <form className="grid gap-3" onSubmit={event => {
        event.preventDefault()
        if (date) void submit({ finished_at: date, finished_year: Number(date.slice(0, 4)) })
        else if (yearValid) void submit({ finished_at: null, finished_year: parsedYear })
      }}>
        <FormField label="Completion year">{id => <Input id={id} type="number" min="1" max="9999" placeholder="Unknown" value={year}
          onChange={event => { setYear(event.target.value); setDate('') }} />}</FormField>
        <FormField label="Completion date">{id => <Input id={id} type="date" min="0001-01-01" max="9999-12-31" value={date}
          onChange={event => { setDate(event.target.value); if (event.target.value) setYear(event.target.value.slice(0, 4)) }} />}</FormField>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex justify-end gap-2">
          {(entry.finished_year || entry.finished_at) && <Button variant="ghost" size="sm" disabled={busy}
            onClick={() => void submit({ finished_at: null, finished_year: null })}>Clear</Button>}
          <Button type="submit" size="sm" disabled={busy || (!date && !yearValid)}>{busy ? 'Saving…' : 'Save'}</Button>
        </div>
      </form>
    </PopoverContent>
  </Popover>
}
