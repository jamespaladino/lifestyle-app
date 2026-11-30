import { Info, Pencil } from 'lucide-react'
import { useState } from 'react'
import type { Entry } from '../library'
import { classification, classificationRevision, createAssessment, zeroWeights, type Assessment, type Weights, type ProfileData } from '../insights/classification'
import { externalProviders } from '../insights/external-classification'
import { ArchetypeWeightRows } from './archetype-weights'
import { AskExternalAI, type ExternalDraft } from './external-classification'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldLabel } from '@/components/ui/field'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { FormField, headingTitle, Modal, Popover } from './common'

const sourceLabels = { 'rule-based': 'Rule-based', manual: 'Manual', ai: 'AI', 'external-ai': 'External AI' }

export function ClassificationEditor({ entry, profile, save, saveExternal }: {
  entry: Entry; profile: ProfileData
  save: (assessment: Assessment | undefined) => void
  saveExternal: (assessment: Assessment, previous: string) => void
}) {
  const current = classification(entry, profile)
  const [editing, setEditing] = useState(false)
  const displayedWeights = current.weights ?? zeroWeights()
  return <section className="detail-section classification-section" aria-label="Archetype classification">
    <div className="classification-heading">
      <h2>Archetypes</h2>
      {!editing && <div className="classification-actions">
        {(current.source || current.rationale) && <Popover label="Classification info" trigger={<Info size={17} aria-hidden="true" />}>
          {current.source && <p className="muted">{sourceLabels[current.source]}{current.provider ? ' · ' + externalProviders[current.provider.id].label : ''}{current.provider?.model ? ' · ' + current.provider.model : ''} · {current.updatedAt
            ? 'Updated ' + new Date(current.updatedAt).toLocaleDateString()
            : 'Update date unavailable'}</p>}
          {current.rationale && <p className="preserve-lines">{current.rationale}</p>}
        </Popover>}
        <Button size="icon" variant="ghost" aria-label="Edit classification" onClick={() => setEditing(true)}><Pencil size={17} aria-hidden="true" /></Button>
      </div>}
    </div>
    {editing ? <ClassificationFields close={() => setEditing(false)} current={current}
      external={{ entry, profile, save: saveExternal }}
      save={assessment => { save(assessment); setEditing(false) }} /> : <div className="classification-summary">
      <ArchetypeWeightRows weights={displayedWeights} />
      {!current.classified && <p className="muted classification-summary-status">Unclassified</p>}
    </div>}
  </section>
}

type ClassificationFieldsProps = {
  close: () => void
  current?: ReturnType<typeof classification>
  external?: { entry: Entry; profile: ProfileData; save: (assessment: Assessment, previous: string) => void }
  save: (assessment: Assessment | undefined) => void
  inModal?: boolean
}

export function ClassificationForm({ title, description, ...fields }: ClassificationFieldsProps & { title: string; description: string }) {
  return <Modal title={title} description={description} close={fields.close} className="classification-modal gap-0 overflow-hidden p-0">
    <ClassificationFields {...fields} inModal />
  </Modal>
}

function ClassificationFields({ close, current, external, save, inModal = false }: ClassificationFieldsProps) {
  const [askOpen, setAskOpen] = useState(false)
  const [manualWeights, setManualWeights] = useState(() => current?.weights ?? { Artist: 35, Warrior: 35, Philosopher: 30 })
  const [markUnclassified, setMarkUnclassified] = useState(false)
  const [edited, setEdited] = useState(false)
  const [draft, setDraft] = useState<ExternalDraft>()
  const [confirmed, setConfirmed] = useState<string>()
  const [error, setError] = useState('')
  const weights = draft?.weights ?? manualWeights
  const previous = current ? classificationRevision(current) : ''
  const overwrites = Boolean(current?.classified || current?.source)

  function resetRules() {
    try { save(undefined) }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not restore weighted rules.') }
  }

  return <Sheet open={askOpen} onOpenChange={setAskOpen}>
    <form className={inModal ? 'classification-modal-form' : 'classification-inline-form'} onSubmit={event => {
      event.preventDefault()
      try {
        if (draft && external) {
          if (overwrites && confirmed !== previous) return
          if (!draft.rationale.trim()) throw new Error('Enter a rationale before saving.')
          external.save({ ...createAssessment(weights, 'external-ai', draft.rationale), provider: draft.provider }, previous)
          close()
        } else if (edited || markUnclassified) {
          save(createAssessment(markUnclassified ? null : weights, 'manual', current?.source === 'manual' ? current.rationale ?? undefined : undefined))
        }
      } catch (cause) {
        setConfirmed(undefined)
        setError(cause instanceof Error ? cause.message : 'Could not save classification.')
      }
    }}>
      <div className={inModal ? 'classification-modal-body form-fields' : 'form-fields'}>
        <ArchetypeWeightRows weights={weights} change={value => {
          if (draft) setDraft({ ...draft, weights: value })
          else { setManualWeights(value); setEdited(true); setMarkUnclassified(false) }
          setConfirmed(undefined); setError('')
        }} />
        <div className="classification-modal-status">
          {draft && <p className="muted" role="status">Preview · External AI · {externalProviders[draft.provider.id].label}</p>}
          {markUnclassified && <p className="muted" role="status">Unclassified on save</p>}
          {!draft && (!current || current.source && current.source !== 'rule-based') &&
            <Button variant="ghost" onClick={resetRules}>Use weighted rules</Button>}
          {!draft && (!current || current.classified) && <Button variant="ghost" onClick={() => setMarkUnclassified(!markUnclassified)}>
            {markUnclassified ? 'Keep weights' : 'Mark unclassified'}
          </Button>}
        </div>
        {draft && <>
          <FormField label="Rationale">{id => <Textarea id={id} rows={3} value={draft.rationale} onChange={event => {
            setDraft({ ...draft, rationale: event.target.value }); setConfirmed(undefined)
          }} />}</FormField>
          {overwrites && <Field orientation="horizontal">
            <Checkbox id="external-replace" checked={confirmed === previous}
              onCheckedChange={checked => setConfirmed(checked === true ? previous : undefined)} />
            <FieldLabel htmlFor="external-replace" className="font-normal">Replace the existing classification</FieldLabel>
          </Field>}
        </>}
        {error && <p role="alert" className="error">{error}</p>}
      </div>
      <div className="classification-modal-footer">
        {external && <SheetTrigger asChild>
          <Button variant="outline">Ask AI</Button>
        </SheetTrigger>}
        <div className="classification-modal-buttons">
          <Button variant="outline" onClick={close}>Cancel</Button>
          <Button type="submit" disabled={draft ? overwrites && confirmed !== previous : !edited && !markUnclassified}>Save</Button>
        </div>
      </div>
    </form>
    {external && <SheetContent className="w-full gap-0 sm:max-w-[31rem]">
      <SheetHeader className="border-b pr-12">
        <SheetTitle className={headingTitle}>Ask AI</SheetTitle>
        <SheetDescription>{external.entry.book.title}</SheetDescription>
      </SheetHeader>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4">
      <AskExternalAI entry={external.entry} profile={external.profile} onPreview={value => {
        setDraft(value); setMarkUnclassified(false); setConfirmed(undefined); setError(''); setAskOpen(false)
      }} />
      </div>
    </SheetContent>}
  </Sheet>
}
