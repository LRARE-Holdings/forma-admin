import { cache } from "react"
import { redirect } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { getStudioId } from "@/lib/studio-context"
import {
  DASHBOARD_ROLES,
  ADMIN_ROLES,
  MANAGER_ROLES,
  RECEPTION_ROLES,
} from "@/lib/types"
import type { UserRole } from "@/lib/types"

/**
 * The signed-in user's id and email, read from the session token.
 *
 * getClaims() checks the token's signature locally against Supabase's public
 * signing key (cached for a few minutes), so a page no longer waits on a round
 * trip to Supabase Auth just to learn who is asking. On the Free plan that
 * round trip costs 0.5-2s. Until the project's signing keys are switched from
 * the legacy shared secret to an asymmetric key, getClaims() quietly falls
 * back to asking Auth, exactly like getUser() did.
 *
 * Trade-off: a token stays valid until it expires (an hour at most), so this
 * can't see a sign-out or account deletion that happened elsewhere in that
 * hour. Roles still come from studio_memberships on every request, and the
 * routes that take money or change bookings still use auth.getUser().
 */
export type SessionUser = { id: string; email?: string }

// React cache() deduplicates within a single server render pass.
export const getUser = cache(async (): Promise<SessionUser | null> => {
  const supabase = await createClient()
  const { data } = await supabase.auth.getClaims()
  const claims = data?.claims
  if (!claims?.sub) return null
  return { id: claims.sub, email: typeof claims.email === "string" ? claims.email : undefined }
})

// The layout and the page both ask for the role (and the staff pages for the
// instructor); cache() makes that one database call per request, not two.
const roleFor = cache(async (studioId: string, userId: string): Promise<UserRole | null> => {
  const supabase = await createClient()
  const { data: membership } = await supabase
    .from("studio_memberships")
    .select("role")
    .eq("studio_id", studioId)
    .eq("profile_id", userId)
    .single()
  return (membership?.role as UserRole) ?? null
})

export async function getUserRole(
  studioId?: string
): Promise<UserRole | null> {
  const [resolvedStudioId, user] = await Promise.all([studioId ?? getStudioId(), getUser()])
  if (!user) return null
  return roleFor(resolvedStudioId, user.id)
}

/**
 * Require owner or admin role. Used for team management, settings, classes, packs.
 */
export async function requireAdmin(studioId?: string) {
  const role = await getUserRole(studioId)
  if (!role || !ADMIN_ROLES.includes(role)) {
    redirect("/login")
  }
  return role
}

/**
 * Require at least manager role. Used for schedule CRUD, bookings CRUD, members CRUD.
 */
export async function requireManager(studioId?: string) {
  const role = await getUserRole(studioId)
  if (!role || !MANAGER_ROLES.includes(role)) {
    redirect("/login")
  }
  return role
}

/**
 * Require at least reception role. Used for viewing bookings/members and creating manual bookings.
 */
export async function requireReception(studioId?: string) {
  const role = await getUserRole(studioId)
  if (!role || !RECEPTION_ROLES.includes(role)) {
    redirect("/login")
  }
  return role
}

/**
 * Require any dashboard role (owner, admin, manager, reception).
 */
export async function requireDashboard(studioId?: string) {
  const role = await getUserRole(studioId)
  if (!role || !DASHBOARD_ROLES.includes(role)) {
    redirect("/login")
  }
  return role
}

/**
 * Require staff or higher — used for the staff (instructor) layout.
 */
export async function requireStaff(studioId?: string) {
  const role = await getUserRole(studioId)
  if (role !== "owner" && role !== "admin" && role !== "staff") {
    redirect("/login")
  }
  return role
}

/**
 * Check if the current user has an instructor record that needs initial setup
 * (empty bio AND no photo). Used to redirect to the profile setup page after invite.
 */
export async function instructorNeedsSetup(studioId?: string): Promise<boolean> {
  const instructor = await getInstructorForUser(studioId)
  if (!instructor) return false
  return (!instructor.bio || instructor.bio.trim() === "") && !instructor.photo_url
}

const instructorFor = cache(async (studioId: string, userId: string) => {
  const supabase = await createClient()
  const { data: instructor } = await supabase
    .from("instructors")
    .select("*")
    .eq("studio_id", studioId)
    .eq("profile_id", userId)
    .single()
  return instructor
})

export async function getInstructorForUser(studioId?: string) {
  const [resolvedStudioId, user] = await Promise.all([studioId ?? getStudioId(), getUser()])
  if (!user) return null
  return instructorFor(resolvedStudioId, user.id)
}
