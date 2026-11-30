import { ChevronDown } from 'lucide-react'
import { useState } from 'react'
import type { Entry } from '../library'
import { classification, type Assessment, type ProfileData } from '../insights/classification'
import {
  classificationPrompt, defaultExternalPreferences, externalProviders, externalUrl, parseExternalClassification,
  prefilledUrl, type ExternalPreferences, type ExternalProvider,
} from '../insights/external-classification'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Field, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Textarea } from '@/components/ui/textarea'
import { FormField } from './common'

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
            <Textarea aria-label="Classification prompt" readOnly value={prompt} rows={7} onFocus={event => event.target.select()} />
          </CollapsibleContent>
        </Collapsible>
        <FieldSet><FieldLegend variant="label">Provider</FieldLegend>
          <RadioGroup className="external-provider-options" value={preferences.provider} onValueChange={id => {
            setPreferences({ ...preferences, provider: id as ExternalProvider })
            setLaunchStatus(''); setError('')
          }}>
            {Object.entries(externalProviders).map(([id, item]) => <Field key={id} orientation="horizontal" className="w-fit">
              <RadioGroupItem value={id} id={'classification-provider-' + id} />
              <FieldLabel htmlFor={'classification-provider-' + id} className="font-normal">{item.label}</FieldLabel>
            </Field>)}
          </RadioGroup>
        </FieldSet>
        {preferences.provider === 'other' && <FormField label="Custom provider URL">{id => <Input id={id} inputMode="url" value={preferences.customUrl ?? ''}
          placeholder="https://example.com/chat" onChange={event => {
            setPreferences({ ...preferences, customUrl: event.target.value })
          }} />}</FormField>}
        {launchStatus && <p role="status" className="muted">{launchStatus}</p>}
        <div className="actions external-ai-actions">
          <Button variant="outline" disabled={!url} onClick={() => launch()}>Copy &amp; open {label}</Button>
          {preferences.provider === 'claude' && <Button variant="ghost" onClick={() => launch(true)}>Copy &amp; open Claude on the web</Button>}
        </div>
        <FormField label="AI response JSON">{id => <Textarea id={id} rows={5} value={raw} placeholder='{"artist":20,"warrior":45,"philosopher":35,"rationale":"…"}'
          onChange={event => { setRaw(event.target.value); setError('') }} />}</FormField>
        <div><Button variant="outline" disabled={!raw.trim() || !url} onClick={() => {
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
