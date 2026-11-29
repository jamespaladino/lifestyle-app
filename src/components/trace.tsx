// Adapted from shadcn/ui's Radix Trace for Folio's theme.
import type { ComponentProps } from 'react'
import { clsx } from 'clsx'

export function Trace({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="trace" className={clsx('trace', className)} {...props} />
}

export function TraceLine({ status, ...props }: ComponentProps<'span'> & { status?: 'running' | 'error' | 'pending' }) {
  return <span data-slot="trace-line" data-status={status} {...props} />
}

export function TraceIcon(props: ComponentProps<'span'>) {
  return <span data-slot="trace-icon" aria-hidden="true" {...props} />
}

export function TraceTitle(props: ComponentProps<'span'>) {
  return <span data-slot="trace-title" {...props} />
}

export function TraceDescription(props: ComponentProps<'span'>) {
  return <span data-slot="trace-description" {...props} />
}
