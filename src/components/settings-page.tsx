// Settings on phones: a full-screen page, like Add to Notebook, listing the sections as rows in cards. Each row
// opens its section in place, with a back arrow to the list.
import { useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, X, type LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemSeparator, ItemTitle } from '@/components/ui/item'
import { cn } from '@/lib/utils'
import { usePhonePage } from './common'

export type SettingsSection = { id: string; label: string; icon: LucideIcon; value?: string; destructive?: boolean; content: ReactNode }

export function PhoneSettings({ name, email, avatar, account, groups, close }: {
  name: string; email?: string; avatar: ReactNode
  // The account's own settings, opened from the card with the name; absent in the demo, which has no account.
  account?: ReactNode
  // Each group is one card of rows.
  groups: SettingsSection[][]
  close: () => void
}) {
  // Settings has its own route, so Back leaves it through that rather than a history step of the page's own.
  const { root } = usePhonePage(close, { ownHistory: false })
  const [openId, setOpenId] = useState<string>()
  const open = openId === 'account' ? { label: 'Account', content: account } : groups.flat().find(section => section.id === openId)
  if (!root) return null

  return createPortal(<section className="flex min-h-[calc(100dvh-7rem)] flex-col gap-5" aria-labelledby="settings-title">
    {/* The same top bar as Add to Notebook: equal side columns keep the title centred. */}
    <div className="sticky top-0 z-10 -mx-4 -mt-[max(1.65rem,env(safe-area-inset-top))] grid grid-cols-[5rem_minmax(0,1fr)_5rem] items-center gap-2 border-b bg-background px-4 pt-[max(.5rem,env(safe-area-inset-top))] pb-2">
      {open
        ? <Button variant="ghost" size="icon" className="-ml-2" aria-label="Back to settings" onClick={() => setOpenId(undefined)}><ChevronLeft /></Button>
        : <Button variant="ghost" size="icon" className="-ml-2" aria-label="Close" onClick={close}><X /></Button>}
      <h1 id="settings-title" className="truncate text-center font-serif text-lg font-normal leading-tight">{open?.label ?? 'Settings'}</h1>
    </div>
    {open
      // The title names the section, so the section's own headings are kept for screen readers only.
      ? <Card className="px-4 py-2 [&_h2]:sr-only">{open.content}</Card>
      : <div className="grid gap-5">
        <Card className="overflow-hidden py-0">
          <Row onClick={account ? () => setOpenId('account') : undefined} media={avatar} title={name} description={email} className="py-3" />
        </Card>
        {groups.map((group, index) => <Card key={index} className="gap-0 overflow-hidden py-0">
          {group.map((section, row) => <div key={section.id}>
            {row > 0 && <ItemSeparator className="my-0 ml-12 w-auto" />}
            <Row onClick={() => setOpenId(section.id)} title={section.label} value={section.value} destructive={section.destructive}
              media={<ItemMedia variant="icon"><section.icon className="size-5" /></ItemMedia>} />
          </div>)}
        </Card>)}
      </div>}
  </section>, root)
}

// One row: an icon or avatar, a title, and an arrow when it opens something.
function Row({ media, title, description, value, destructive, onClick, className }: {
  media: ReactNode; title: string; description?: string; value?: string; destructive?: boolean; onClick?: () => void; className?: string
}) {
  const body = <>
    {media}
    <ItemContent className="min-w-0">
      <ItemTitle className="text-base font-normal">{title}</ItemTitle>
      {description && <ItemDescription className="truncate">{description}</ItemDescription>}
    </ItemContent>
    {onClick && <ItemActions className="text-muted-foreground">
      {value && <span className="text-sm">{value}</span>}
      <ChevronRight className="size-4" aria-hidden="true" />
    </ItemActions>}
  </>
  const classes = cn('min-h-14 rounded-none px-4', destructive && 'text-destructive', className)
  return onClick
    ? <Item asChild className={cn(classes, 'text-left hover:bg-muted')}><button type="button" onClick={onClick}>{body}</button></Item>
    : <Item className={classes}>{body}</Item>
}
