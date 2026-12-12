// Folio compositions built from the shadcn/ui components in ./ui.
import { Barcode, BookOpen, Calendar, ChevronDown, ChevronLeft, ChevronRight, FileText, Hash, Search, Star, Tag, XIcon, type LucideIcon } from 'lucide-react'
import { createPortal } from 'react-dom'
import { Children, Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type ComponentProps, type FocusEventHandler, type ReactNode } from 'react'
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
import { Spinner } from '@/components/ui/spinner'
import { Card } from '@/components/ui/card'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Item, ItemActions, ItemContent, ItemDescription, ItemSeparator, ItemTitle } from '@/components/ui/item'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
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
export function Modal({ title, description, children, close, wide = false, compact = false, open = true, className, footer, showCloseButton, drawer, hideHeader = false }: {
  title: string; description?: string; children: ReactNode; close: () => void; wide?: boolean; open?: boolean; className?: string; footer?: ReactNode; showCloseButton?: boolean
  // A small body-text title and a narrow dialog, for a single quick field.
  compact?: boolean
  // A drawer instead of a centred dialog: 'mobile' slides up from the bottom on phone-sized screens; 'always' also
  // slides in from the right on larger screens.
  drawer?: 'mobile' | 'always'
  // Keeps the title (and description) for screen readers only, when the content names itself, such as a chosen book.
  hideHeader?: boolean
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
      <DrawerHeader className={cn('shrink-0 px-6 text-left', !phone && 'pt-6', showCloseButton !== false && 'pr-12', hideHeader && 'sr-only')}>
        <DrawerTitle className={compact ? 'text-base font-medium' : headingTitle}>{title}</DrawerTitle>
        {description && <DrawerDescription>{description}</DrawerDescription>}
      </DrawerHeader>
      <div className={cn('flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-6 pt-2 pb-6', hideHeader && 'pt-6')}>{children}</div>
      {footer && <DrawerFooter className={cn('shrink-0 border-t px-6', !visible?.below && 'pb-[max(1rem,env(safe-area-inset-bottom))]')}>{footer}</DrawerFooter>}
    </DrawerContent>
  </Drawer>
  const pinned = footer !== undefined
  const header = <DialogHeader className={cn(pinned ? 'shrink-0 px-6 pt-6 pr-14' : 'pr-8', hideHeader && 'sr-only')}>
    <DialogTitle className={compact ? 'text-base font-medium' : headingTitle}>{title}</DialogTitle>
    {description && <DialogDescription>{description}</DialogDescription>}
  </DialogHeader>
  return <Dialog open={open} onOpenChange={next => { if (!next) close() }}>
    <DialogContent {...(!description && { 'aria-describedby': undefined })} showCloseButton={showCloseButton} className={cn('flex max-h-[90dvh] flex-col sm:max-w-[540px]', pinned ? 'gap-0 overflow-hidden p-0' : 'overflow-y-auto p-6',
      wide && 'sm:max-w-[910px]', compact && 'sm:max-w-xs', className)}>
      {header}
      {pinned ? <>
        <div className={cn('flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-6 pt-4 pb-6', hideHeader && 'pt-6')}>{children}</div>
        {footer && <DialogFooter className="mx-0 mb-0 shrink-0 bg-transparent px-6 py-4">{footer}</DialogFooter>}
      </> : children}
    </DialogContent>
  </Dialog>
}

// Every titled page: its header (an optional picture, the title, an optional description, and actions on the right),
// then its content. The .page rule in styles.css gives all of them one side inset, one gap under the header, and one
// of two widths: narrow for reading and forms, wide for grids and charts.
// `size="sm"` is for a heading that names someone beside a picture, such as Profile: the title at the section
// heading size, with the description close under it.
export function Page({ title, description, media, actions, width = 'wide', size = 'default', className, headerClassName, children, ...props }:
  Omit<ComponentProps<'div'>, 'title'> & {
    title: string; description?: ReactNode; media?: ReactNode; actions?: ReactNode
    width?: 'narrow' | 'wide'; size?: 'default' | 'sm'; headerClassName?: string
  }) {
  return <div data-width={width} className={cn('page', className)} {...props}>
    <header data-size={size} className={cn('page-heading', headerClassName)}>
      <div className="flex min-w-0 items-center gap-3">
        {media}
        <div className="min-w-0"><h1>{title}</h1>{description && <p>{description}</p>}</div>
      </div>
      {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
    </header>
    {children}
  </div>
}

// A form that takes over, such as Add note and Add book. On phones it's a full-screen page with a top bar: close (or
// back, for a later step), the title, and the main action. On larger screens it's a drawer from the right, with Cancel
// (or Back) and the main action in its footer. `page` is the caller's usePhonePage, which also gives it the visible area.
export function FormSheet({ page, title, description, hideTitle = false, search, close, back, busy = false, action, children }: {
  page: ReturnType<typeof usePhonePage>; title: string; description?: string
  // The content names itself, such as a chosen book, so the title is for screen readers only.
  hideTitle?: boolean
  // A search field for a step that starts by searching. On phones it takes the top bar in place of the title, with
  // Cancel on its right and no border below; in the drawer it heads the content.
  search?: ReactNode
  close: () => void; back?: () => void; busy?: boolean; action?: ReactNode; children: ReactNode
}) {
  const titleId = useId()
  const bar = 'sticky top-0 z-10 -mx-4 -mt-[max(1.65rem,env(safe-area-inset-top))] border-b bg-background px-4 pt-[max(.5rem,env(safe-area-inset-top))] pb-2'
  if (page.root) return createPortal(<section className="flex min-h-[calc(100dvh-7rem)] flex-col gap-4" aria-labelledby={titleId}>
    {/* The search field and a ghost Cancel button as they come, inside the page's edges, with no line below. */}
    {search ? <div className={cn(bar, 'flex items-center gap-2 border-b-0')}>
      <h1 id={titleId} className="sr-only">{title}</h1>
      <div className="min-w-0 flex-1">{search}</div>
      <Button variant="ghost" disabled={busy} onClick={close}>Cancel</Button>
    </div>
    // Equal side columns keep the title centred between the close and action buttons. They're at least 5rem and grow
    // together to fit a longer action, such as Add to library; the title takes what's left and truncates.
    : <div className={cn(bar, 'grid grid-cols-[minmax(5rem,1fr)_minmax(0,auto)_minmax(5rem,1fr)] items-center gap-2')}>
      {back
        ? <Button variant="ghost" size="icon" className="-ml-2" aria-label="Back" disabled={busy} onClick={back}><ChevronLeft /></Button>
        : <Button variant="ghost" size="icon" className="-ml-2" aria-label="Close" disabled={busy} onClick={close}><XIcon /></Button>}
      <h1 id={titleId} className={cn('truncate text-center font-serif text-lg font-normal leading-tight', hideTitle && 'sr-only')}>{title}</h1>
      <span className="col-start-3 justify-self-end">{action}</span>
    </div>}
    {description && <p className="-mt-2 text-center text-sm text-muted-foreground">{description}</p>}
    {children}
  </section>, page.root)
  return <Modal drawer="always" title={title} description={description} hideHeader={hideTitle} close={() => { if (!busy) close() }}
    footer={<div className="flex w-full items-center gap-2">
      <Button variant="outline" className="ml-auto" disabled={busy} onClick={back ?? close}>{back ? 'Back' : 'Cancel'}</Button>
      {action}
    </div>}>
    {search}
    {children}
  </Modal>
}

// A card of rows, like an iOS grouped list: phone Settings and Add book. Rows are separated by a line that starts
// where their text does (after the icon, when the rows have icons).
export function ListCard({ children, icons = false, className }: { children: ReactNode; icons?: boolean; className?: string }) {
  const rows = Children.toArray(children)
  return <Card className={cn('gap-0 overflow-hidden py-0', className)}>
    {rows.map((row, index) => <Fragment key={index}>
      {index > 0 && <ItemSeparator className={cn('my-0 w-auto', icons ? 'ml-12' : 'ml-4')} />}
      {row}
    </Fragment>)}
  </Card>
}

// One row in a ListCard: an icon or picture, the label, and on the right the current value in muted text, then
// `end` (a control, or an arrow). As a button it opens something, and shows a right arrow unless `end` says otherwise.
export function ListRow({ media, title, description, value, end, destructive, button = false, className, ...props }:
  Omit<ComponentProps<'button'>, 'title' | 'value'> & {
    media?: ReactNode; title: string; description?: string; value?: string; end?: ReactNode; destructive?: boolean
    button?: boolean
  }) {
  const body = <>
    {media}
    <ItemContent className="min-w-0">
      <ItemTitle className="text-base font-normal">{title}</ItemTitle>
      {description && <ItemDescription className="truncate">{description}</ItemDescription>}
    </ItemContent>
    {(value || end || button) && <ItemActions>
      {value && <span className="text-sm text-muted-foreground">{value}</span>}
      {end ?? (button && <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />)}
    </ItemActions>}
  </>
  // 44px rows, the iOS standard list height.
  const classes = cn('min-h-11 rounded-none px-4 py-0', destructive && 'text-destructive', className)
  return button
    ? <Item asChild className={cn(classes, 'text-left hover:bg-muted')}><button type="button" {...props}>{body}</button></Item>
    : <Item className={classes}>{body}</Item>
}

// Picks one of a few options: a full-width button showing the choice, with a chevron, that opens a popover of
// shadcn radio rows (the label on the left, the radio on the right). An option can carry more fields, shown under it
// while it's chosen, such as Read's completion dates. With `icons`, each option shows its icon before its name, in
// the button and in the rows.
// `trigger` replaces the full-width button, such as the book page's status tile; the popover then takes its own width.
export function ChoicePicker<T extends string>({ label, value, options, icons, change, details, trigger }: {
  label: string; value: T; options: Record<T, string>; icons?: Partial<Record<T, LucideIcon>>; change: (value: T) => void
  details?: Partial<Record<T, ReactNode>>; trigger?: ReactNode
}) {
  const id = useId()
  const Chosen: LucideIcon | undefined = icons?.[value]
  return <PopoverRoot modal>
    <PopoverTrigger asChild>
      {trigger ?? <Button variant="outline" size="lg" className="w-full justify-between" aria-label={label + ': ' + options[value]}>
        <span className="flex items-center gap-2">{Chosen && <Chosen aria-hidden="true" />}{options[value]}</span>
        <ChevronDown className="text-muted-foreground" aria-hidden="true" />
      </Button>}
    </PopoverTrigger>
    <PopoverContent align="start" className={cn('p-1', trigger ? 'w-[min(20rem,calc(100vw-2rem))]' : 'w-(--radix-popover-trigger-width)')}>
      <RadioGroup aria-label={label} value={value} onValueChange={next => change(next as T)} className="gap-0">
        {(Object.entries(options) as [T, string][]).map(([option, text]) => {
          const Icon: LucideIcon | undefined = icons?.[option]
          return <Fragment key={option}>
          <Field orientation="horizontal" className="rounded-md px-2 py-2 hover:bg-muted">
            <FieldLabel htmlFor={id + option} className="items-center font-normal">{Icon && <Icon className="size-4" aria-hidden="true" />}{text}</FieldLabel>
            <RadioGroupItem value={option} id={id + option} />
          </Field>
          {option === value && details?.[option] && <div className="px-2 pt-1 pb-2">{details[option]}</div>}
        </Fragment>
        })}
      </RadioGroup>
    </PopoverContent>
  </PopoverRoot>
}

// A search box outside a Command: shadcn's input group, styled exactly as shadcn's CommandInput (ui/command.tsx) so
// every search in Folio looks the same: a soft filled field, a faded search icon, and 14px text. Anything else, such as
// a clear button, goes after the input. The viewport's maximum-scale stops iOS zooming in on 14px text.
export function SearchField({ className, end, ...props }: ComponentProps<typeof InputGroupInput> & { end?: ReactNode }) {
  return <InputGroup className={cn('h-8 rounded-lg border-input/30 bg-input/30 shadow-none *:data-[slot=input-group-addon]:pl-2', className)}>
    <InputGroupAddon><Search aria-hidden="true" className="size-4 shrink-0 opacity-50" /></InputGroupAddon>
    <InputGroupInput role="searchbox" {...props} className="text-sm" />
    {end}
  </InputGroup>
}

// A page's loading state: a spinner centred in the space the page will fill, with what's loading beneath it.
export function PageLoader({ label, className }: { label: string; className?: string }) {
  return <Empty role="status" className={cn('min-h-32 gap-3', className)}>
    <Spinner role={undefined} aria-hidden="true" className="size-5 text-muted-foreground" />
    <p className="text-sm text-muted-foreground">{label}</p>
  </Empty>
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

export function MenuSub({ label, icon, value, children, disabled, onFocus, contentClassName }: {
  label: string; icon?: ReactNode; children: ReactNode; disabled?: boolean; onFocus?: FocusEventHandler<HTMLDivElement>
  // The submenu's current choice, in muted text on the right, beside the arrow.
  value?: string
  contentClassName?: string
}) {
  return <DropdownMenuSub>
    <DropdownMenuSubTrigger disabled={disabled} className="gap-1.5">
      {icon}<span className="mr-4 shrink-0">{label}</span>
      {value && <span className="min-w-0 flex-1 truncate text-right text-muted-foreground">{value}</span>}
    </DropdownMenuSubTrigger>
    {/* Portaled so a submenu is never clipped by its scrolling, animating parent menu. Long lists, such as
        Subject, scroll within 24rem rather than growing to the full height of the screen. */}
    <DropdownMenuPortal><DropdownMenuSubContent onFocus={onFocus} collisionPadding={8}
      className={cn('min-w-44 max-h-[min(var(--radix-dropdown-menu-content-available-height),24rem)] max-w-[min(18rem,calc(100vw-1rem))] overflow-y-auto [&_[data-slot$=item]]:wrap-anywhere', contentClassName)}>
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

// The Show more / Show less link under long text, such as a book's description or subjects.
export function ShowMore({ controls, expanded, toggle, more = 'Show more' }: { controls: string; expanded: boolean; toggle: () => void; more?: string }) {
  return <Button variant="link" className="h-auto self-start p-0 align-baseline text-[length:inherit]"
    aria-controls={controls} aria-expanded={expanded} onClick={toggle}>{expanded ? 'Show less' : more}</Button>
}

// A book's description, clamped to four lines with Show more when it runs longer. Used on the book page and when adding a book.
export function BookDescription({ text }: { text: string }) {
  const id = useId()
  const paragraph = useRef<HTMLParagraphElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [truncated, setTruncated] = useState(false)

  useLayoutEffect(() => {
    const node = paragraph.current
    if (!node || expanded) return
    const measure = () => setTruncated(node.scrollHeight > node.clientHeight + 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [text, expanded])

  return <div className="book-description">
    <p ref={paragraph} id={id} className={'preserve-lines' + (expanded ? '' : ' book-description-clamped')}>{text}</p>
    {(truncated || expanded) && <ShowMore controls={id} expanded={expanded} toggle={() => setExpanded(!expanded)} />}
  </div>
}

// The first few subjects, with the rest behind Show more; Open Library lists can run to dozens of catalog headings.
const subjectsShown = 6
function Subjects({ subjects }: { subjects: string[] }) {
  const id = useId()
  const [expanded, setExpanded] = useState(false)
  const hidden = subjects.length - subjectsShown
  return <>
    <span id={id}>{(expanded || hidden <= 0 ? subjects : subjects.slice(0, subjectsShown)).join(', ')}</span>
    {hidden > 0 && <>{expanded ? ' ' : '… '}<ShowMore controls={id} expanded={expanded} toggle={() => setExpanded(!expanded)} more={`Show ${hidden} more`} /></>}
  </>
}

// A book's details, as on its page: the description with Show more, then when it was published, its ISBN, pages,
// genres and subjects. Genres come from the same Open Library subjects, so only subjects that aren't a genre are listed.
export function BookInfo({ book, genres = book.genres, subjects = book.subjects }: { book: Metadata; genres?: string[]; subjects?: string[] }) {
  const genreKeys = new Set(genres.map(genre => genre.toLowerCase()))
  const topics = subjects.filter(subject => !genreKeys.has(subject.toLowerCase()))
  // Its own text size (14px, as in the book page's tab), so it reads the same wherever it's shown.
  return <div className="book-info text-sm">
    {book.description && <BookDescription text={book.description} />}
    {(Boolean(book.publication_year || book.isbn || book.page_count) || genres.length > 0 || topics.length > 0) && <dl>
      {book.publication_year ? <div><dt><Calendar aria-hidden="true" />Published</dt><dd>{book.publication_year < 0 ? Math.abs(book.publication_year) + ' BCE' : book.publication_year}</dd></div> : null}
      {book.isbn && <div><dt><Barcode aria-hidden="true" />ISBN</dt><dd>{book.isbn}</dd></div>}
      {book.page_count && <div><dt><FileText aria-hidden="true" />Pages</dt><dd>{book.page_count}</dd></div>}
      {genres.length > 0 && <div><dt><Tag aria-hidden="true" />Genres</dt><dd>{genres.join(', ')}</dd></div>}
      {topics.length > 0 && <div><dt><Hash aria-hidden="true" />Subjects</dt><dd><Subjects subjects={topics} /></dd></div>}
    </dl>}
  </div>
}
