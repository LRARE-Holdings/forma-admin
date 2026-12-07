import { redirect } from "next/navigation"
import { getUser, getUserRole } from "@/lib/auth"
import { createClient } from "@/lib/supabase/server"
import { getStudioId } from "@/lib/studio-context"
import { TopBar } from "@/components/staff/top-bar"
import type { Studio, Profile } from "@/lib/types"

export default async function StaffLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const user = await getUser()
  if (!user) redirect("/login")

  // One round of database calls instead of three (each costs 0.5-2s on
  // Supabase Free). The studio and profile are only shown once the role check
  // below has passed.
  const studioId = await getStudioId()
  const supabase = await createClient()
  const [role, { data: studio }, { data: profile }] = await Promise.all([
    getUserRole(studioId),
    supabase.from("studios").select("*").eq("id", studioId).single(),
    supabase.from("profiles").select("*").eq("id", user.id).single(),
  ])
  if (role !== "owner" && role !== "admin" && role !== "staff") redirect("/login")

  return (
    <div className="min-h-screen">
      <TopBar
        studio={studio as Studio}
        profile={profile as Profile}
      />
      <main className="mx-auto max-w-[900px] px-8 py-7">
        {children}
      </main>
    </div>
  )
}
