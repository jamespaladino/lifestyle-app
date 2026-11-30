// Radix-backed shadcn-style primitives with Folio's theme tokens.
import { AlertDialog, Collapsible as CollapsiblePrimitive, Dialog, DropdownMenu, Popover as PopoverPrimitive, Progress as ProgressPrimitive, Slider as SliderPrimitive, Tabs as TabsPrimitive } from 'radix-ui'
import { BookOpen, Check, ChevronDown, ChevronRight, LoaderCircle, Star, X } from 'lucide-react'
import { useState, type ComponentProps, type FocusEventHandler, type ReactNode, type SelectHTMLAttributes } from 'react'
import type { Metadata } from '../library'

import { Button } from './button'

export { Button } from './button'

// Adapted from the shadcn/ui Spinner for loading states with a text label.
export function Spinner() {
  return <LoaderCircle data-slot="spinner" className="spinner" size={16} aria-hidden="true" />
}

export const Collapsible = CollapsiblePrimitive.Root
export const CollapsibleTrigger = CollapsiblePrimitive.Trigger
export const CollapsibleContent = CollapsiblePrimitive.Content

// Adapted from the shadcn/ui Progress and Sheet components.
export function ProgressBar({ value, label }: { value: number; label: string }) {
  return <ProgressPrimitive.Root className="progress-bar" data-slot="progress" value={value} aria-label={label}
    getValueLabel={amount => amount + '%'}>
    <ProgressPrimitive.Indicator className="progress-bar-fill" data-slot="progress-indicator" style={{ width: value + '%' }} />
  </ProgressPrimitive.Root>
}

export const Sheet = Dialog.Root
export const SheetTrigger = Dialog.Trigger

export function SheetContent({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return <Dialog.Portal>
    <Dialog.Overlay className="overlay sheet-overlay" />
    <Dialog.Content className="sheet-content" data-slot="sheet-content">
      <div className="sheet-header">
        <Dialog.Title asChild><h2>{title}</h2></Dialog.Title>
        <Dialog.Description className="muted">{description}</Dialog.Description>
        <Dialog.Close asChild><Button size="icon" variant="ghost" className="sheet-close" aria-label="Close Ask AI"><X size={20} /></Button></Dialog.Close>
      </div>
      <div className="sheet-body">{children}</div>
    </Dialog.Content>
  </Dialog.Portal>
}

// Adapted from the shadcn/ui Tabs components.
export const Tabs = TabsPrimitive.Root

export function TabsList(props: ComponentProps<typeof TabsPrimitive.List>) {
  return <TabsPrimitive.List className="tabs-list" data-slot="tabs-list" {...props} />
}

export function TabsTrigger(props: ComponentProps<typeof TabsPrimitive.Trigger>) {
  return <TabsPrimitive.Trigger className="tabs-trigger" data-slot="tabs-trigger" {...props} />
}

export function TabsContent(props: ComponentProps<typeof TabsPrimitive.Content>) {
  return <TabsPrimitive.Content className="tabs-content" data-slot="tabs-content" {...props} />
}

// Adapted from the shadcn/ui Slider for single-value controls.
export function Slider({ label, value, step = 1, onChange }: { label: string; value: number; step?: number; onChange: (value: number) => void }) {
  return <SliderPrimitive.Root className="slider" data-slot="slider" min={0} max={100} step={step}
    value={[value]} onValueChange={([next]) => onChange(next)}>
    <SliderPrimitive.Track className="slider-track" data-slot="slider-track">
      <SliderPrimitive.Range className="slider-range" data-slot="slider-range" />
    </SliderPrimitive.Track>
    <SliderPrimitive.Thumb className="slider-thumb" data-slot="slider-thumb" aria-label={label} aria-valuetext={value + '%'} />
  </SliderPrimitive.Root>
}

export function SelectionCheckbox<Id extends string | number>({ label, ids, selected, disabled, toggle }: {
  label: string; ids: Id[]; selected: Set<Id>; disabled?: boolean; toggle: (ids: Id[], extend: boolean) => void
}) {
  const count = ids.filter(id => selected.has(id)).length
  return <input
    className="selection-checkbox" type="checkbox" aria-label={label}
    checked={ids.length > 0 && count === ids.length} disabled={disabled || !ids.length}
    ref={input => { if (input) input.indeterminate = count > 0 && count < ids.length }}
    onChange={event => toggle(ids, 'shiftKey' in event.nativeEvent && event.nativeEvent.shiftKey === true)}
  />
}

export function Select({ children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <span className="select"><select {...props}>{children}</select><ChevronDown size={14} aria-hidden /></span>
}

export function Modal({ title, description, children, close, wide = false, open = true, className = '' }: {
  title: string; description: string; children: ReactNode; close: () => void; wide?: boolean; open?: boolean; className?: string
}) {
  return <Dialog.Root open={open} onOpenChange={open => { if (!open) close() }}>
    <Dialog.Portal>
      <Dialog.Overlay className="overlay" />
      <Dialog.Content className={['modal', wide && 'wide', className].filter(Boolean).join(' ')}>
        <Dialog.Title asChild><h2>{title}</h2></Dialog.Title>
        <Dialog.Description className="muted">{description}</Dialog.Description>
        <Dialog.Close asChild><Button size="icon" variant="ghost" className="modal-close" aria-label="Close"><X size={20} /></Button></Dialog.Close>
        {children}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
}

export function ConfirmDelete({ title, description, action, busy, error, close, confirm }: {
  title: string; description: string; action: string; busy: boolean; error: string; close: () => void; confirm: () => void
}) {
  return <AlertDialog.Root open onOpenChange={open => { if (!open && !busy) close() }}>
    <AlertDialog.Portal>
      <AlertDialog.Overlay className="overlay" />
      <AlertDialog.Content className="modal">
        <AlertDialog.Title asChild><h2>{title}</h2></AlertDialog.Title>
        <AlertDialog.Description>{description}</AlertDialog.Description>
        {error && <p role="alert" className="error">{error}</p>}
        <div className="actions">
          <AlertDialog.Cancel asChild><Button disabled={busy}>Cancel</Button></AlertDialog.Cancel>
          <Button variant="destructive" disabled={busy} onClick={confirm}>{busy ? 'Deleting…' : action}</Button>
        </div>
      </AlertDialog.Content>
    </AlertDialog.Portal>
  </AlertDialog.Root>
}

// Adapted from the shadcn/ui Popover for dropdowns with form controls.
export function Popover({ label, trigger, children, align = 'end', textTrigger = false, pressed, open, onOpenChange }: {
  label: string; trigger: ReactNode; children: ReactNode; align?: 'start' | 'center' | 'end'
  textTrigger?: boolean; pressed?: boolean; open?: boolean; onOpenChange?: (open: boolean) => void
}) {
  return <PopoverPrimitive.Root open={open} onOpenChange={onOpenChange}>
    <PopoverPrimitive.Trigger asChild>
      <Button size={textTrigger ? 'default' : 'icon'} variant={pressed ? 'primary' : textTrigger ? 'outline' : 'ghost'}
        aria-label={label} aria-pressed={pressed}>{trigger}</Button>
    </PopoverPrimitive.Trigger>
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content align={align} sideOffset={5} className="menu control-popover" aria-label={label}>{children}</PopoverPrimitive.Content>
    </PopoverPrimitive.Portal>
  </PopoverPrimitive.Root>
}

export function Menu({ trigger, label, children, disabled, textTrigger = false, align = "end", triggerClassName, contentClassName }: { trigger: ReactNode; label: string; children: ReactNode; disabled?: boolean; textTrigger?: boolean; align?: "start" | "center" | "end"; triggerClassName?: string; contentClassName?: string }) {
  return <DropdownMenu.Root>
    <DropdownMenu.Trigger asChild disabled={disabled}><Button className={triggerClassName} size={textTrigger ? "default" : "icon"} variant={textTrigger ? "outline" : "ghost"} aria-label={label}>{trigger}</Button></DropdownMenu.Trigger>
    <DropdownMenu.Portal><DropdownMenu.Content align={align} sideOffset={5} className={contentClassName ? "menu " + contentClassName : "menu"}>{children}</DropdownMenu.Content></DropdownMenu.Portal>
  </DropdownMenu.Root>
}
export function MenuSub({ label, children, disabled, onFocus }: {
  label: string; children: ReactNode; disabled?: boolean; onFocus?: FocusEventHandler<HTMLDivElement>
}) {
  return <DropdownMenu.Sub>
    <DropdownMenu.SubTrigger className="menu-item menu-sub-trigger" disabled={disabled}>{label}<ChevronRight size={14} /></DropdownMenu.SubTrigger>
    <DropdownMenu.Portal><DropdownMenu.SubContent className="menu menu-sub-content" sideOffset={4} onFocus={onFocus}>{children}</DropdownMenu.SubContent></DropdownMenu.Portal>
  </DropdownMenu.Sub>
}

export function MenuChoice({ children }: { children: ReactNode }) {
  return <><span className="menu-choice-indicator" aria-hidden="true"><Check size={11} /></span><span>{children}</span></>
}

export const MenuCheckboxItem = DropdownMenu.CheckboxItem
export const MenuRadioGroup = DropdownMenu.RadioGroup
export const MenuRadioItem = DropdownMenu.RadioItem
export const MenuItemIndicator = DropdownMenu.ItemIndicator
export const MenuItem = DropdownMenu.Item
export const MenuSeparator = DropdownMenu.Separator

export function Cover({ book, index = 0, className = '' }: { book: Metadata; index?: number; className?: string }) {
  const [failed, setFailed] = useState('')
  const url = book.cover_url && /^https?:\/\//i.test(book.cover_url) ? book.cover_url : ''
  return <div className={'cover cover-' + (index % 6) + ' ' + className}>
    <div className="cover-art" aria-hidden="true"><BookOpen size={20} /><span>{book.title}</span><small>{book.authors[0]}</small></div>
    {url && failed !== url && <img src={url} alt="" loading="lazy" onError={() => setFailed(url)} />}
  </div>
}

export function Stars({ rating }: { rating: number | null }) {
  return rating ? <span className="stars" aria-label={rating + ' out of 5 stars'}>{Array.from({ length: 5 }, (_, i) => <Star key={i} size={13} fill={i < rating ? 'currentColor' : 'none'} />)}</span> : null
}
