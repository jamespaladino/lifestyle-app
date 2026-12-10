import { describe, expect, it } from 'vitest'
import { captureDefaults, readCapturePreferences } from '../src/capture/preferences'

describe('capture preferences', () => {
  it('keeps photos by default and fills in missing or unreadable values', () => {
    expect(captureDefaults).toEqual({ keepPhotos: true, readingDetails: false })
    expect(readCapturePreferences({ getItem: () => null })).toEqual(captureDefaults)
    expect(readCapturePreferences({ getItem: () => '{"readingDetails":true}' })).toEqual({ keepPhotos: true, readingDetails: true })
    expect(readCapturePreferences({ getItem: () => 'not json' })).toEqual(captureDefaults)
  })
})
