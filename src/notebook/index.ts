import { supabase } from '../store'
import { createLocalNotebook } from './local'
import { createSupabaseNotebook } from './supabase'
import type { NotebookRepository } from './repository'

export type { NotebookRepository } from './repository'

// Signed in: synced through Supabase. Demo mode: this browser's IndexedDB.
export function createNotebook(userId?: string): NotebookRepository {
  return supabase && userId ? createSupabaseNotebook(supabase, userId) : createLocalNotebook(userId ?? 'demo')
}
