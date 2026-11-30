import { useState } from 'react'
import { KeyRound } from 'lucide-react'
import { listModels } from '../ai/client'
import { externalApps, providers, type ExternalAI, type Preferences, type Provider } from '../ai/types'
import type { AISession, SessionProvider } from '../ai/storage'
import { Button, Select } from './ui'

export function AISettings({ preferences, session, update, saveSession }: {
  preferences: Preferences; session: AISession
  update: (patch: Partial<Preferences>) => void
  saveSession: (provider: Provider, value?: SessionProvider) => void
}) {
  const [provider, setProvider] = useState(preferences.provider)
  const [key, setKey] = useState('')
  const [pending, setPending] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const configured = session[provider]
  const model = preferences.models[provider] ?? ''

  async function connect() {
    const credential = key.trim() || configured?.key
    setPending(true)
    setStatus('')
    setError('')
    try {
      const { models, environment } = await listModels(provider, credential)
      saveSession(provider, { key: credential, models })
      if (!models.some(item => item.id === model) && models[0]) {
        update({ models: { ...preferences.models, [provider]: models[0].id } })
      }
      setKey('')
      setStatus(environment ? 'Connected using the local server key.' : 'Connected. Your key is available until this tab reloads.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Connection failed. Try again.')
    } finally {
      setPending(false)
    }
  }

  return <section className="ai-settings">
    <h2>AI</h2>
    <p className="muted">Your selected provider bills you directly for API usage. Consumer subscriptions such as ChatGPT Plus and Claude Pro generally exclude API credits. You are responsible for usage costs.</p>
    <form className="form-fields" onSubmit={event => { event.preventDefault(); void connect() }}>
      <div className="form-grid">
        <label>AI provider<Select value={provider} disabled={pending} onChange={event => {
          setProvider(event.target.value as Provider); setKey(''); setStatus(''); setError('')
        }}>{Object.entries(providers).map(([id, name]) => <option key={id} value={id}>{name}{session[id as Provider] ? ' · connected' : ''}</option>)}</Select></label>
        <label>API key<input type="password" value={key} autoComplete="off" disabled={pending}
          placeholder={configured?.key ? 'Session key configured' : 'Enter your API key'}
          onChange={event => setKey(event.target.value)} /></label>
      </div>
      <div className="discover-actions">
        <Button type="submit" disabled={pending}><KeyRound size={15} />{pending ? 'Connecting…' : 'Test connection'}</Button>
        {configured && <Button disabled={pending} onClick={() => {
          saveSession(provider); setKey(''); setError(''); setStatus('Session connection removed.')
        }}>Remove credentials</Button>}
        <Button disabled={preferences.provider === provider || pending} onClick={() => update({ provider })}>Use as default provider</Button>
      </div>
      {status && <p role="status" className="muted">{status}</p>}
      {error && <p role="alert" className="error">{error}</p>}
      <div className="form-grid">
        <label>Default model<Select value={model} disabled={!configured || pending} onChange={event => update({
          models: { ...preferences.models, [provider]: event.target.value },
        })}>
          {!configured || !configured.models.some(item => item.id === model) ? <option value={model}>{model || 'Test connection to load models'}</option> : null}
          {configured?.models.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </Select></label>
        <label>External AI<Select value={preferences.external} onChange={event => update({ external: event.target.value as ExternalAI })}>
          {Object.keys(externalApps).map(app => <option key={app}>{app}</option>)}
        </Select></label>
      </div>
      <div className="discover-actions">
        <label><input type="checkbox" checked={preferences.library} onChange={event => update({ library: event.target.checked })} /> Include library by default</label>
        <label><input type="checkbox" checked={preferences.notes} onChange={event => update({ notes: event.target.checked })} /> Include relevant personal notes by default</label>
      </div>
      <label>Custom companion instructions<textarea rows={3} maxLength={2000} value={preferences.instructions} onChange={event => update({ instructions: event.target.value })} /></label>
    </form>
  </section>
}
