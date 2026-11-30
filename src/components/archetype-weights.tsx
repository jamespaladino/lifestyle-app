import { useRef } from 'react'
import { archetypes, archetypeWeightStep, rebalanceWeights, type Archetype, type Weights } from '../insights/classification'
import { Progress } from '@/components/ui/progress'
import { Slider } from '@/components/ui/slider'

export function ArchetypeWeightRows({ weights, change }: { weights: Weights; change?: (weights: Weights) => void }) {
  const adjustment = useRef<{ name: Archetype; base: Weights; result: Weights }>(null)

  function move(name: Archetype, value: number) {
    const previous = adjustment.current
    const base = previous?.name === name && previous.result === weights ? previous.base : weights
    const result = rebalanceWeights(base, name, value)
    adjustment.current = { name, base, result }
    change?.(result)
  }

  return <div className="weight-rows" role="group" aria-label="Archetype weights">
    {archetypes.map(name => <div className={'weight-row weight-input-' + name.toLowerCase()} key={name}>
      <div className="weight-row-label"><span>{name}</span><strong>{weights[name]}%</strong></div>
      {change
        ? <Slider aria-label={name + ' weight'} aria-valuetext={weights[name] + '%'} step={archetypeWeightStep} value={[weights[name]]}
          onValueChange={([value]) => move(name, value)}
          className="**:data-[slot=slider-range]:bg-(--slider-color) **:data-[slot=slider-thumb]:border-(--slider-color)" />
        : <Progress aria-label={name + ' weight'} value={weights[name]} getValueLabel={value => value + '%'}
          className="**:data-[slot=progress-indicator]:bg-(--slider-color)" />}
    </div>)}
  </div>
}
