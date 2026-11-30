import { useSyncExternalStore } from 'react'
import type { Conversation, Model, Preferences, Provider } from './types'

export const aiDefaults: Preferences = {
  provider: 'openai', models: {}, library: true, notes: false, external: 'ChatGPT', instructions: '',
}

type Snapshot = { conversations: Conversation[]; preferences: Preferences }
export interface ConversationStore {
  getSnapshot(): Snapshot
  subscribe(listener: () => void): () => void
  update(change: (current: Snapshot) => Snapshot): void
}

export function localConversations(account: string): ConversationStore {
  const key = 'folio-discover-v1:' + account
  const listeners = new Set<() => void>()
  function read(): Snapshot {
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? 'null')
      return { conversations: saved?.conversations ?? [], preferences: { ...aiDefaults, ...saved?.preferences } }
    } catch {
      return { conversations: [], preferences: aiDefaults }
    }
  }

  let snapshot = read()
  const notify = () => listeners.forEach(listener => listener())
  function sync(event: StorageEvent) {
    if (event.key === key || event.key === null) { snapshot = read(); notify() }
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      if (!listeners.size) window.addEventListener('storage', sync)
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        if (!listeners.size) window.removeEventListener('storage', sync)
      }
    },
    update(change) {
      const next = change(read())
      localStorage.setItem(key, JSON.stringify(next))
      snapshot = next
      notify()
    },
  }
}

export function useConversations(store: ConversationStore) {
  return useSyncExternalStore(store.subscribe, store.getSnapshot)
}

export type SessionProvider = { key?: string; models: Model[] }
export type AISession = Partial<Record<Provider, SessionProvider>>
