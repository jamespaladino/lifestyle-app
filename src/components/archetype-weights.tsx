import { useRef } from 'react'
import { archetypes, archetypeWeightStep, rebalanceWeights, type Archetype, type Weights } from '../insights/classification'
import { ProgressBar, Slider } from './ui'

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
        ? <Slider label={name + ' weight'} step={archetypeWeightStep} value={weights[name]} onChange={value => move(name, value)} />
        : <div className="weight-progress-track"><ProgressBar label={name + ' weight'} value={weights[name]} /></div>}
    </div>)}
  </div>
}
