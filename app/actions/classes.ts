"use server"

import { runAction } from "@/lib/action-result"
import { revalidatePath } from "next/cache"
import { refreshPublicSite } from "@/lib/public-site"
import { createClient } from "@/lib/supabase/server"
import { requireAdmin } from "@/lib/auth"
import { getStudioId } from "@/lib/studio-context"
import { getStudioStripeAccount } from "@/lib/stripe/account"
import {
  createStripeProduct,
  createStripePrice,
  updateStripeProduct,
  archiveStripePrice,
  archiveStripeProduct,
} from "@/lib/stripe/products"

/**
 * Returns { error } rather than throwing — Next.js strips thrown error messages
 * in production, so a duplicate-name collision would otherwise reach the admin
 * as an opaque digest instead of something they can act on.
 */
export async function createClass(
  formData: FormData
): Promise<{ error: string } | undefined> {
  await requireAdmin()
  const studioId = await getStudioId()
  const supabase = await createClient()

  const name = formData.get("name") as string
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
  const description = (formData.get("description") as string) ?? ""
  const duration_mins = parseInt(formData.get("duration_mins") as string)
  const price_pence = Math.round(parseFloat(formData.get("price") as string) * 100)
  const capacity = parseInt(formData.get("capacity") as string) || 10

  const { data: cls, error } = await supabase
    .from("classes")
    .insert({
      studio_id: studioId,
      name,
      slug,
      description,
      duration_mins,
      price_pence,
      capacity,
    })
    .select("id")
    .single()

  if (error) {
    // UNIQUE (studio_id, slug) — two names can slugify to the same value
    if (error.code === "23505") {
      return { error: `You already have a class named "${name}". Pick a different name.` }
    }
    return { error: error.message }
  }
  if (!cls) return { error: "Failed to create class" }

  // Sync to Stripe if connected
  const stripeAccountId = await getStudioStripeAccount()
  if (stripeAccountId) {
    try {
      const product = await createStripeProduct(
        name,
        { type: "drop_in_class", forma_id: cls.id },
        stripeAccountId,
      )
      const price = await createStripePrice(
        { productId: product.id, unitAmount: price_pence, currency: "gbp" },
        stripeAccountId,
      )
      await supabase
        .from("classes")
        .update({ stripe_product_id: product.id, stripe_price_id: price.id })
        .eq("id", cls.id)
    } catch (e) {
      console.error("Failed to sync class to Stripe:", e)
    }
  }

  await refreshPublicSite()
  revalidatePath("/dashboard/classes")
}

export async function updateClass(classId: string, formData: FormData) {
  return runAction(async () => {
    await requireAdmin()
    const studioId = await getStudioId()
    const supabase = await createClient()

    const name = formData.get("name") as string
    const description = (formData.get("description") as string) ?? ""
    const duration_mins = parseInt(formData.get("duration_mins") as string)
    const price_pence = Math.round(parseFloat(formData.get("price") as string) * 100)
    const capacity = parseInt(formData.get("capacity") as string) || 10

    // Fetch current class for Stripe sync
    const { data: current } = await supabase
      .from("classes")
      .select("price_pence, stripe_product_id, stripe_price_id")
      .eq("id", classId)
      .eq("studio_id", studioId)
      .single()

    const { error } = await supabase
      .from("classes")
      .update({ name, description, duration_mins, price_pence, capacity })
      .eq("id", classId)
      .eq("studio_id", studioId)

    if (error) throw new Error(error.message)

    // Sync to Stripe
    const stripeAccountId = await getStudioStripeAccount()
    if (stripeAccountId && current?.stripe_product_id) {
      try {
        await updateStripeProduct(
          current.stripe_product_id as string,
          { name, description },
          stripeAccountId,
        )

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
            .from("classes")
            .update({ stripe_price_id: newPrice.id })
            .eq("id", classId)
        }
      } catch (e) {
        console.error("Failed to sync class update to Stripe:", e)
      }
    }

    await refreshPublicSite()
    revalidatePath("/dashboard/classes")
  })
}

export async function deleteClass(classId: string) {
  return runAction(async () => {
    await requireAdmin()
    const studioId = await getStudioId()
    const supabase = await createClient()

    // Check for active schedule slots
    const { data: slots } = await supabase
      .from("schedule")
      .select("id")
      .eq("class_id", classId)
      .eq("is_active", true)
      .limit(1)

    if (slots && slots.length > 0) {
      throw new Error("Cannot delete a class with active schedule slots. Remove the slots first.")
    }

    // Bookings are the studio's attendance and sales record. Deleting a class
    // used to cascade through its retired slots and wipe them — 32 paid
    // drop-ins (Apr–Sep 2026) were lost that way. The database now refuses
    // (migration 19); say why here instead of surfacing a constraint error.
    const { data: retiredSlots } = await supabase
      .from("schedule")
      .select("id")
      .eq("class_id", classId)
      .eq("studio_id", studioId)
    const retiredIds = (retiredSlots ?? []).map((s) => s.id as string)

    if (retiredIds.length > 0) {
      const { count, error: countError } = await supabase
        .from("bookings")
        .select("id", { count: "exact", head: true })
        .in("schedule_id", retiredIds)
      // Never fall through to deleting slots without knowing the answer
      if (countError || count === null) throw new Error("Couldn't check this class's bookings. Please try again.")
      if (count > 0) {
        throw new Error(
          `This class has ${count} booking${count === 1 ? "" : "s"} on record, so it can't be deleted — they're part of your attendance and sales history. It's already off the timetable, so members can't book it.`,
        )
      }

      // Retired slots with no bookings: clear them so the class can go.
      const { error: slotsError } = await supabase
        .from("schedule")
        .delete()
        .in("id", retiredIds)
        .eq("studio_id", studioId)
      if (slotsError) throw new Error(slotsError.message)
    }

    // Fetch Stripe IDs before deleting
    const { data: cls } = await supabase
      .from("classes")
      .select("stripe_product_id, stripe_price_id")
      .eq("id", classId)
      .eq("studio_id", studioId)
      .single()

    const { error } = await supabase
      .from("classes")
      .delete()
      .eq("id", classId)
      .eq("studio_id", studioId)

    if (error) throw new Error(error.message)

    // Archive in Stripe
    const stripeAccountId = await getStudioStripeAccount()
    if (stripeAccountId && cls?.stripe_product_id) {
      try {
        if (cls.stripe_price_id) {
          await archiveStripePrice(cls.stripe_price_id as string, stripeAccountId)
        }
        await archiveStripeProduct(cls.stripe_product_id as string, stripeAccountId)
      } catch (e) {
        console.error("Failed to archive class in Stripe:", e)
      }
    }

    await refreshPublicSite()
    revalidatePath("/dashboard/classes")
  })
}
