// Radix-backed shadcn-style primitives with Folio's theme tokens.
import { AlertDialog, Dialog, DropdownMenu } from 'radix-ui'
import { BookOpen, ChevronDown, Star, X } from 'lucide-react'
import { useState, type ReactNode, type SelectHTMLAttributes } from 'react'
import type { Metadata } from '../library'

import { Button } from './button'

export { Button } from './button'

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

export function Menu({ trigger, label, children, disabled, textTrigger = false }: { trigger: ReactNode; label: string; children: ReactNode; disabled?: boolean; textTrigger?: boolean }) {
  return <DropdownMenu.Root>
    <DropdownMenu.Trigger asChild disabled={disabled}><Button size={textTrigger ? "default" : "icon"} variant={textTrigger ? "outline" : "ghost"} aria-label={label}>{trigger}</Button></DropdownMenu.Trigger>
    <DropdownMenu.Portal><DropdownMenu.Content align="end" sideOffset={5} className="menu">{children}</DropdownMenu.Content></DropdownMenu.Portal>
  </DropdownMenu.Root>
}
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
