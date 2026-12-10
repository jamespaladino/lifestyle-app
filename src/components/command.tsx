import type { ComponentProps } from 'react'
import { CommandDialog, CommandGroup, CommandItem, CommandList } from '@/components/ui/command'
import { cn } from '@/lib/utils'

export function CommandPalette(props: ComponentProps<typeof CommandDialog>) {
  return <CommandDialog {...props} className={cn('top-[min(25dvh,10rem)] sm:max-w-xl', props.className)} />
}

export function CommandResults({ className, ...props }: ComponentProps<typeof CommandList>) {
  return <CommandList {...props} className={cn(
    'max-h-[min(24rem,60dvh,calc(75dvh-4rem))] px-1 pt-2 pb-1',
    className,
  )} />
}

export function CommandSection(props: ComponentProps<typeof CommandGroup>) {
  return <CommandGroup {...props} className={cn('p-0 [&+&]:mt-2', props.className)} />
}

export function CommandRow({ variant = 'default', className, ...props }: ComponentProps<typeof CommandItem> & {
  variant?: 'default' | 'destructive'
}) {
  return <CommandItem {...props} className={cn(
    'rounded-lg data-selected:bg-accent data-selected:text-accent-foreground data-selected:*:[svg]:text-accent-foreground',
    variant === 'destructive' && 'text-destructive data-selected:bg-destructive/10 dark:data-selected:bg-destructive/20 data-selected:text-destructive *:[svg]:text-destructive data-selected:*:[svg]:text-destructive',
    className,
  )} />
}
