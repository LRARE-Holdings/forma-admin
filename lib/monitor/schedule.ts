import type { CheckStatus } from "./types"

/** The monitor runs every five minutes (the `monitor` pg_cron job). */
export const RUN_EVERY = 5

interface Schedulable {
  key: string
  every: number
  page?: boolean
}

/**
 * Which checks to run now.
 *
 * Page checks load real pages, and on Supabase's Free plan loading all of them
 * every five minutes was most of the database's traffic. So:
 *   - a page that was fine waits its full interval, and only a couple run at
 *     once, longest-unchecked first, so they never all land on the same run
 *   - a page that was down is tried again on the very next run, so the second
 *     look that confirms an alert (and the all-clear) still takes five minutes
 */
export function pickDue<T extends Schedulable>(
  defs: T[],
  previous: Map<string, { status: CheckStatus; checked_at: string | null }>,
  now = Date.now()
): T[] {
  const lastRun = (d: T) => {
    const at = previous.get(d.key)?.checked_at
    return at ? new Date(at).getTime() : 0
  }
  const isBroken = (d: T) => {
    const status = previous.get(d.key)?.status
    return !!d.page && (status === "down" || status === "unknown")
  }
  // A minute's slack, so a run that starts a few seconds early doesn't skip a beat.
  const due = defs.filter((d) => now - lastRun(d) >= ((isBroken(d) ? RUN_EVERY : d.every) - 1) * 60_000)

  const pages = defs.filter((d) => d.page)
  const runsPerRound = Math.max(1, Math.min(...pages.map((d) => d.every)) / RUN_EVERY)
  const perRun = Math.ceil(pages.length / runsPerRound) + 1
  const routine = new Set(
    due
      .filter((d) => d.page && !isBroken(d))
      .sort((a, b) => lastRun(a) - lastRun(b))
      .slice(0, perRun)
  )
  return due.filter((d) => !d.page || isBroken(d) || routine.has(d))
}
