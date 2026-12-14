import { after } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { getStudioId } from "@/lib/studio-context"

/**
 * Tell the studio's public site (burn-public) to drop its cached copy of the
 * studio's classes, instructors, prices, events, timetable, holidays and
 * settings, so a change saved here shows there straight away.
 *
 * The public site caches those reads for an hour to spare Supabase Free (see
 * burn-public lib/public-data.ts). Call this after any successful save of a
 * table it shows. It runs after the response is sent, so it never slows a
 * save down, and if it fails the public site still catches up within the hour.
 */
export async function refreshPublicSite(): Promise<void> {
  const secret = process.env.INTERNAL_EMAIL_SECRET
  if (!secret) {
    console.error("[public-site] INTERNAL_EMAIL_SECRET not set; the public site will catch up within the hour")
    return
  }
  const studioId = await getStudioId()
  after(async () => {
    try {
      const domain = await studioDomain(studioId)
      const res = await postFollowingOwnRedirects(`https://${domain}/api/revalidate`, domain, secret)
      if (!res.ok) console.error(`[public-site] refresh returned ${res.status}`)
    } catch (e) {
      console.error("[public-site] refresh failed:", e instanceof Error ? e.message : e)
    }
  })
}

const domains = new Map<string, string>()

async function studioDomain(studioId: string): Promise<string> {
  const known = domains.get(studioId)
  if (known) return known
  const { data } = await createAdminClient().from("studios").select("domain").eq("id", studioId).single()
  const domain = (data?.domain as string | null) ?? "burnmatstudio.co.uk"
  domains.set(studioId, domain)
  return domain
}

/**
 * POST, following redirects by hand. burnmatstudio.co.uk redirects to www,
 * and fetch drops the Authorization header on a redirect to another origin.
 * Only follows redirects to the studio's own domain or a subdomain of it, so
 * the secret never goes anywhere else.
 */
async function postFollowingOwnRedirects(url: string, domain: string, secret: string): Promise<Response> {
  let target = url
  for (let hop = 0; hop < 3; hop++) {
    const res = await fetch(target, {
      method: "POST",
      headers: { Authorization: `Bearer ${secret}` },
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    })
    const location = res.headers.get("location")
    if (res.status < 300 || res.status >= 400 || !location) return res
    const next = new URL(location, target)
    if (next.protocol !== "https:" || (next.hostname !== domain && !next.hostname.endsWith(`.${domain}`))) {
      throw new Error(`refusing to follow a redirect to ${next.hostname}`)
    }
    target = next.toString()
  }
  throw new Error("too many redirects")
}
