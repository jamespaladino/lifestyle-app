import { useState } from 'react'
import { selectLibrary, emptyFilters, type Entry } from '../library'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Modal, SelectionCheckbox } from './common'

export function ClassificationSelection({ entries, unclassified, close, next }: {
  entries: Entry[]; unclassified: ReadonlySet<string>; close: () => void; next: (items: Entry[]) => void
}) {
  const [scope, setScope] = useState('all')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(() => new Set<string>())
  const items = selectLibrary(scope === 'unclassified' ? entries.filter(entry => unclassified.has(entry.id)) : entries,
    { ...emptyFilters, query }, 'title')
  const chosen = entries.filter(entry => selected.has(entry.id))
  const visibleIds = items.map(entry => entry.id)

  function toggle(ids: string[]) {
    setSelected(current => {
      const next = new Set(current)
      const remove = ids.every(id => current.has(id))
      for (const id of ids) {
        if (remove) next.delete(id)
        else next.add(id)
      }
      return next
    })
  }

  return <Modal title="Classify books" description="Choose the books you want to classify together." close={close}>
    <div className="form-fields bulk-classification-fields">
      <div className="form-grid">
        <Field><FieldLabel htmlFor="classify-search">Search books</FieldLabel>
          <Input id="classify-search" type="search" value={query} onChange={event => setQuery(event.target.value)} /></Field>
        <Field><FieldLabel htmlFor="classify-scope">Show</FieldLabel>
          <NativeSelect id="classify-scope" className="w-full" value={scope} onChange={event => setScope(event.target.value)}>
            <NativeSelectOption value="all">All books</NativeSelectOption><NativeSelectOption value="unclassified">Unclassified</NativeSelectOption>
          </NativeSelect></Field>
      </div>
      {items.length > 0 ? <>
        <Label className="bulk-classification-select-all">
          <SelectionCheckbox label="Select all matching books" ids={visibleIds} selected={selected} toggle={toggle} />
          Select all matching books
        </Label>
        <ul className="bulk-classification-list">
          {items.map(entry => <li key={entry.id}>
            <Label>
              <SelectionCheckbox label={'Select ' + entry.book.title} ids={[entry.id]} selected={selected} toggle={toggle} />
              <span><strong>{entry.book.title}</strong>{entry.book.authors.length > 0 && <small className="muted">{entry.book.authors.join(', ')}</small>}</span>
              <small className="muted">{unclassified.has(entry.id) ? 'Unclassified' : 'Classified'}</small>
            </Label>
          </li>)}
        </ul>
      </> : <p className="muted">No matching books.</p>}
      <div className="actions bulk-classification-actions">
        <span className="muted" role="status">{chosen.length} selected</span>
        <Button variant="outline" onClick={close}>Cancel</Button>
        <Button disabled={!chosen.length} onClick={() => next(chosen)}>Continue</Button>
      </div>
    </div>
  </Modal>
}
