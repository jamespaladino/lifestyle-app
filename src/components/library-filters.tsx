import { ChevronDown, ListFilter, Search, X } from 'lucide-react'
import { useRef, useState, type FocusEvent } from 'react'
import { words } from '../insights/classification'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import { BlankState, Menu, MenuCheckboxItem, MenuSub } from './common'

const scrollingMenu = 'max-h-(--radix-dropdown-menu-content-available-height) max-w-[min(18rem,calc(100vw-1rem))] overflow-y-auto'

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

export function FilterDropdown({ group }: { group: FilterGroup }) {
  return <Menu label={group.label} textTrigger align="start" disabled={!group.options.length}
    contentClassName={scrollingMenu} onFocus={group.searchPlaceholder ? focusFilterSearch : undefined}
    trigger={<>
      {group.label}
      {group.values.length > 0 && <Badge variant="secondary" className="px-1.5">{group.values.length}</Badge>}
      <ChevronDown className="text-muted-foreground" aria-hidden="true" />
    </>}>
    <FilterOptions group={group} />
  </Menu>
}

export function LibraryFilterMenu({ groups, needsReview, changeReview }: {
  groups: FilterGroup[]
  needsReview?: boolean
  changeReview?: (checked: boolean) => void
}) {
  return <Menu label="Filters" tooltip="Filters" align="start" contentClassName={scrollingMenu} trigger={<ListFilter size={19} aria-hidden="true" />}>
    {groups.map(group => <MenuSub label={group.label} key={group.label} disabled={!group.searchPlaceholder && !group.options.length && !group.values.length}
      onFocus={group.searchPlaceholder ? focusFilterSearch : undefined}>
      <FilterOptions group={group} />
    </MenuSub>)}
    {changeReview && <MenuCheckboxItem checked={needsReview} onCheckedChange={changeReview} onSelect={event => event.preventDefault()}>
      Needs review
    </MenuCheckboxItem>}
  </Menu>
}

function FilterOptions({ group, selectedFirst = false }: { group: FilterGroup; selectedFirst?: boolean }) {
  const [search, setSearch] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const [initiallyChecked] = useState(() => new Set(selectedFirst ? group.values : []))
  const terms = words(search).split(' ').filter(Boolean)
  const ordered = selectedFirst ? [...group.options].sort(([a], [b]) => Number(initiallyChecked.has(b)) - Number(initiallyChecked.has(a))) : group.options
  const options = terms.length ? ordered.filter(([, label]) => {
    const normalized = words(label)
    return terms.every(term => normalized.includes(term))
  }) : ordered

  return <>
    {group.searchPlaceholder && <InputGroup className="sticky -top-1 z-10 mb-1 min-w-[min(11rem,calc(100vw-2rem))] bg-popover">
      <InputGroupAddon><Search aria-hidden="true" /></InputGroupAddon>
      <InputGroupInput ref={input} role="searchbox" aria-label={group.searchPlaceholder} placeholder={group.searchPlaceholder}
        value={search} onChange={event => setSearch(event.target.value)} onKeyDown={event => {
          if (event.key === 'Escape' || event.key === 'Tab') return
          event.stopPropagation()
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            const items = event.currentTarget.closest('[role="menu"]')?.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]')
            if (items?.length) items[event.key === 'ArrowUp' ? items.length - 1 : 0]?.focus()
          }
        }} />
      {search && <InputGroupAddon align="inline-end">
        <InputGroupButton size="icon-xs" aria-label="Clear search" onClick={() => {
          setSearch('')
          input.current?.focus()
        }}><X aria-hidden="true" /></InputGroupButton>
      </InputGroupAddon>}
    </InputGroup>}
    {options.map(([value, label]) => <MenuCheckboxItem key={value}
      checked={group.values.includes(value)} onCheckedChange={checked => group.change(value, checked)}
      onSelect={event => event.preventDefault()}>
      {label}
    </MenuCheckboxItem>)}
    {!options.length && <BlankState role="status" className="min-h-0 px-2 py-3" title={terms.length ? 'No matches' : 'No options available'} />}
  </>
}

export function ActiveLibraryFilters({ groups, needsReview, clearReview, clearAll, label = 'Active library filters' }: {
  groups: FilterGroup[]
  needsReview?: boolean
  clearReview?: () => void
  clearAll?: () => void
  label?: string
}) {
  const active = groups.filter(group => group.values.length > 0)
  if (!active.length && !needsReview) return null
  return <ul className="library-filter-chips" aria-label={label}>
    {active.map(group => {
      const [value] = group.values
      if (group.values.length === 1) {
        const label = group.label + ': ' + (group.options.find(([option]) => option === value)?.[1] ?? value)
        return <li key={group.label}><FilterChip label={label} remove={() => group.change(value, false)} /></li>
      }
      const count = group.values.length + ' selected'
      return <li key={group.label} className="library-filter-group">
        <span className="library-filter-group-label">{group.label}</span>
        <span className="library-filter-group-operator">any of</span>
        <Menu label={'Edit ' + group.label + ' filters, ' + count} textTrigger align="start"
          triggerClassName="library-filter-group-edit" contentClassName={scrollingMenu}
          onFocus={group.searchPlaceholder ? focusFilterSearch : undefined}
          trigger={<>{count}<ChevronDown size={13} aria-hidden="true" /></>}>
          <FilterOptions group={group} selectedFirst />
        </Menu>
        <Button size="icon" variant="ghost" className="library-filter-group-clear"
          aria-label={'Clear ' + group.label + ' filters'} onClick={() => group.values.forEach(value => group.change(value, false))}>
          <X size={14} aria-hidden="true" />
        </Button>
      </li>
    })}
    {needsReview && clearReview && <li><FilterChip label="Needs review" remove={clearReview} /></li>}
    {clearAll && <li><Button variant="ghost" className="library-filter-clear-all" aria-label="Clear filters" onClick={clearAll}>Clear</Button></li>}
  </ul>
}

function FilterChip({ label, remove }: { label: string; remove: () => void }) {
  return <Badge asChild variant="secondary" className="library-filter-chip h-7 cursor-pointer px-2.5 hover:bg-accent">
    <button type="button" onClick={remove} aria-label={'Remove filter: ' + label}>
      <span>{label}</span><X data-icon="inline-end" aria-hidden="true" />
    </button>
  </Badge>
}
