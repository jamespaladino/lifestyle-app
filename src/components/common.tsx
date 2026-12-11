// Folio compositions built from the shadcn/ui components in ./ui.
import { BookOpen, Star, XIcon } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ComponentProps, type FocusEventHandler, type ReactNode } from 'react'
import type { Metadata } from '@/library'
import { cn } from '@/lib/utils'
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Field, FieldLabel } from '@/components/ui/field'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Drawer, DrawerClose, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle } from '@/components/ui/drawer'
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuPortal, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Popover as PopoverRoot, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

// Folio's serif headings for dialog and sheet titles.
export const headingTitle = 'font-serif text-2xl font-normal leading-tight tracking-tight'

// Whether the screen is phone-sized. Read synchronously on first render so a drawer doesn't start as a dialog.
const phoneQuery = '(max-width: 767px)'
export function usePhone() {
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && window.matchMedia(phoneQuery).matches)
  useEffect(() => {
    const query = window.matchMedia(phoneQuery)
    const update = () => setPhone(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  return phone
}

// The part of the layout viewport hidden below the visible area, mostly by the on-screen keyboard, the visible
// height, and how far the visible area is scrolled down the layout viewport. iOS Safari doesn't shrink the layout for
// its keyboard, so a bottom drawer uses these to sit above it and a full-screen page to fill exactly the visible area.
export function useVisibleArea(active: boolean) {
  const [area, setArea] = useState<{ below: number; height: number; top: number }>()
  useEffect(() => {
    const viewport = window.visualViewport
    if (!active || !viewport) return
    const update = () => setArea({ below: Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop), height: viewport.height, top: viewport.offsetTop })
    update()
    viewport.addEventListener('resize', update)
    viewport.addEventListener('scroll', update)
    return () => { viewport.removeEventListener('resize', update); viewport.removeEventListener('scroll', update) }
  }, [active])
  return area
}

// On phones, a full-screen form shows as a page in the main content rather than a drawer, so typing works as on any
// page. Returns where to render it (null on larger screens) and the area above the keyboard. While it is open the
// rest of the page is hidden, and the phone's back gesture closes it instead of leaving the screen underneath.
// Phone pages can stack, such as adding a note from a conversation: each knows its own history step, and the
// page underneath stays hidden until the last one closes. A page with its own route, such as Settings, already has a
// history step, so it passes `ownHistory: false` and Back leaves it through the route instead.
let nextPage = 0
let openPages = 0
export function usePhonePage(close: () => void, { ownHistory = true } = {}) {
  const phone = usePhone()
  const root = phone && typeof document !== 'undefined' ? document.getElementById('entry-page-root') : null
  const visible = useVisibleArea(Boolean(root))
  const closeRef = useRef(close)
  closeRef.current = close
  useEffect(() => {
    if (!root) return
    const scrolled = window.scrollY
    const page = ++nextPage
    openPages++
    document.body.dataset.entryPage = ''
    window.scrollTo(0, 0)
    // Again once the page underneath is hidden, so the page starts at its top.
    const frame = requestAnimationFrame(() => window.scrollTo(0, 0))
    if (ownHistory) history.pushState({ folioEntryPage: page }, '')
    // Going back to this page's own step means a page above it closed; anything else closes this one.
    const back = () => { if (history.state?.folioEntryPage !== page) closeRef.current() }
    if (ownHistory) window.addEventListener('popstate', back)
    return () => {
      window.removeEventListener('popstate', back)
      cancelAnimationFrame(frame)
      if (!--openPages) delete document.body.dataset.entryPage
      // Back on the page underneath, where the reader left it: after the history step, which may restore scroll itself.
      const restore = () => requestAnimationFrame(() => window.scrollTo(0, scrolled))
      if (ownHistory && history.state?.folioEntryPage === page) {
        window.addEventListener('popstate', restore, { once: true })
        history.back()
      } else restore()
    }
  }, [root, ownHistory])
  return { root, visible }
}

// The height of an element as it changes, such as a bar floating over a phone page.
export function useHeight(fallback: number) {
  const ref = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState(fallback)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const observer = new ResizeObserver(() => setHeight(element.offsetHeight))
    observer.observe(element)
    return () => observer.disconnect()
  })
  return [ref, height] as const
}

// With `footer`, the header and footer stay fixed and only the content between them scrolls. Pass `footer={null}`
// for a step without buttons that should keep the same layout, so switching steps doesn't shift the content.
export function Modal({ title, description, children, close, wide = false, compact = false, open = true, className, footer, showCloseButton, drawer }: {
  title: string; description?: string; children: ReactNode; close: () => void; wide?: boolean; open?: boolean; className?: string; footer?: ReactNode; showCloseButton?: boolean
  // A small body-text title and a narrow dialog, for a single quick field.
  compact?: boolean
  // A drawer instead of a centred dialog: 'mobile' slides up from the bottom on phone-sized screens; 'always' also
  // slides in from the right on larger screens.
  drawer?: 'mobile' | 'always'
}) {
  const phone = usePhone()
  const asDrawer = drawer === 'always' || (drawer === 'mobile' && phone)
  const visible = useVisibleArea(asDrawer && phone && open)
  // Drawers close with the ×, Cancel, Esc or a tap outside, not by dragging: `handleOnly` with no handle turns dragging off.
  // Vaul's own keyboard handling is off too; on phones the drawer is kept within the area above the keyboard instead.
  if (asDrawer) return <Drawer open={open} direction={phone ? 'bottom' : 'right'} handleOnly repositionInputs={false}
    onOpenChange={next => { if (!next) close() }}>
    <DrawerContent {...(!description && { 'aria-describedby': undefined })}
      style={phone && visible ? { bottom: visible.below, maxHeight: Math.min(visible.height - 12, visible.height * 0.92) } : undefined}
      className={cn('[&>div:first-child]:hidden', phone ? 'max-h-[92dvh] pt-2' : 'w-full data-[vaul-drawer-direction=right]:sm:max-w-lg')}>
      {/* The same close button as the dialog's. */}
      {showCloseButton !== false && <DrawerClose asChild>
        <Button variant="ghost" size="icon-sm" className={cn('absolute right-2 z-10', phone ? 'top-3' : 'top-2')}>
          <XIcon /><span className="sr-only">Close</span>
        </Button>
      </DrawerClose>}
      <DrawerHeader className={cn('shrink-0 px-6 text-left', !phone && 'pt-6', showCloseButton !== false && 'pr-12')}>
        <DrawerTitle className={compact ? 'text-base font-medium' : headingTitle}>{title}</DrawerTitle>
        {description && <DrawerDescription>{description}</DrawerDescription>}
      </DrawerHeader>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-6 pt-2 pb-6">{children}</div>
      {footer && <DrawerFooter className={cn('shrink-0 border-t px-6', !visible?.below && 'pb-[max(1rem,env(safe-area-inset-bottom))]')}>{footer}</DrawerFooter>}
    </DrawerContent>
  </Drawer>
  const pinned = footer !== undefined
  const header = <DialogHeader className={pinned ? 'shrink-0 px-6 pt-6 pr-14' : 'pr-8'}>
    <DialogTitle className={compact ? 'text-base font-medium' : headingTitle}>{title}</DialogTitle>
    {description && <DialogDescription>{description}</DialogDescription>}
  </DialogHeader>
  return <Dialog open={open} onOpenChange={next => { if (!next) close() }}>
    <DialogContent {...(!description && { 'aria-describedby': undefined })} showCloseButton={showCloseButton} className={cn('flex max-h-[90dvh] flex-col sm:max-w-[540px]', pinned ? 'gap-0 overflow-hidden p-0' : 'overflow-y-auto p-6',
      wide && 'sm:max-w-[910px]', compact && 'sm:max-w-xs', className)}>
      {header}
      {pinned ? <>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-6 pt-4 pb-6">{children}</div>
        {footer && <DialogFooter className="mx-0 mb-0 shrink-0 bg-transparent px-6 py-4">{footer}</DialogFooter>}
      </> : children}
    </DialogContent>
  </Dialog>
}

export function BlankState({ title, description, icon, children, className, role }: {
  title: string; description?: string; icon?: ReactNode; children?: ReactNode
  className?: string; role?: 'alert' | 'status'
}) {
  return <Empty role={role} className={cn('min-h-32', className)}>
    <EmptyHeader>
      {icon && <EmptyMedia variant="icon">{icon}</EmptyMedia>}
      <EmptyTitle>{title}</EmptyTitle>
      {description && <EmptyDescription>{description}</EmptyDescription>}
    </EmptyHeader>
    {children && <EmptyContent className="flex-row flex-wrap justify-center">{children}</EmptyContent>}
  </Empty>
}

export function ConfirmDelete({ title, description, action, busy, error, close, confirm, busyLabel = 'Deleting…' }: {
  title: string; description: string; action: string; busy: boolean; error: string; close: () => void; confirm: () => void; busyLabel?: string
}) {
  return <AlertDialog open onOpenChange={next => { if (!next && !busy) close() }}>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle className={headingTitle}>{title}</AlertDialogTitle>
        <AlertDialogDescription>{description}</AlertDialogDescription>
      </AlertDialogHeader>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <AlertDialogFooter className="bg-transparent">
        <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
        {/* A plain Button, not AlertDialogAction, so the dialog stays open while deleting. */}
        <Button variant="destructive" disabled={busy} onClick={confirm}>{busy ? busyLabel : action}</Button>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
}

// A shadcn Field with a label wired to its control: <FormField label="Title">{id => <Input id={id} />}</FormField>
export function FormField({ label, className, children }: { label: ReactNode; className?: string; children: (id: string) => ReactNode }) {
  const id = useId()
  return <Field className={className}><FieldLabel htmlFor={id}>{label}</FieldLabel>{children(id)}</Field>
}

// Wraps a trigger in a shadcn Tooltip when `text` is given; icon-only buttons use it to name themselves on hover.
export function WithTooltip({ text, children }: { text?: string; children: ReactNode }) {
  if (!text) return children
  return <Tooltip><TooltipTrigger asChild>{children}</TooltipTrigger><TooltipContent>{text}</TooltipContent></Tooltip>
}

// A Popover whose trigger is a Button, for small forms anchored to a control.
export function Popover({ label, trigger, children, align = 'end', textTrigger = false, pressed, open, onOpenChange, tooltip, triggerClassName, triggerVariant }: {
  label: string; trigger: ReactNode; children: ReactNode; align?: 'start' | 'center' | 'end'
  textTrigger?: boolean; pressed?: boolean; open?: boolean; onOpenChange?: (open: boolean) => void; tooltip?: string
  // For a trigger styled by the caller, such as the book page's action tiles.
  triggerClassName?: string; triggerVariant?: ComponentProps<typeof Button>['variant']
}) {
  return <PopoverRoot open={open} onOpenChange={onOpenChange}>
    <WithTooltip text={tooltip}><PopoverTrigger asChild>
      <Button className={triggerClassName} size={textTrigger ? 'default' : 'icon'} variant={triggerVariant ?? (pressed ? 'default' : textTrigger ? 'outline' : 'ghost')}
        aria-label={label} aria-pressed={pressed}>{trigger}</Button>
    </PopoverTrigger></WithTooltip>
    <PopoverContent align={align} collisionPadding={8} aria-label={label} className="w-[min(16rem,calc(100vw-1rem))]">{children}</PopoverContent>
  </PopoverRoot>
}

// A DropdownMenu whose trigger is a Button.
export function Menu({ trigger, label, children, disabled, textTrigger = false, primary = false, align = 'end', triggerClassName, triggerVariant, contentClassName, tooltip, onFocus }: {
  trigger: ReactNode; label: string; children: ReactNode; disabled?: boolean; textTrigger?: boolean
  // A filled primary trigger, for a menu that is the main action on a page. Implies a text trigger.
  primary?: boolean
  // For a text trigger in another style, such as a ghost button in a toolbar of icon buttons.
  triggerVariant?: ComponentProps<typeof Button>['variant']
  align?: 'start' | 'center' | 'end'; triggerClassName?: string; contentClassName?: string; tooltip?: string; onFocus?: FocusEventHandler<HTMLDivElement>
}) {
  return <DropdownMenu>
    <WithTooltip text={tooltip}><DropdownMenuTrigger asChild disabled={disabled}>
      <Button className={triggerClassName} size={textTrigger || primary ? 'default' : 'icon'} variant={triggerVariant ?? (primary ? 'default' : textTrigger ? 'outline' : 'ghost')} aria-label={label}>{trigger}</Button>
    </DropdownMenuTrigger></WithTooltip>
    {/* Nova sizes menus to the trigger; Folio opens most menus from icon buttons, so size to the content instead. */}
    <DropdownMenuContent align={align} collisionPadding={8} onFocus={onFocus} className={cn('w-auto min-w-44', contentClassName)}>{children}</DropdownMenuContent>
  </DropdownMenu>
}

export function MenuSub({ label, icon, children, disabled, onFocus }: {
  label: string; icon?: ReactNode; children: ReactNode; disabled?: boolean; onFocus?: FocusEventHandler<HTMLDivElement>
}) {
  return <DropdownMenuSub>
    <DropdownMenuSubTrigger disabled={disabled} className="gap-1.5">{icon}<span className="mr-4">{label}</span></DropdownMenuSubTrigger>
    {/* Portaled so a submenu is never clipped by its scrolling, animating parent menu. */}
    <DropdownMenuPortal><DropdownMenuSubContent onFocus={onFocus} collisionPadding={8}
      className="min-w-44 max-h-(--radix-dropdown-menu-content-available-height) max-w-[min(18rem,calc(100vw-1rem))] overflow-y-auto [&_[data-slot$=item]]:wrap-anywhere">
      {children}
    </DropdownMenuSubContent></DropdownMenuPortal>
  </DropdownMenuSub>
}

// A DropdownMenuCheckboxItem that shows a leading Checkbox instead of a trailing tick.
// The Checkbox is visual only; the menu item carries the checked state for assistive tech.
export function MenuCheckboxItem({ checked, children, className, ...props }: ComponentProps<typeof DropdownMenuCheckboxItem>) {
  return <DropdownMenuCheckboxItem checked={checked} className={cn('gap-2 pr-2 [&>[data-slot=dropdown-menu-checkbox-item-indicator]]:hidden', className)} {...props}>
    <Checkbox checked={checked === true} tabIndex={-1} aria-hidden="true" className="pointer-events-none border-muted-foreground" />
    {children}
  </DropdownMenuCheckboxItem>
}

// A Checkbox that selects a group of ids. Shift-click extends the selection.
export function SelectionCheckbox<Id extends string | number>({ label, ids, selected, disabled, toggle, className }: {
  label: string; ids: Id[]; selected: Set<Id>; disabled?: boolean; toggle: (ids: Id[], extend: boolean) => void; className?: string
}) {
  const count = ids.filter(id => selected.has(id)).length
  const checked = ids.length > 0 && count === ids.length ? true : count > 0 ? 'indeterminate' : false
  return <Checkbox aria-label={label} className={cn('selection-checkbox border-muted-foreground', className)} checked={checked} disabled={disabled || !ids.length}
    onClick={event => { event.preventDefault(); toggle(ids, event.shiftKey) }} />
}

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
