"use client"

import { useEffect } from "react"
import { useRouter } from "next/navigation"
import { createClient } from "@/lib/supabase/client"

const CHECK_MS = 15_000

/**
 * Reloads the page's server data when bookings change.
 *
 * Replaced a Supabase Realtime subscription on `bookings`, which kept the
 * database polling its change log non-stop (over half its working time) and
 * was too heavy for Supabase Free. Instead, every 15 seconds while the tab is
 * on screen, this asks the database for a ~1 ms fingerprint of recent
 * bookings (public.bookings_fingerprint) and only refreshes the page when it
 * has changed. So the page reloads exactly when it used to, just up to 15s
 * later, and does nothing while the tab is hidden. Coming back to the tab or
 * window checks straight away.
 *
 * router.refresh() keeps client state (open dialogs, filters, scroll).
 */
export function BookingAutoRefresh({ studioId }: { studioId: string }) {
  const router = useRouter()

  useEffect(() => {
    const supabase = createClient()
    let last: string | null = null
    let timer: ReturnType<typeof setInterval> | null = null
    let inFlight = false

    async function check() {
      if (inFlight || document.visibilityState !== "visible") return
      inFlight = true
      try {
        const { data, error } = await supabase.rpc("bookings_fingerprint", {
          p_studio_id: studioId,
        })
        if (error || typeof data !== "string") return
        if (last !== null && data !== last) router.refresh()
        last = data
      } finally {
        inFlight = false
      }
    }

    function start() {
      if (timer) return
      timer = setInterval(check, CHECK_MS)
    }

    function stop() {
      if (timer) clearInterval(timer)
      timer = null
    }

    function onVisibilityChange() {
      if (document.visibilityState === "visible") {
        check()
        start()
      } else {
        stop()
      }
    }

    // Baseline matches the data the page was just rendered with.
    check()
    if (document.visibilityState === "visible") start()
    document.addEventListener("visibilitychange", onVisibilityChange)
    window.addEventListener("focus", check)

    return () => {
      stop()
      document.removeEventListener("visibilitychange", onVisibilityChange)
      window.removeEventListener("focus", check)
    }
  }, [studioId, router])

  return null
}
