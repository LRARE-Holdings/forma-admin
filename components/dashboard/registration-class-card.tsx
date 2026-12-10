"use client"

import Link from "next/link"
import { QrCode } from "lucide-react"
import { ClassColorBar } from "@/components/shared/class-color-bar"
import { CapacityBadge } from "@/components/shared/capacity-badge"
import { AttendanceDropdown } from "@/components/shared/attendance-dropdown"
import { formatTime, getInitial } from "@/lib/utils"
import type { AttendanceStatus } from "@/lib/types"

interface AttendeeData {
  id: string
  full_name: string | null
  payment_method: string
  attendance_status: AttendanceStatus | null
}

interface RegistrationClassCardProps {
  scheduleId: string
  date: string
  className: string
  classSlug: string
  startTime: string
  endTime: string
  instructorName: string
  capacity: number
  attendees: AttendeeData[]
  isPast?: boolean
}

function paymentLabel(method: string) {
  switch (method) {
    case "pack_credit":
      return "Pack"
    case "membership":
      return "Membership"
    case "complimentary":
      return "Comp"
    case "birthday":
      return "Birthday"
    default:
      return "Drop-in"
  }
}

function paymentStyle(method: string) {
  switch (method) {
    case "pack_credit":
      return "bg-gold/15 text-gold"
    case "membership":
      return "bg-purple-100 text-purple-700"
    case "complimentary":
      return "bg-green-100 text-green-700"
    case "birthday":
      return "bg-pink-100 text-pink-700"
    default:
      return "bg-ember/12 text-ember"
  }
}

export function RegistrationClassCard({
  scheduleId,
  date,
  className,
  classSlug,
  startTime,
  endTime,
  instructorName,
  capacity,
  attendees,
  isPast,
}: RegistrationClassCardProps) {
  const booked = attendees.length

  return (
    <div className="overflow-hidden rounded-2xl border border-sand bg-white">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sand px-4 py-4 md:px-5">
        <div className="flex items-center gap-3">
          <ClassColorBar classSlug={classSlug} className="w-1 h-10" />
          <div>
            <h3 className="font-heading text-[1.05rem] font-semibold text-cocoa">
              {className}
            </h3>
            <p className="mt-0.5 text-[0.75rem] text-warm-grey">
              {formatTime(startTime)}&ndash;{formatTime(endTime)} &middot; {instructorName}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <Link
            href={`/dashboard/registration/${scheduleId}/${date}`}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-cocoa px-3.5 py-1.5 text-[0.8rem] font-semibold text-wheat hover:bg-gold hover:text-cocoa md:min-h-0 md:px-3 md:text-[0.75rem]"
          >
            <QrCode className="h-3.5 w-3.5" />
            Check in
          </Link>
          <CapacityBadge booked={booked} capacity={capacity} isPast={isPast} />
        </div>
      </div>

      {/* Attendee table */}
      {booked > 0 ? (
        <>
          <div className="flex items-center bg-cream px-4 py-2 text-[0.65rem] font-semibold uppercase tracking-[0.08em] text-warm-grey md:px-5">
            <span className="hidden w-7 md:inline">#</span>
            <span className="flex-1">Name</span>
            <span className="w-20 text-center">Payment</span>
            <span className="w-28 text-right">Attendance</span>
          </div>

          {attendees.map((att, i) => (
            <div
              key={att.id}
              className="flex items-center gap-2 border-b border-sand/40 px-4 py-2.5 text-[0.86rem] last:border-b-0 md:gap-0 md:px-5 md:text-[0.82rem]"
            >
              <span className="hidden w-7 text-[0.7rem] text-warm-grey md:inline">
                {i + 1}
              </span>
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-sand font-heading text-[0.7rem] font-semibold text-cocoa">
                  {getInitial(att.full_name)}
                </div>
                <span className="truncate font-medium text-cocoa">
                  {att.full_name ?? "Unknown"}
                </span>
              </div>
              <span className="w-20 text-center">
                <span
                  className={`inline-block rounded-full px-2 py-0.5 text-[0.62rem] font-semibold uppercase ${paymentStyle(att.payment_method)}`}
                >
                  {paymentLabel(att.payment_method)}
                </span>
              </span>
              <span className="w-28 text-right">
                <AttendanceDropdown
                  bookingId={att.id}
                  currentStatus={att.attendance_status}
                />
              </span>
            </div>
          ))}

          {/* Empty spots */}
          {Array.from({ length: capacity - booked }, (_, i) => (
            <div
              key={`empty-${i}`}
              className="flex items-center border-b border-sand/40 px-4 py-2.5 last:border-b-0 md:px-5"
            >
              <span className="hidden w-7 text-[0.7rem] text-warm-grey md:inline">
                {booked + i + 1}
              </span>
              <div className="flex flex-1 items-center gap-2.5">
                <div className="h-7 w-7 rounded-full border-[1.5px] border-dashed border-sand" />
                <span className="text-[0.78rem] italic text-sand">Open spot</span>
              </div>
            </div>
          ))}
        </>
      ) : (
        <div className="px-5 py-6 text-center text-[0.82rem] text-warm-grey">
          No bookings for this class.
        </div>
      )}
    </div>
  )
}
