import { ListFilter, X } from 'lucide-react'
import { useRef, useState, type FocusEvent } from 'react'
import { words } from '../insights/classification'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { InputGroupAddon, InputGroupButton } from '@/components/ui/input-group'
import { cn } from '@/lib/utils'
import { BlankState, Menu, MenuCheckboxItem, MenuSub, SearchField } from './common'

// A searchable list keeps its search fixed: the menu itself doesn't scroll, only the options below the search do.
const searchMenu = (group: FilterGroup) => group.searchPlaceholder ? 'flex flex-col overflow-hidden' : undefined
const scrollingMenu = 'max-h-[min(var(--radix-dropdown-menu-content-available-height),24rem)] max-w-[min(18rem,calc(100vw-1rem))] overflow-y-auto'

export type FilterGroup = {
  label: string
  values: readonly string[]
  options: [value: string, label: string][]
  change: (value: string, checked: boolean) => void
  searchPlaceholder?: string
}

function focusFilterSearch(event: FocusEvent<HTMLDivElement>) {
  if (event.target === event.currentTarget) event.currentTarget.querySelector('input')?.focus()
}

// The filter menu. Each filter shows what it's set to in muted text beside its arrow: the one value, or how many when
// there are several. Below the filters, Clear filters removes them all, including ones set from Insights.
export function LibraryFilterMenu({ groups, active, clear }: {
  groups: FilterGroup[]
  // Every filter in effect, including ones the menu doesn't offer, such as a period or chart selection from Insights.
  active: FilterGroup[]
  clear: () => void
}) {
  const filtering = active.some(group => group.values.length > 0)
  // A secondary (filled grey) button while any filter is set, so it's clear the list is filtered.
  return <Menu label={filtering ? 'Filters, active' : 'Filters'} tooltip="Filters" align="start" contentClassName={cn(scrollingMenu, 'min-w-60')}
    triggerVariant={filtering ? 'secondary' : 'ghost'} trigger={<ListFilter size={19} aria-hidden="true" />}>
    {/* Filters set from Insights that the menu doesn't otherwise offer (a period, a chart's books, an archetype) are
        listed too while they're set, with their value beside the arrow; unticking one removes it. */}
    {[...groups, ...active.filter(group => group.values.length > 0 && !groups.some(offered => offered.label === group.label))]
      .map(group => <MenuSub label={group.label} key={group.label} value={filterSummary(group)}
      disabled={!group.searchPlaceholder && !group.options.length && !group.values.length}
      onFocus={group.searchPlaceholder ? focusFilterSearch : undefined} contentClassName={searchMenu(group)}>
      <FilterOptions group={group} />
    </MenuSub>)}
    {filtering && <>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={clear}>Clear filters</DropdownMenuItem>
    </>}
  </Menu>
}

function filterSummary(group: FilterGroup) {
  const [value] = group.values
  if (group.values.length > 1) return String(group.values.length)
  return value && (group.options.find(([option]) => option === value)?.[1] ?? value)
}

function FilterOptions({ group }: { group: FilterGroup }) {
  const [search, setSearch] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const terms = words(search).split(' ').filter(Boolean)
  const options = terms.length ? group.options.filter(([, label]) => {
    const normalized = words(label)
    return terms.every(term => normalized.includes(term))
  }) : group.options

  const list = <>
    {options.map(([value, label]) => <MenuCheckboxItem key={value}
      checked={group.values.includes(value)} onCheckedChange={checked => group.change(value, checked)}
      onSelect={event => event.preventDefault()}>
      {label}
    </MenuCheckboxItem>)}
    {!options.length && <BlankState role="status" className="min-h-0 px-2 py-3" title={terms.length ? 'No matches' : 'No options available'} />}
  </>

  return <>
    {group.searchPlaceholder && <SearchField className="mb-1 min-w-[min(11rem,calc(100vw-2rem))] shrink-0"
      ref={input} aria-label={group.searchPlaceholder} placeholder={group.searchPlaceholder}
        value={search} onChange={event => setSearch(event.target.value)} onKeyDown={event => {
          if (event.key === 'Escape' || event.key === 'Tab') return
          event.stopPropagation()
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            const items = event.currentTarget.closest('[role="menu"]')?.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]')
            if (items?.length) items[event.key === 'ArrowUp' ? items.length - 1 : 0]?.focus()
          }
        }}
      end={search && <InputGroupAddon align="inline-end">
        <InputGroupButton size="icon-xs" aria-label="Clear search" onClick={() => {
          setSearch('')
          input.current?.focus()
        }}><X aria-hidden="true" /></InputGroupButton>
      </InputGroupAddon>} />}
    {group.searchPlaceholder
      // Only the options scroll, from under the search to the menu's bottom edge, so nothing passes behind the search.
      ? <div className="-mx-1 -mb-1 min-h-0 flex-1 overflow-y-auto px-1 pb-1">{list}</div>
      : list}
  </>
}
