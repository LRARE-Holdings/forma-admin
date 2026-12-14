"use server"

import { runAction } from "@/lib/action-result"
import { revalidatePath } from "next/cache"
import { refreshPublicSite } from "@/lib/public-site"
import { createClient } from "@/lib/supabase/server"
import { requireAdmin } from "@/lib/auth"
import { getStudioId } from "@/lib/studio-context"
import { ukMidnightISO } from "@/lib/utils"
import { getStudioStripeAccount } from "@/lib/stripe/account"
import {
  createStripeProduct,
  createStripePrice,
  updateStripeProduct,
  archiveStripePrice,
  archiveStripeProduct,
} from "@/lib/stripe/products"

/** Replace the set of excluded classes for a tier. Validates that the class IDs belong to the studio. */
async function syncTierExclusions(
  tierId: string,
  studioId: string,
  classIds: string[],
) {
  const supabase = await createClient()

  // Clear existing exclusions first so a tier with none ends up empty.
  const { error: delError } = await supabase
    .from("pack_tier_excluded_classes")
    .delete()
    .eq("pack_tier_id", tierId)

  if (delError) throw new Error(delError.message)

  if (classIds.length === 0) return

  // Only keep IDs that belong to this studio (defends against tampered form data).
  const { data: validClasses } = await supabase
    .from("classes")
    .select("id")
    .eq("studio_id", studioId)
    .in("id", classIds)

  const validIds = (validClasses ?? []).map((c) => c.id as string)
  if (validIds.length === 0) return

  const { error: insError } = await supabase
    .from("pack_tier_excluded_classes")
    .insert(validIds.map((classId) => ({ pack_tier_id: tierId, class_id: classId })))

  if (insError) throw new Error(insError.message)
}

// --- Pack Tier CRUD ---

export async function createPackTier(formData: FormData) {
  return runAction(async () => {
    await requireAdmin()
    const studioId = await getStudioId()
    const supabase = await createClient()

    const name = formData.get("name") as string
    const credits = parseInt(formData.get("credits") as string)
    const price_pence = Math.round(parseFloat(formData.get("price") as string) * 100)
    const validity_days = parseInt(formData.get("validity_days") as string)
    const excludedClassIds = formData.getAll("excluded_class_ids") as string[]
    // Optional rate limit, e.g. the Beginner's Course allows 2 classes a week
    // from its 12 credits. Enforced in the database so it holds for bookings made
    // on the member site as well as here.
    const maxPerWeekRaw = (formData.get("max_per_week") as string) ?? ""
    const max_per_week = maxPerWeekRaw.trim() ? parseInt(maxPerWeekRaw) : null

    if (!name || !credits || !price_pence || !validity_days) {
      throw new Error("All fields are required")
    }
    if (max_per_week !== null && (isNaN(max_per_week) || max_per_week < 1)) {
      throw new Error("Classes per week must be 1 or more, or left empty for no limit")
    }

    // Insert into DB first
    const { data: tier, error } = await supabase
      .from("pack_tiers")
      .insert({
        studio_id: studioId,
        name,
        credits,
        price_pence,
        validity_days,
        max_per_week,
        is_active: true,
      })
      .select("id")
      .single()

    if (error || !tier) throw new Error(error?.message ?? "Failed to create pack tier")

    await syncTierExclusions(tier.id as string, studioId, excludedClassIds)

    // Sync to Stripe if connected
    const stripeAccountId = await getStudioStripeAccount()
    if (stripeAccountId) {
      try {
        const product = await createStripeProduct(
          name,
          { type: "pack_tier", forma_id: tier.id, credits: String(credits) },
          stripeAccountId,
        )
        const price = await createStripePrice(
          { productId: product.id, unitAmount: price_pence, currency: "gbp" },
          stripeAccountId,
        )
        await supabase
          .from("pack_tiers")
          .update({ stripe_product_id: product.id, stripe_price_id: price.id })
          .eq("id", tier.id)
      } catch (e) {
        console.error("Failed to sync pack tier to Stripe:", e)
        // Don't throw — the tier exists in DB, Stripe sync can be retried
      }
    }

    await refreshPublicSite()
    revalidatePath("/dashboard/packages")
  })
}

export async function updatePackTier(tierId: string, formData: FormData) {
  return runAction(async () => {
    await requireAdmin()
    const studioId = await getStudioId()
    const supabase = await createClient()

    const name = formData.get("name") as string
    const credits = parseInt(formData.get("credits") as string)
    const price_pence = Math.round(parseFloat(formData.get("price") as string) * 100)
    const validity_days = parseInt(formData.get("validity_days") as string)
    const excludedClassIds = formData.getAll("excluded_class_ids") as string[]
    const maxPerWeekRaw = (formData.get("max_per_week") as string) ?? ""
    const max_per_week = maxPerWeekRaw.trim() ? parseInt(maxPerWeekRaw) : null

    if (max_per_week !== null && (isNaN(max_per_week) || max_per_week < 1)) {
      throw new Error("Classes per week must be 1 or more, or left empty for no limit")
    }

    // Fetch current tier to detect price changes
    const { data: current } = await supabase
      .from("pack_tiers")
      .select("price_pence, stripe_product_id, stripe_price_id")
      .eq("id", tierId)
      .eq("studio_id", studioId)
      .single()

    // Update DB
    const { error } = await supabase
      .from("pack_tiers")
      .update({ name, credits, price_pence, validity_days, max_per_week })
      .eq("id", tierId)
      .eq("studio_id", studioId)

    if (error) throw new Error(error.message)

    await syncTierExclusions(tierId, studioId, excludedClassIds)

    // Sync to Stripe if connected and has Stripe IDs
    const stripeAccountId = await getStudioStripeAccount()
    if (stripeAccountId && current?.stripe_product_id) {
      try {
        // Always update product name
        await updateStripeProduct(
          current.stripe_product_id as string,
          { name },
          stripeAccountId,
        )

        // If price changed, archive old price and create new one
        if (current.price_pence !== price_pence && current.stripe_price_id) {
          await archiveStripePrice(current.stripe_price_id as string, stripeAccountId)
          const newPrice = await createStripePrice(
            {
              productId: current.stripe_product_id as string,
              unitAmount: price_pence,
              currency: "gbp",
            },
            stripeAccountId,
          )
          await supabase
            .from("pack_tiers")
            .update({ stripe_price_id: newPrice.id })
            .eq("id", tierId)
        }
      } catch (e) {
        console.error("Failed to sync pack tier update to Stripe:", e)
      }
    }

    await refreshPublicSite()
    revalidatePath("/dashboard/packages")
  })
}

export async function deletePackTier(tierId: string) {
  return runAction(async () => {
    await requireAdmin()
    const studioId = await getStudioId()
    const supabase = await createClient()

    // Fetch Stripe IDs before archiving
    const { data: tier } = await supabase
      .from("pack_tiers")
      .select("stripe_product_id, stripe_price_id")
      .eq("id", tierId)
      .eq("studio_id", studioId)
      .single()

    // Soft-delete in DB
    const { error } = await supabase
      .from("pack_tiers")
      .update({ is_active: false })
      .eq("id", tierId)
      .eq("studio_id", studioId)

    if (error) throw new Error(error.message)

    // Archive in Stripe
    const stripeAccountId = await getStudioStripeAccount()
    if (stripeAccountId && tier?.stripe_product_id) {
      try {
        if (tier.stripe_price_id) {
          await archiveStripePrice(tier.stripe_price_id as string, stripeAccountId)
        }
        await archiveStripeProduct(tier.stripe_product_id as string, stripeAccountId)
      } catch (e) {
        console.error("Failed to archive pack tier in Stripe:", e)
      }
    }

    await refreshPublicSite()
    revalidatePath("/dashboard/packages")
  })
}

// --- Member Credits ---

export async function addMemberCredits(formData: FormData) {
  return runAction(async () => {
    await requireAdmin()
    const studioId = await getStudioId()
    const supabase = await createClient()

    const profile_id = formData.get("profile_id") as string
    const credits = parseInt(formData.get("credits") as string)
    const validity_days = parseInt(formData.get("validity_days") as string) || 42
    // Optional first class date (YYYY-MM-DD). Validity then counts from that
    // day rather than from now, ending at UK midnight.
    const valid_from = (formData.get("valid_from") as string | null) || null

    if (!profile_id || !credits) {
      throw new Error("Member and credits are required")
    }
    if (valid_from && !/^\d{4}-\d{2}-\d{2}$/.test(valid_from)) {
      throw new Error("Start date isn't a valid date")
    }

    let expires_at: Date
    if (valid_from) {
      const end = new Date(`${valid_from}T12:00:00Z`)
      end.setUTCDate(end.getUTCDate() + validity_days)
      expires_at = new Date(ukMidnightISO(end.toISOString().slice(0, 10)))
    } else {
      expires_at = new Date()
      expires_at.setDate(expires_at.getDate() + validity_days)
    }

    const { error } = await supabase.from("class_packs").insert({
      studio_id: studioId,
      profile_id,
      pack_type: "manual",
      credits_total: credits,
      credits_remaining: credits,
      purchased_at: new Date().toISOString(),
      valid_from,
      expires_at: expires_at.toISOString(),
      stripe_session_id: null,
    })

    if (error) throw new Error(error.message)
    revalidatePath("/dashboard/members")
    revalidatePath("/dashboard/bookings")
  })
}

export async function adjustMemberCredits(packId: string, formData: FormData) {
  return runAction(async () => {
    await requireAdmin()
    const studioId = await getStudioId()
    const supabase = await createClient()

    const credits_remaining = parseInt(formData.get("credits_remaining") as string)

    if (isNaN(credits_remaining) || credits_remaining < 0) {
      throw new Error("Invalid credits value")
    }

    const { error } = await supabase
      .from("class_packs")
      .update({ credits_remaining })
      .eq("id", packId)
      .eq("studio_id", studioId)

    if (error) throw new Error(error.message)
    revalidatePath("/dashboard/members")
    revalidatePath("/dashboard/bookings")
  })
}
