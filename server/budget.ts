// The server-side spending ledger. Each paid request reserves its worst-case cost before it starts and settles to
// the provider-reported cost when it ends, so concurrent requests cannot overrun the monthly budget together.
// The ledger also keeps every paid request, so the spending screen can break costs down; months and days use the
// server's local calendar.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { UsageSummary } from '../src/ai/types.ts'

export type LedgerEntry = {
  at: string
  model: string
  feature: string
  costUsd: number
  bookId?: string
  conversationId?: string
  inputTokens?: number
  outputTokens?: number
  durationMs?: number
}
type Ledger = {
  months: Record<string, { spentUsd: number; requests: number }>
  entries: LedgerEntry[]
  // Set from the spending screen; replaces the server's configured limit.
  limitUsd?: number
  // Written by earlier versions, which kept only the last 200 requests.
  recent?: LedgerEntry[]
}

export class BudgetExceeded extends Error {}

const localDay = (date: Date) => date.toLocaleDateString('en-CA')

export function createBudget({ file, limitUsd, now = () => new Date() }: { file: string; limitUsd: number; now?: () => Date }) {
  let ledger: Ledger | undefined
  let reserved = 0
  let writing = Promise.resolve()

  const day = () => localDay(now())
  const month = () => day().slice(0, 7)
  async function load() {
    if (ledger) return ledger
    try {
      const stored = JSON.parse(await readFile(file, 'utf8')) as Ledger
      ledger = { ...stored, entries: stored.entries ?? stored.recent ?? [] }
      delete ledger.recent
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      ledger = { months: {}, entries: [] }
    }
    return ledger
  }
  function save(current: Ledger) {
    writing = writing.then(async () => {
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file + '.tmp', JSON.stringify(current, null, 2))
      await rename(file + '.tmp', file)
    })
    return writing
  }
  const limit = (current: Ledger) => current.limitUsd ?? limitUsd

  return {
    async limit() { return limit(await load()) },
    async spent() { return (await load()).months[month()]?.spentUsd ?? 0 },
    async setLimit(value: number) {
      const current = await load()
      current.limitUsd = value
      await save(current)
    },
    async summary(): Promise<Omit<UsageSummary, 'canEditBudget'>> {
      const current = await load()
      const today = day()
      const group = (key: (entry: LedgerEntry) => string) => {
        const groups = new Map<string, { name: string; costUsd: number; requests: number }>()
        for (const entry of current.entries) {
          const name = key(entry)
          const found = groups.get(name) ?? { name, costUsd: 0, requests: 0 }
          found.costUsd += entry.costUsd
          found.requests++
          groups.set(name, found)
        }
        return [...groups.values()].sort((a, b) => b.costUsd - a.costUsd)
      }
      const conversations = new Map<string, number>()
      for (const entry of current.entries) {
        if (entry.conversationId) conversations.set(entry.conversationId, (conversations.get(entry.conversationId) ?? 0) + entry.costUsd)
      }
      const conversationTotal = [...conversations.values()].reduce((sum, cost) => sum + cost, 0)
      return {
        limitUsd: limit(current),
        todayUsd: current.entries.filter(entry => localDay(new Date(entry.at)) === today).reduce((sum, entry) => sum + entry.costUsd, 0),
        monthUsd: current.months[month()]?.spentUsd ?? 0,
        totalUsd: Object.values(current.months).reduce((sum, totals) => sum + totals.spentUsd, 0),
        requests: Object.values(current.months).reduce((sum, totals) => sum + totals.requests, 0),
        conversations: conversations.size,
        perConversationUsd: conversations.size ? conversationTotal / conversations.size : 0,
        byModel: group(entry => entry.model),
        byFeature: group(entry => entry.feature),
      }
    },
    // Holds back a request's worst case. Throws BudgetExceeded when that would not fit in what is left this month.
    // Returns a function that settles the reservation with the actual cost, or releases it when given nothing.
    async reserve(maxCostUsd: number) {
      const current = await load()
      const spent = current.months[month()]?.spentUsd ?? 0
      const cap = limit(current)
      if (spent + reserved + maxCostUsd > cap) {
        throw new BudgetExceeded(`This month's AI budget of $${cap.toFixed(2)} is used up ($${spent.toFixed(2)} spent). Raise it in Settings on the computer running Folio to continue.`)
      }
      reserved += maxCostUsd
      let settled = false
      return async (entry?: Omit<LedgerEntry, 'at'>) => {
        if (settled) return
        settled = true
        reserved -= maxCostUsd
        if (!entry) return
        const totals = current.months[month()] ??= { spentUsd: 0, requests: 0 }
        totals.spentUsd += entry.costUsd
        totals.requests++
        current.entries.push({ at: now().toISOString(), ...entry })
        await save(current)
      }
    },
  }
}
export type Budget = ReturnType<typeof createBudget>
