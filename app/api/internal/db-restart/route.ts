import { NextResponse } from "next/server"
import { restartDatabaseIfNeeded, type RestartMode } from "@/lib/monitor/db-restart"

export const dynamic = "force-dynamic"
// Up to two 10s database probes, the Management API checks and the restart call.
export const maxDuration = 90

/**
 * GET  /api/internal/db-restart: the nightly restart (Vercel cron, Bearer CRON_SECRET).
 * POST /api/internal/db-restart: the outage restart (Healthchecks.io "down"
 *   webhook and the GitHub watchdog, Bearer DB_RESTART_SECRET).
 *
 * proxy.ts lets this path straight through: its studio lookup and session check
 * both need Supabase, which is what's down when this runs. See lib/monitor/db-restart.ts.
 */
export async function GET(request: Request) {
  if (request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  return run("nightly")
}

export async function POST(request: Request) {
  const auth = request.headers.get("authorization")
  const secret = process.env.DB_RESTART_SECRET
  if (!secret || auth !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  return run("outage")
}

async function run(mode: RestartMode) {
  const report = await restartDatabaseIfNeeded(mode)
  // Plain console.log: console.error is captured into the database, which may be down.
  console.log(`[db-restart] ${report.mode}: ${report.action}. ${report.reason}`)
  return NextResponse.json(report, {
    status: report.action === "failed" ? 500 : 200,
    headers: { "cache-control": "no-store" },
  })
}
