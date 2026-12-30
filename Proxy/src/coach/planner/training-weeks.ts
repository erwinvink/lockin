import { localDateParts, validTimeZone, zonedDateTimeToUTC } from "../local-time";
import type { CoachRequest } from "./types";

/**
 * Training weeks and calendar days. A training week is a calendar week, Monday
 * to Sunday, so an easier week, the season outline and the weeks in the app are
 * the same weeks. Week 1 starts on the Monday nearest to the day the plan
 * started: at most three days before it, or three days after.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const NOON_MS = DAY_MS / 2;

/** A day of the athlete's calendar: "2026-12-28". */
export type DayKey = string;

type PlanStart = Pick<CoachRequest, "planBlockStartedAt" | "timeZone">;

/** In the order of weekdayOf: 0 is Monday. */
export const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;

/** The day offsets a plan may use: the six days after today, which is locked. */
export const PLANNED_OFFSETS: readonly number[] = [1, 2, 3, 4, 5, 6];

/** A plan belongs to the training week of its third day: that week holds at least half of it. */
export const PLAN_WEEK_OFFSET = 3;

type WeekDay = { week: number; dayOfWeek: number };

/** The training week that a plan made on this day belongs to: from Friday on the next one. */
export function planWeekOf({ week, dayOfWeek }: WeekDay): number {
  return dayOfWeek + PLAN_WEEK_OFFSET > 6 ? week + 1 : week;
}

/** The local midnight each training week starts on, or null without a readable plan start. Read from the calendar: a week in which the clocks change is an hour shorter or longer. */
export function trainingWeekStarts(request: PlanStart): ((week: number) => number) | null {
  const start = Date.parse(request.planBlockStartedAt ?? "");
  const day = dayOfMidnight(start, request.timeZone);
  if (day === null) return null;
  const weekday = weekdayOf(day);
  const firstMonday = weekday <= 3 ? -weekday : 7 - weekday;
  const zone = validTimeZone(request.timeZone);
  const known = new Map<number, number>();
  return (week) => {
    let at = known.get(week);
    if (at === undefined) {
      const days = firstMonday + (week - 1) * 7;
      at = zone ? midnightOf(addDays(day, days), zone) : start + days * DAY_MS;
      known.set(week, at);
    }
    return at;
  };
}

/** The first Monday of the plan's training weeks as a local midnight, or null without a readable plan start. */
export function trainingWeeksStart(request: PlanStart): number | null {
  return trainingWeekStarts(request)?.(1) ?? null;
}

/** The training week (from 1) that holds a local midnight, and its day in it (0 is Monday). The days before week 1 belong to it as days -3 to -1. */
export function trainingWeekAt(request: PlanStart, day: string | number): WeekDay | null {
  const start = trainingWeeksStart(request);
  const at = typeof day === "number" ? day : Date.parse(day);
  if (start === null || !Number.isFinite(at)) return null;
  // Whole days between two local midnights: rounding absorbs a clock change.
  const days = Math.round((at - start) / DAY_MS);
  return days < 0 ? { week: 1, dayOfWeek: days } : { week: Math.floor(days / 7) + 1, dayOfWeek: days % 7 };
}

/** The calendar day of a local midnight. Read at noon, so it also holds without a time zone and on a clock change. */
export function dayOfMidnight(midnight: string | number, timeZone?: string): DayKey | null {
  const at = typeof midnight === "number" ? midnight : Date.parse(midnight);
  return Number.isFinite(at) ? dayKey(new Date(at + NOON_MS), timeZone) : null;
}

/** The calendar day an instant falls on, such as the end of a run. */
export function dayOfInstant(instant: string, timeZone?: string): DayKey | null {
  const at = Date.parse(instant);
  return Number.isFinite(at) ? dayKey(new Date(at), timeZone) : null;
}

export function addDays(day: DayKey, days: number): DayKey {
  return new Date(Date.parse(day) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Whole days from one calendar day to another; negative when the second is earlier. */
export function daysFrom(from: DayKey, to: DayKey): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
}

/** "11 January". */
export function dayText(day: DayKey): string {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC" }).format(Date.parse(day));
}

/** The Monday of the week that holds this day. */
export function mondayOf(day: DayKey): DayKey {
  return addDays(day, -weekdayOf(day));
}

/** 0 is Monday, 6 is Sunday. */
export function weekdayOf(day: DayKey): number {
  return (new Date(Date.parse(day)).getUTCDay() + 6) % 7;
}

function midnightOf(day: DayKey, timeZone: string): number {
  const [year, month, date] = day.split("-").map(Number);
  return zonedDateTimeToUTC(year, month, date, 0, 0, timeZone).getTime();
}

function dayKey(date: Date, timeZone: string | undefined): DayKey {
  const { year, month, day } = localDateParts(date, validTimeZone(timeZone) ?? "UTC");
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
