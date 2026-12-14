import { createAdminClient } from "@/lib/supabase/admin"

/**
 * Automatic restarts of the Supabase project.
 *
 * On Supabase Free (Nano, 0.5 GB) the instance slowly runs out of memory and
 * then hangs: every API call fails with 522 until someone restarts the project
 * from the dashboard (outages of 1 to 11 hours in Dec 2026). Two triggers
 * restart it through the Management API instead:
 *
 * - "nightly": a Vercel cron at 01:00–01:59 UTC restarts it before memory
 *   builds up. It skips the restart if the project restarted less than 3 hours ago.
 * - "outage": Healthchecks.io calls this when the monitor's pings stop, and so
 *   does the GitHub watchdog. It restarts only if the database really isn't
 *   answering, Postgres didn't start in the last 20 minutes (a restart takes
 *   about 10 minutes to come back fully), and the project isn't already
 *   restarting.
 *
 * Needs SUPABASE_ACCESS_TOKEN, a personal access token from
 * supabase.com/dashboard/account/tokens. It is never logged.
 */

const API = "https://api.supabase.com/v1"
const OUTAGE_GRACE_MIN = 20
const NIGHTLY_MIN_UPTIME_H = 3

export type RestartMode = "nightly" | "outage"

export type RestartReport = {
  mode: RestartMode
  action: "restarted" | "skipped" | "failed"
  reason: string
  uptimeMinutes: number | null
  projectStatus: string | null
}

function projectRef(): string {
  if (process.env.SUPABASE_PROJECT_REF) return process.env.SUPABASE_PROJECT_REF
  return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).hostname.split(".")[0]
}

async function management(path: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  return fetch(`${API}/projects/${projectRef()}${path}`, {
    ...init,
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}`,
      "content-type": "application/json",
      ...init.headers,
    },
  })
}

/** Whether the app's normal route to the database (PostgREST) answers. Two tries. */
async function databaseAnswers(): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { error } = await createAdminClient()
        .from("studios")
        .select("id")
        .limit(1)
        .abortSignal(AbortSignal.timeout(10_000))
      if (!error) return true
    } catch {
      // timeout or network error: try again
    }
    if (attempt === 0) await new Promise((r) => setTimeout(r, 3_000))
  }
  return false
}

/** Seconds since Postgres started, asked through the Management API; null if it can't answer. */
async function postgresUptimeSeconds(): Promise<number | null> {
  try {
    const res = await management(
      "/database/query",
      {
        method: "POST",
        body: JSON.stringify({ query: "select extract(epoch from now() - pg_postmaster_start_time())::int as up" }),
      },
      15_000
    )
    if (!res.ok) return null
    const json = await res.json()
    const rows = Array.isArray(json) ? json : json?.result
    const up = Number(rows?.[0]?.up)
    return Number.isFinite(up) ? up : null
  } catch {
    return null
  }
}

/** The project's status (ACTIVE_HEALTHY, RESTARTING, COMING_UP, ...); null if the API didn't answer. */
async function projectStatus(): Promise<string | null> {
  try {
    const res = await management("", { method: "GET" }, 10_000)
    if (!res.ok) return null
    const json = await res.json()
    return typeof json?.status === "string" ? json.status : null
  } catch {
    return null
  }
}

/** Heartbeat for the "Daily scheduled jobs" check. Short timeout: the database may be the problem. */
async function recordNightlyRun(ok: boolean, note: string): Promise<void> {
  try {
    await createAdminClient()
      .from("monitor_runs")
      .insert({ job: "admin.db-restart", ok, note: note.slice(0, 500) })
      .abortSignal(AbortSignal.timeout(5_000))
  } catch {
    // The database being down is exactly when this can fail; the restart still matters more.
  }
}

export async function restartDatabaseIfNeeded(mode: RestartMode): Promise<RestartReport> {
  const report = (
    action: RestartReport["action"],
    reason: string,
    uptime: number | null,
    status: string | null
  ): RestartReport => ({
    mode,
    action,
    reason,
    uptimeMinutes: uptime === null ? null : Math.round(uptime / 60),
    projectStatus: status,
  })

  if (!process.env.SUPABASE_ACCESS_TOKEN) {
    const why = "SUPABASE_ACCESS_TOKEN is not set in Vercel"
    if (mode === "nightly") await recordNightlyRun(false, why)
    return report("failed", why, null, null)
  }

  if (mode === "outage" && (await databaseAnswers())) {
    return report("skipped", "The database is answering", null, null)
  }

  const [uptime, status] = await Promise.all([postgresUptimeSeconds(), projectStatus()])

  if (mode === "outage" && uptime !== null && uptime < OUTAGE_GRACE_MIN * 60) {
    return report("skipped", `Postgres started ${Math.round(uptime / 60)} min ago and may still be coming up`, uptime, status)
  }
  if (mode === "nightly" && uptime !== null && uptime < NIGHTLY_MIN_UPTIME_H * 3600) {
    const why = `Postgres started ${Math.round(uptime / 60)} min ago, so no nightly restart is needed`
    await recordNightlyRun(true, why)
    return report("skipped", why, uptime, status)
  }
  if (status && status !== "ACTIVE_HEALTHY") {
    return report("skipped", `The project is ${status}`, uptime, status)
  }

  // Record before restarting: afterwards the database is down for a few minutes.
  if (mode === "nightly") await recordNightlyRun(true, "Restarted the database")

  let failure: string | null = null
  try {
    const res = await management("/restart", { method: "POST" }, 30_000)
    if (!res.ok) {
      const body = (await res.text().catch(() => "")).slice(0, 200)
      failure = `Supabase refused the restart (HTTP ${res.status}) ${body}`.trim()
    }
  } catch (e) {
    failure = `The restart call failed: ${e instanceof Error ? e.message : String(e)}`
  }
  if (failure) {
    // No restart happened, so the database is as reachable as before: overwrite the heartbeat.
    if (mode === "nightly") await recordNightlyRun(false, failure)
    return report("failed", failure, uptime, status)
  }
  return report("restarted", mode === "nightly" ? "Nightly restart" : "The database wasn't answering", uptime, status)
}
