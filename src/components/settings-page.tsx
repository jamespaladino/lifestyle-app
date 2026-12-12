// Settings on phones: a full-screen page, like Add to Notebook, listing the sections as rows in cards. Each row
// opens its section in place, with a back arrow to the list.
import { useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, X, type LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { ItemMedia } from '@/components/ui/item'
import { ListCard, ListRow, usePhonePage } from './common'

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
        <ListCard>
          <ListRow button={Boolean(account)} onClick={account ? () => setOpenId('account') : undefined} media={avatar} title={name} description={email} className="py-2" />
        </ListCard>
        {groups.map((group, index) => <ListCard key={index} icons>
          {group.map(section => <ListRow key={section.id} button onClick={() => setOpenId(section.id)} title={section.label} value={section.value}
            destructive={section.destructive} media={<ItemMedia variant="icon"><section.icon className="size-5" /></ItemMedia>} />)}
        </ListCard>)}
      </div>}
  </section>, root)
}
