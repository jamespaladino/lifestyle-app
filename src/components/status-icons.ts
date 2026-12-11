import { BookOpen, Bookmark, Check } from 'lucide-react'
import type { Status } from '@/library'

export const statusIcons = { want: Bookmark, reading: BookOpen, finished: Check } satisfies Record<Status, unknown>
