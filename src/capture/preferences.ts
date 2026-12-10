// Capture preferences for this device. Stored locally because they describe how this phone or
// computer is used, not the library itself.
import { useSyncExternalStore } from 'react'

export type CapturePreferences = { keepPhotos: boolean; readingDetails: boolean }
export const captureDefaults: CapturePreferences = { keepPhotos: true, readingDetails: false }
const key = 'folio-capture-preferences'
const listeners = new Set<() => void>()
let cached: CapturePreferences | undefined

export function readCapturePreferences(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): CapturePreferences {
  try { return { ...captureDefaults, ...JSON.parse(storage?.getItem(key) ?? '{}') } }
  catch { return captureDefaults }
}

export function setCapturePreferences(change: Partial<CapturePreferences>) {
  cached = { ...readCapturePreferences(), ...change }
  try { localStorage.setItem(key, JSON.stringify(cached)) } catch { /* private mode: keep for this session */ }
  listeners.forEach(listener => listener())
}

export function useCapturePreferences() {
  return useSyncExternalStore(listener => {
    const sync = (event: StorageEvent) => { if (event.key === key) { cached = undefined; listener() } }
    listeners.add(listener)
    window.addEventListener('storage', sync)
    return () => { listeners.delete(listener); window.removeEventListener('storage', sync) }
  }, () => cached ??= readCapturePreferences())
}
