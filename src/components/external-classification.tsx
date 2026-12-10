import { useState } from 'react'
import {
  defaultExternalPreferences, externalProviders, externalUrl, type ExternalPreferences, type ExternalProvider,
} from '../insights/external-classification'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'

export function ExternalClassificationSettings({ preferences = defaultExternalPreferences, save }: {
  preferences?: ExternalPreferences; save: (preferences: ExternalPreferences) => void
}) {
  const [customUrl, setCustomUrl] = useState(preferences.customUrl ?? '')
  const [error, setError] = useState('')

  function persist(next: ExternalPreferences) {
    setError('')
    try { save(next); return true }
    catch { setError('Could not save your preference in this browser.'); return false }
  }

  function saveCustomUrl() {
    const candidate = customUrl.trim()
    const normalized = candidate ? externalUrl({ provider: 'other', customUrl: candidate }) : undefined
    if (normalized === null) {
      setError('Enter a valid HTTP or HTTPS URL without a username or password.')
      return
    }
    if (normalized === preferences.customUrl || persist({ ...preferences, customUrl: normalized })) {
      setCustomUrl(normalized ?? '')
    }
  }

  // Rendered as rows inside Settings' AI classification section.
  return <>
    <div className="settings-data-row">
      <div><h3>Default provider</h3><p>Used by default for book classification.</p></div>
      <NativeSelect aria-label="Preferred provider" value={preferences.provider} onChange={event => {
        if (persist({ ...preferences, provider: event.target.value as ExternalProvider })) {
          setCustomUrl(preferences.customUrl ?? '')
        }
      }}>
        {Object.entries(externalProviders).map(([id, item]) => <NativeSelectOption key={id} value={id}>{item.label}</NativeSelectOption>)}
      </NativeSelect>
    </div>
    {preferences.provider === 'other' && <Field orientation="horizontal" className="settings-data-row">
      <FieldLabel htmlFor="settings-provider-url">Custom provider URL</FieldLabel>
      <Input id="settings-provider-url" type="url" className="settings-provider-url" value={customUrl} placeholder="https://example.com/chat"
        onChange={event => { setCustomUrl(event.target.value); setError('') }} onBlur={saveCustomUrl}
        onKeyDown={event => {
          if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() }
        }} />
    </Field>}
    {error && <p role="alert" className="error">{error}</p>}
  </>
}
