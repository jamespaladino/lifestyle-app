import { archetypes, type Weights } from '../insights/classification'
import { Progress } from '@/components/ui/progress'

export function ArchetypeWeightRows({ weights }: { weights: Weights }) {
  return <div className="weight-rows" role="group" aria-label="Archetype weights">
    {archetypes.map(name => <div className={'weight-row weight-input-' + name.toLowerCase()} key={name}>
      <div className="weight-row-label"><span>{name}</span><strong>{weights[name]}%</strong></div>
      <Progress aria-label={name + ' weight'} value={weights[name]} getValueLabel={value => value + '%'}
        className="**:data-[slot=progress-indicator]:bg-(--slider-color)" />
    </div>)}
  </div>
}
