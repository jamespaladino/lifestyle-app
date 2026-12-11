import { Progress as ProgressBar } from '@/components/ui/progress'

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

// shadcn Progress for a count of finished items.
export function Progress({ value, max, label, id }: { value: number; max: number; label: string; id?: string }) {
  const total = Math.max(1, max)
  const current = Math.min(total, Math.max(0, value))
  return <ProgressBar id={id} aria-label={label} value={current / total * 100} getValueLabel={() => current + ' of ' + total} />
}
