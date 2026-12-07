"use client"

import { WeekCalendar } from "./week-calendar"
import { BookingAutoRefresh } from "./booking-auto-refresh"
import type { WeekSlot, StudioHoliday, TimetableEvent } from "@/lib/types"

interface ClassOption {
  id: string
  name: string
  slug: string
  price_pence: number
  capacity: number
  duration_mins: number
}

interface InstructorOption {
  id: string
  name: string
}

interface TimetableShellProps {
  slots: WeekSlot[]
  holidays: StudioHoliday[]
  weekStart: string
  weekEnd: string
  events: TimetableEvent[]
  classes: ClassOption[]
  instructors: InstructorOption[]
  isCurrentWeek: boolean
  studioId: string
}

export function TimetableShell({
  slots,
  holidays,
  weekStart,
  weekEnd,
  events,
  classes,
  instructors,
  isCurrentWeek,
  studioId,
}: TimetableShellProps) {
  return (
    <>
      <WeekCalendar
        slots={slots}
        holidays={holidays}
        weekStart={weekStart}
        weekEnd={weekEnd}
        events={events}
        classes={classes}
        instructors={instructors}
        isCurrentWeek={isCurrentWeek}
      />
      <BookingAutoRefresh studioId={studioId} />
    </>
  )
}
