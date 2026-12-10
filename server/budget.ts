// The server-side spending ledger. Each paid request reserves its worst-case cost before it starts and settles to
// the provider-reported cost when it ends, so concurrent requests cannot overrun the monthly budget together.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

export type LedgerEntry = { at: string; model: string; feature: string; costUsd: number }
type Ledger = { months: Record<string, { spentUsd: number; requests: number }>; recent: LedgerEntry[] }

export class BudgetExceeded extends Error {}

export function createBudget({ file, limitUsd, now = () => new Date() }: { file: string; limitUsd: number; now?: () => Date }) {
  let ledger: Ledger | undefined
  let reserved = 0
  let writing = Promise.resolve()

  const month = () => now().toISOString().slice(0, 7)
  async function load() {
    if (ledger) return ledger
    try {
      ledger = JSON.parse(await readFile(file, 'utf8')) as Ledger
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      ledger = { months: {}, recent: [] }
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

  return {
    limitUsd,
    async spent() { return (await load()).months[month()]?.spentUsd ?? 0 },
    // Holds back a request's worst case. Throws BudgetExceeded when that would not fit in what is left this month.
    // Returns a function that settles the reservation with the actual cost, or releases it when given nothing.
    async reserve(maxCostUsd: number) {
      const current = await load()
      const spent = current.months[month()]?.spentUsd ?? 0
      if (spent + reserved + maxCostUsd > limitUsd) {
        throw new BudgetExceeded(`This month's AI budget of $${limitUsd.toFixed(2)} is used up ($${spent.toFixed(2)} spent). Raise FOLIO_MONTHLY_BUDGET_USD on the server to continue.`)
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
        current.recent = [...current.recent, { at: now().toISOString(), ...entry }].slice(-200)
        await save(current)
      }
    },
  }
}
export type Budget = ReturnType<typeof createBudget>
