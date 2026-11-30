import { useState } from 'react'
import type { Rule } from '../insights/classification'
import { formatRule, parseRules } from '../insights/store'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Textarea } from '@/components/ui/textarea'
import { Modal } from './common'

export function RulesEditor({ rules, close, save }: { rules: Rule[]; close: () => void; save: (rules?: Rule[]) => void }) {
  const [text, setText] = useState(rules.map(formatRule).join('\n'))
  const [error, setError] = useState('')
  function submit(value?: string) {
    try { save(value === undefined ? undefined : parseRules(value)) }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save rules.') }
  }
  return <Modal title="Classification rules" description="Enter rules like Stoicism = Philosopher: 75, Warrior: 25. Points add across matching rules and normalize to 100%. Manual weights take precedence." wide close={close}>
    <form className="form-fields" onSubmit={event => { event.preventDefault(); submit(text) }}>
      <Field><FieldLabel htmlFor="classification-rules">Rules</FieldLabel>
        <Textarea id="classification-rules" value={text} rows={13} onChange={event => setText(event.target.value)} /></Field>
      {error && <p role="alert" className="error">{error}</p>}
      <div className="actions"><Button variant="outline" onClick={() => submit()}>Restore defaults</Button><Button type="submit">Save rules</Button></div>
    </form>
  </Modal>
}
