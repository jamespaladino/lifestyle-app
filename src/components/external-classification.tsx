import { ChevronDown } from 'lucide-react'
import { useState } from 'react'
import type { Entry } from '../library'
import { classification, type Assessment, type ProfileData } from '../insights/classification'
import {
  classificationPrompt, defaultExternalPreferences, externalProviders, externalUrl, parseExternalClassification,
  prefilledUrl, type ExternalPreferences, type ExternalProvider,
} from '../insights/external-classification'
import { Button, Collapsible, CollapsibleContent, CollapsibleTrigger, Select } from './ui'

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

  return <section>
    <div className="settings-data-row settings-standalone-row">
      <div><h2>Default AI provider</h2><p>Used by default for book classification.</p></div>
      <Select aria-label="Preferred provider" value={preferences.provider} onChange={event => {
        if (persist({ ...preferences, provider: event.target.value as ExternalProvider })) {
          setCustomUrl(preferences.customUrl ?? '')
        }
      }}>
        {Object.entries(externalProviders).map(([id, item]) => <option key={id} value={id}>{item.label}</option>)}
      </Select>
    </div>
    {preferences.provider === 'other' && <label className="settings-data-row settings-standalone-row">
      <span>Custom provider URL</span>
      <input type="url" className="settings-provider-url" value={customUrl} placeholder="https://example.com/chat"
        onChange={event => { setCustomUrl(event.target.value); setError('') }} onBlur={saveCustomUrl}
        onKeyDown={event => {
          if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() }
        }} />
    </label>}
    {error && <p role="alert" className="error">{error}</p>}
  </section>
}

export type ExternalDraft = ReturnType<typeof parseExternalClassification> & { provider: NonNullable<Assessment['provider']> }

export function AskExternalAI({ entry, profile, onPreview }: {
  entry: Entry; profile: ProfileData; onPreview: (draft: ExternalDraft) => void
}) {
  const [launchStatus, setLaunchStatus] = useState('')
  const [raw, setRaw] = useState('')
  const [error, setError] = useState('')
  const [preferences, setPreferences] = useState(profile.external ?? defaultExternalPreferences)
  const prompt = classificationPrompt(entry, classification(entry, profile))
  const label = externalProviders[preferences.provider].label
  const url = externalUrl(preferences)

  function launch(web = false) {
    if (!url) return
    const prefilled = web ? null : prefilledUrl(preferences.provider, prompt)
    const clipboard = navigator.clipboard?.writeText(prompt)
    window.open(prefilled ?? url, '_blank', 'noopener,noreferrer')
    const fallback = prefilled
      ? 'Review and send the draft in Claude Desktop, or use the web option below.'
      : 'Copy the prompt from the field below and paste it into your AI app.'
    const copied = prefilled ? 'Prompt copied and prefilled in Claude Desktop. Review it before sending.'
      : 'Prompt copied. Paste it into your AI app and send it.'
    if (clipboard) void clipboard.then(() => setLaunchStatus(copied), () => setLaunchStatus(fallback))
    else setLaunchStatus(fallback)
  }

  return <div className="form-fields">
        <Collapsible className="external-prompt">
          <CollapsibleTrigger asChild>
            <Button variant="ghost" className="external-prompt-trigger">Classification prompt <ChevronDown size={15} aria-hidden="true" /></Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="external-prompt-content">
            <textarea aria-label="Classification prompt" readOnly value={prompt} rows={7} onFocus={event => event.target.select()} />
          </CollapsibleContent>
        </Collapsible>
        <fieldset><legend>Provider</legend><div className="external-provider-options">
          {Object.entries(externalProviders).map(([id, item]) => <label key={id}>
            <input type="radio" name="classification-provider" checked={preferences.provider === id} onChange={() => {
              setPreferences({ ...preferences, provider: id as ExternalProvider })
              setLaunchStatus(''); setError('')
            }} />{item.label}
          </label>)}
        </div></fieldset>
        {preferences.provider === 'other' && <label>Custom provider URL<input inputMode="url" value={preferences.customUrl ?? ''}
          placeholder="https://example.com/chat" onChange={event => {
            setPreferences({ ...preferences, customUrl: event.target.value })
          }} /></label>}
        {launchStatus && <p role="status" className="muted">{launchStatus}</p>}
        <div className="actions external-ai-actions">
          <Button disabled={!url} onClick={() => launch()}>Copy &amp; open {label}</Button>
          {preferences.provider === 'claude' && <Button variant="ghost" onClick={() => launch(true)}>Copy &amp; open Claude on the web</Button>}
        </div>
        <label>AI response JSON<textarea aria-label="AI response JSON" rows={5} value={raw} placeholder='{"artist":20,"warrior":45,"philosopher":35,"rationale":"…"}'
          onChange={event => { setRaw(event.target.value); setError('') }} /></label>
        <div><Button disabled={!raw.trim() || !url} onClick={() => {
          setError('')
          try {
            const parsed = parseExternalClassification(raw)
            onPreview({ ...parsed, provider: {
              id: preferences.provider,
              ...(preferences.provider === 'other' && url ? { url } : {}),
            } })
          } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not read the response.') }
        }}>Preview response</Button></div>
        {error && <p role="alert" className="error">{error}</p>}
  </div>
}
