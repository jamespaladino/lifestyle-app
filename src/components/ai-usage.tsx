// AI spending in Settings: what the companion server's ledger has recorded, and the monthly budget it enforces.
import { useEffect, useId, useState, type ReactNode } from 'react'
import { companionUsage, setMonthlyBudget } from '@/ai/client'
import type { UsageSummary } from '@/ai/types'
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '@/components/ui/input-group'
import { Field, FieldLabel } from '@/components/ui/field'
import { Progress } from '@/components/ui/progress'

const featureLabels: Record<string, string> = { conversation: 'Conversations', 'image-reading': 'Photo reading' }

// Requests cost fractions of a cent, so small amounts keep four decimal places.
export function money(value: number) {
  if (value > 0 && value < 0.01) return '$' + value.toFixed(4)
  return '$' + value.toFixed(2)
}

export function AiSpendingSettings() {
  const [usage, setUsage] = useState<UsageSummary>()
  const [error, setError] = useState('')
  useEffect(() => {
    companionUsage().then(setUsage, cause => setError(cause instanceof Error ? cause.message : 'Could not load AI spending.'))
  }, [])

  return <section>
    <h2>AI spending</h2>
    <p className="text-sm text-muted-foreground">Folio's estimates from Anthropic's published prices, not your invoice. Set a spend limit in the Anthropic Console as well.</p>
    {error ? <p role="alert" className="text-sm text-muted-foreground">{error}</p>
      : !usage ? <p role="status" className="text-sm text-muted-foreground">Loading…</p>
      : <div className="settings-data-rows">
        <dl>
          <div className="settings-data-row">
            <dt className="text-sm font-medium">This month</dt>
            <dd className="text-right text-sm text-muted-foreground">{money(usage.monthUsd)} of {money(usage.limitUsd)}</dd>
            <Progress className="col-span-full" value={usage.limitUsd ? Math.min(100, usage.monthUsd / usage.limitUsd * 100) : 100}
              aria-label="This month's spending against the budget" />
          </div>
          <Row label="Today" value={money(usage.todayUsd)} />
          <Row label="All time" value={`${money(usage.totalUsd)} · ${usage.requests} request${usage.requests === 1 ? '' : 's'}`} />
          <Row label="Average per conversation" value={usage.conversations ? money(usage.perConversationUsd) : '–'} />
          {!!usage.byModel.length && <Row label="By model" value={usage.byModel.map(group => <span key={group.name} className="block">{group.name} {money(group.costUsd)}</span>)} />}
          {!!usage.byFeature.length && <Row label="By feature" value={usage.byFeature.map(group =>
            <span key={group.name} className="block">{featureLabels[group.name] ?? group.name} {money(group.costUsd)}</span>)} />}
        </dl>
        {usage.canEditBudget ? <BudgetField limitUsd={usage.limitUsd} saved={setUsage} />
          : <dl><Row label="Monthly budget" value={money(usage.limitUsd)} note="Change it on the computer running Folio." /></dl>}
      </div>}
  </section>
}

function Row({ label, value, note }: { label: string; value: ReactNode; note?: string }) {
  return <div className="settings-data-row">
    <dt className="text-sm font-medium">{label}{note && <p>{note}</p>}</dt>
    <dd className="text-right text-sm text-muted-foreground">{value}</dd>
  </div>
}

// Saves when the field loses focus or Enter is pressed, like the other settings fields.
function BudgetField({ limitUsd, saved }: { limitUsd: number; saved: (usage: UsageSummary) => void }) {
  const id = useId()
  const [value, setValue] = useState(limitUsd.toFixed(2))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  async function save() {
    const amount = Number(value)
    if (!value.trim() || !Number.isFinite(amount) || amount < 0 || amount > 1000) { setError('Enter an amount from $0 to $1,000.'); return }
    if (Math.round(amount * 100) === Math.round(limitUsd * 100)) { setValue(limitUsd.toFixed(2)); return }
    setSaving(true); setError('')
    try {
      const next = await setMonthlyBudget(amount)
      saved(next)
      setValue(next.limitUsd.toFixed(2))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the budget.')
    } finally {
      setSaving(false)
    }
  }
  return <form onSubmit={event => { event.preventDefault(); void save() }}>
    <Field orientation="horizontal" className="settings-data-row">
      <FieldLabel htmlFor={id}>Monthly budget</FieldLabel>
      <InputGroup className="w-32">
        <InputGroupAddon><InputGroupText>$</InputGroupText></InputGroupAddon>
        <InputGroupInput id={id} inputMode="decimal" value={value} readOnly={saving} aria-busy={saving} aria-invalid={Boolean(error)}
          aria-describedby={error ? id + '-error' : undefined} onChange={event => { setValue(event.target.value); setError('') }} onBlur={() => void save()} />
      </InputGroup>
    </Field>
    {error && <p id={id + '-error'} role="alert" className="text-right text-sm text-destructive">{error}</p>}
  </form>
}
