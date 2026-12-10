import { Bookmark, Check, Eye } from 'lucide-react'
import type { Status } from '@/library'

export const statusIcons = { want: Bookmark, reading: Eye, finished: Check } satisfies Record<Status, unknown>
