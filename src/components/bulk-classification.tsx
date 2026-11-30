// Classify many books with an external AI, one batch per prompt.
// Reusable wherever a set of books needs classifying: Settings now, onboarding and adding books later.
import { ChevronDown, CircleCheck, ExternalLink } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { Entry } from '@/library'
import { classification, isProcessed, type ProfileData, type Weights } from '@/insights/classification'
import {
  bulkClassificationBatchSize, bulkClassificationPrompt, defaultExternalPreferences, externalProviders, externalUrl,
  parseBulkClassification, prefilledUrl, type BulkClassificationResult, type ExternalPreferences, type ExternalProvider,
} from '@/insights/external-classification'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Progress } from '@/components/ui/progress'
import { Textarea } from '@/components/ui/textarea'
import { FormField } from './common'

export type BulkClassificationScope = 'unreviewed' | 'unclassified'
export type AppliedClassification = { entry: Entry; weights: Weights; rationale: string; provider: { id: ExternalProvider; url?: string } }

const scopeLabels: Record<BulkClassificationScope, string> = {
  unreviewed: 'Books not yet classified',
  unclassified: 'Books with no archetype weights',
}

// Only books nobody has classified yet: processed books (manual, AI, or marked unclassified) are never re-sent.
// To redo a single book, use Ask AI from its detail page.
function inScope(current: ReturnType<typeof classification>, scope: BulkClassificationScope) {
  if (isProcessed(current)) return false
  return scope === 'unclassified' ? !current.classified : true
}

export function BulkClassify({ entries, profile, apply, initialScope = 'unreviewed' }: {
  entries: Entry[]; profile: ProfileData; apply: (results: AppliedClassification[]) => number | void; initialScope?: BulkClassificationScope
}) {
  const [scope, setScope] = useState(initialScope)
  const [preferences, setPreferences] = useState<ExternalPreferences>(profile.external ?? defaultExternalPreferences)
  // Books saved this session, kept in the progress count after they leave the "not yet classified" scope.
  const [handled, setHandled] = useState(() => new Set<string>())
  const [raw, setRaw] = useState('')
  // Problems from the last saved reply; those books stay in the queue.
  const [problems, setProblems] = useState<string[]>([])
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [saved, setSaved] = useState(0)

  const items = useMemo(() => entries.map(entry => ({ entry, current: classification(entry, profile) })), [entries, profile])
  const counts = useMemo(() => Object.fromEntries((Object.keys(scopeLabels) as BulkClassificationScope[])
    .map(key => [key, items.filter(item => inScope(item.current, key)).length])) as Record<BulkClassificationScope, number>, [items])
  // Saved books leave the scope once classified; keep them counted so progress stays stable.
  const scoped = items.filter(item => inScope(item.current, scope) || handled.has(item.entry.id))
  const pending = scoped.filter(item => !handled.has(item.entry.id))
  const batch = pending.slice(0, bulkClassificationBatchSize)
  const prompt = useMemo(() => batch.length ? bulkClassificationPrompt(batch) : '', [batch.map(item => item.entry.id).join()])
  const url = externalUrl(preferences)
  const label = externalProviders[preferences.provider].label

  function reset() { setRaw(''); setProblems([]); setError(''); setStatus('') }

  function launch() {
    if (!url) return
    const prefilled = prefilledUrl(preferences.provider, prompt)
    const clipboard = navigator.clipboard?.writeText(prompt)
    window.open(prefilled ?? url, '_blank', 'noopener,noreferrer')
    const copied = prefilled ? 'Prompt copied and prefilled in Claude Desktop. Review it before sending.'
      : 'Prompt copied. Paste it into ' + label + ', send it, then paste the reply below.'
    const fallback = 'Copy the prompt below and paste it into ' + label + '.'
    if (clipboard) void clipboard.then(() => setStatus(copied), () => setStatus(fallback))
    else setStatus(fallback)
  }

  // Save every valid answer straight away. Books the reply missed or got wrong stay queued for the next prompt.
  function saveAndContinue() {
    setError(''); setProblems([])
    let reply: BulkClassificationResult
    try { reply = parseBulkClassification(raw, batch) }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not read the response.'); return }
    // A book classified elsewhere since this prompt was made (detail page, another tab) is not overwritten.
    const done = new Set(items.filter(item => isProcessed(item.current)).map(item => item.entry.id))
    const results = reply.results.filter(result => !done.has(result.entry.id))
    const issues = [...reply.errors, ...reply.results.filter(result => done.has(result.entry.id))
      .map(result => result.entry.book.title + ': already classified, so it was left unchanged.')]
    if (results.length) {
      const provider = { id: preferences.provider, ...(preferences.provider === 'other' && url ? { url } : {}) }
      const count = apply(results.map(result => ({ ...result, provider })))
      setSaved(total => total + (typeof count === 'number' ? count : results.length))
      setHandled(current => new Set([...current, ...results.map(result => result.entry.id)]))
      setRaw(''); setStatus('')
    }
    setProblems(issues)
  }

  if (!items.length) return <Empty><EmptyHeader><EmptyTitle>No books yet</EmptyTitle>
    <EmptyDescription>Add or import books, then classify them here.</EmptyDescription></EmptyHeader></Empty>

  return <div className="grid gap-4">
    <div className="grid gap-4 sm:grid-cols-2">
      <FormField label="Books to classify">{id => <NativeSelect id={id} className="w-full" value={scope} onChange={event => {
        setScope(event.target.value as BulkClassificationScope); setHandled(new Set()); reset()
      }}>
        {(Object.keys(scopeLabels) as BulkClassificationScope[]).map(key =>
          <NativeSelectOption key={key} value={key}>{scopeLabels[key]} ({counts[key]})</NativeSelectOption>)}
      </NativeSelect>}</FormField>
      <FormField label="AI provider">{id => <NativeSelect id={id} className="w-full" value={preferences.provider}
        onChange={event => { setPreferences({ ...preferences, provider: event.target.value as ExternalProvider }); setStatus('') }}>
        {Object.entries(externalProviders).map(([key, item]) => <NativeSelectOption key={key} value={key}>{item.label}</NativeSelectOption>)}
      </NativeSelect>}</FormField>
    </div>
    {preferences.provider === 'other' && !url && <Alert><AlertDescription>
      Set the custom provider URL under AI → Default provider in Settings first.</AlertDescription></Alert>}

    <div className="grid gap-1.5">
      <div className="bulk-progress flex items-center justify-between text-sm">
        <span>{scoped.length - pending.length} of {scoped.length} books handled{saved ? ' · ' + saved + ' saved' : ''}</span>
        {pending.length > 0 && <span className="text-muted-foreground">{pending.length} left · up to {bulkClassificationBatchSize} per prompt</span>}
      </div>
      <Progress aria-label="Classification progress" value={scoped.length ? (scoped.length - pending.length) / scoped.length * 100 : 100} />
    </div>

    {!pending.length ? <Empty className="border border-dashed">
      <EmptyHeader><EmptyMedia variant="icon"><CircleCheck /></EmptyMedia>
        <EmptyTitle>{saved ? 'Classification complete' : 'Nothing to classify'}</EmptyTitle>
        <EmptyDescription>{saved ? saved + (saved === 1 ? ' book was' : ' books were') + ' classified. You can review any book from its detail page.'
          : 'Every book in this selection already has a classification. To redo one, use Ask AI on its detail page.'}</EmptyDescription>
      </EmptyHeader>
    </Empty> : <>
      <div className="grid gap-2">
        <p className="text-sm font-medium">1. Send this batch of {batch.length} {batch.length === 1 ? 'book' : 'books'} to {label}</p>
        <div className="flex flex-wrap gap-2">
          <Button disabled={!url} onClick={launch}><ExternalLink /> Copy prompt &amp; open {label}</Button>
          {preferences.provider === 'claude' && <Button variant="outline" disabled={!url} onClick={() => {
            void navigator.clipboard?.writeText(prompt); window.open(url ?? '', '_blank', 'noopener,noreferrer')
            setStatus('Prompt copied. Paste it into Claude on the web, send it, then paste the reply below.')
          }}>Use Claude on the web</Button>}
        </div>
        {status && <p role="status" className="text-sm text-muted-foreground">{status}</p>}
        <Collapsible>
          <CollapsibleTrigger asChild><Button variant="ghost" size="sm" className="group w-fit px-0 text-muted-foreground">
            Show prompt <ChevronDown className="transition-transform group-data-[state=open]:rotate-180" /></Button></CollapsibleTrigger>
          <CollapsibleContent><Textarea aria-label="Batch classification prompt" readOnly rows={8} className="max-h-56 font-mono text-xs" value={prompt} onFocus={event => event.target.select()} /></CollapsibleContent>
        </Collapsible>
      </div>

      <div className="grid gap-2">
        <FormField label="2. Paste the AI response">{id => <Textarea id={id} rows={6} className="max-h-56" value={raw}
          placeholder='[{"id":"…","artist":20,"warrior":45,"philosopher":35,"rationale":"…"}]'
          onChange={event => { setRaw(event.target.value); setError('') }} />}</FormField>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button disabled={!raw.trim()} onClick={saveAndContinue}>Save &amp; continue</Button>
        </div>
      </div>

      {problems.length > 0 && <Alert variant="destructive"><AlertDescription>
        <p>{problems.length} {problems.length === 1 ? 'book was' : 'books were'} not saved from that reply and {problems.length === 1 ? 'is' : 'are'} still in the queue:</p>
        <ul className="mt-1 list-disc pl-5">{problems.map(message => <li key={message}>{message}</li>)}</ul>
      </AlertDescription></Alert>}
    </>}
  </div>
}
