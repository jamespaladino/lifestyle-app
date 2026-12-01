import { Sparkles } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Entry } from '../library'
import { classification, createAssessment, zeroWeights, type Assessment, type ProfileData } from '../insights/classification'
import { ArchetypeWeightRows } from './archetype-weights'
import { AskExternalAI, type ExternalDraft } from './external-classification'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { headingTitle } from './common'

export function BookClassification({ entry, profile, save, children }: {
  entry: Entry; profile: ProfileData
  save: (assessment: Assessment) => void
  children: (parts: { classifyAction: ReactNode; classification: ReactNode }) => ReactNode
}) {
  const current = classification(entry, profile)
  const { weights } = current
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<ExternalDraft>()
  const [error, setError] = useState('')
  const body = useRef<HTMLDivElement>(null)
  const previewHeading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    if (body.current) body.current.scrollTop = 0
    if (draft) previewHeading.current?.focus({ preventScroll: true })
  }, [draft])

  function changeOpen(value: boolean) {
    setOpen(value)
    setDraft(undefined)
    setError('')
  }

  const classifyAction = !current.classified && <SheetTrigger asChild>
    <Button variant="outline" size="sm"><Sparkles /> Classify</Button>
  </SheetTrigger>

  const summary = <section className="detail-section" aria-label="Archetype classification">
    <div className="classification-summary">
      <ArchetypeWeightRows weights={weights ?? zeroWeights()} />
    </div>
  </section>

  return <Sheet open={open} onOpenChange={changeOpen}>
    {children({ classifyAction, classification: summary })}
    <SheetContent className="gap-0 overflow-hidden data-[side=right]:w-full data-[side=right]:sm:max-w-[31rem]">
      <SheetHeader className="shrink-0 border-b pr-12">
        <SheetTitle className={headingTitle}>Ask AI</SheetTitle>
        <SheetDescription>{entry.book.title}</SheetDescription>
      </SheetHeader>
      <div ref={body} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">
        <div hidden={Boolean(draft)}>
          <AskExternalAI entry={entry} profile={profile} onPreview={setDraft} />
        </div>
        {draft && <Card>
          <CardHeader>
            <CardTitle><h3 ref={previewHeading} tabIndex={-1} className="font-sans font-medium outline-none">Classification preview</h3></CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4">
            <ArchetypeWeightRows weights={draft.weights} />
            <p className="preserve-lines text-sm wrap-anywhere">{draft.rationale}</p>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          </CardContent>
        </Card>}
      </div>
      {draft && <SheetFooter className="shrink-0 flex-row justify-end border-t">
        <Button variant="outline" onClick={() => { setDraft(undefined); setError('') }}>Back</Button>
        <Button disabled={current.classified} onClick={() => {
          try {
            save({ ...createAssessment(draft.weights, 'external-ai', draft.rationale), provider: draft.provider })
            changeOpen(false)
          } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save classification.') }
        }}>Save classification</Button>
      </SheetFooter>}
    </SheetContent>
  </Sheet>
}
