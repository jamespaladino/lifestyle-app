// Adapted from the shadcn/ui Progress component for Folio's theme tokens.
import { Progress as ProgressPrimitive } from 'radix-ui'

export type JobStatus = {
  label: string
  done: number
  total: number
  running: boolean
  message?: string
  currentTitle?: string
  paused?: boolean
  togglePause?: () => void
}

export function Progress({ value, max, label }: { value: number; max: number; label: string }) {
  const total = Math.max(1, max)
  const current = Math.min(total, Math.max(0, value))
  return <ProgressPrimitive.Root value={current} max={total} asChild>
    <span className="progress-track" aria-label={label}>
      <ProgressPrimitive.Indicator asChild>
        <span className="progress-indicator" style={{ transform: 'translateX(-' + (100 - current / total * 100) + '%)' }} />
      </ProgressPrimitive.Indicator>
    </span>
  </ProgressPrimitive.Root>
}
