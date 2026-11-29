// Adapted from the shadcn/ui New York Button for Folio's visual tokens.
import type { ComponentProps } from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { clsx } from 'clsx'
import { Slot } from 'radix-ui'
import { twMerge } from 'tailwind-merge'

const buttonVariants = cva('button', {
  variants: {
    variant: {
      outline: '',
      primary: 'primary',
      ghost: 'ghost',
      destructive: 'destructive',
    },
    size: { default: '', icon: 'icon' },
  },
  defaultVariants: { variant: 'outline', size: 'default' },
})

export function Button({
  className, variant, size, type = 'button', asChild = false, ...props
}: ComponentProps<'button'> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Component = asChild ? Slot.Root : 'button'
  return <Component
    data-slot="button"
    type={asChild ? undefined : type}
    className={twMerge(clsx(buttonVariants({ variant, size }), className))}
    {...props}
  />
}
