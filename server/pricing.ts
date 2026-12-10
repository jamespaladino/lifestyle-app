// Prices and model choices live in pricing.json so they can change without touching code.
import pricing from './pricing.json' with { type: 'json' }
import type { ModelTier } from '../src/ai/types.ts'

export type Rates = { input: number; output: number; cacheWrite: number; cacheRead: number }
// `fallback` answers instead when the model declines a request on safety grounds (Anthropic's server-side fallback).
export type TierConfig = { model: string; maxOutputTokens: number; effort: 'low' | 'medium' | 'high'; fallback?: string }
export type TokenCounts = { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number }

export const tiers = pricing.tiers as Record<ModelTier, TierConfig>
const models = pricing.models as Record<string, Rates>

export function ratesFor(model: string) {
  const rates = models[model]
  if (!rates) throw new Error(`No prices configured for ${model}. Add it to server/pricing.json.`)
  return rates
}

// The provider's output count already includes reasoning tokens, and its input count excludes cached tokens,
// so each token is priced exactly once.
export function costOf(model: string, tokens: TokenCounts) {
  const rates = ratesFor(model)
  return (tokens.inputTokens * rates.input + tokens.outputTokens * rates.output
    + tokens.cacheReadTokens * rates.cacheRead + tokens.cacheWriteTokens * rates.cacheWrite) / 1_000_000
}

// The most a request can cost: every input character counted as a token (real text averages three to four
// characters a token), priced at the higher of the input and cache-write rates, plus the full output allowance.
export function worstCaseCost(model: string, inputChars: number, maxOutputTokens: number) {
  const rates = ratesFor(model)
  return (inputChars * Math.max(rates.input, rates.cacheWrite) + maxOutputTokens * rates.output) / 1_000_000
}

// The most a request can cost. With a fallback, the model may run and decline before the fallback answers, so both
// attempts are counted in full.
export function worstCaseFor(tier: Pick<TierConfig, 'fallback' | 'maxOutputTokens'>, model: string, inputChars: number) {
  return [model, tier.fallback].filter((name): name is string => !!name)
    .reduce((sum, name) => sum + worstCaseCost(name, inputChars, tier.maxOutputTokens), 0)
}
