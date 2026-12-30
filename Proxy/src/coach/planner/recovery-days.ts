import { dayOfMidnight, dayText, PLAN_WEEK_OFFSET, PLANNED_OFFSETS } from "./training-weeks";
import type { CoachContext, RecoveryWeek } from "./types";

/**
 * A planned recovery week as a plan meets it. The plan holds the six days
 * after today and most nights touches two training weeks; each day follows the
 * rules of its own week. What concerns the plan as a whole (its summary, its
 * floors, whether targets may rise) follows the week the plan belongs to.
 */
export type RecoveryDays = {
  reason: string;
  /** The planned offsets (1-6) inside the recovery week. */
  dayOffsets: number[];
  /** The plan belongs to the recovery week. */
  leads: boolean;
  /** Today is in it as well, so today's locked session is part of it. */
  holdsToday: boolean;
  /** "11 January", for a recovery week that is still to come. */
  startsOn: string | null;
  /** Null in a hand-built context that only says the week is due. */
  limits: RecoveryWeek | null;
};

/** The recovery weeks with planned days in them, the earliest first; two when this one was trained through and the next one is light as well. */
export function recoveryDays(context: CoachContext): RecoveryDays[] {
  const { periodization } = context;
  if (!periodization) return [];
  const { recoveryWeeks, recoveryWeekDue, recoveryWeekReason } = periodization;
  const weeks: Array<RecoveryWeek | null> = recoveryWeeks.length === 0 && recoveryWeekDue ? [null] : recoveryWeeks;
  return weeks.map((limits) => {
    const dayOffsets = limits?.dayOffsets ?? [...PLANNED_OFFSETS];
    const holdsToday = !limits || Date.parse(limits.startsAt) <= Date.parse(context.profile.weekStart);
    const monday = limits && !holdsToday ? dayOfMidnight(limits.startsAt) : null;
    return {
      reason: limits?.reason ?? recoveryWeekReason,
      dayOffsets,
      leads: dayOffsets.includes(PLAN_WEEK_OFFSET),
      holdsToday,
      startsOn: monday && dayText(monday),
      limits
    };
  }).filter((week) => week.dayOffsets.length > 0);
}

/** The seven days from today are all in it, so one weekly cap covers today's run and the whole plan. */
export function fillsPlan(days: Pick<RecoveryDays, "dayOffsets" | "holdsToday">): boolean {
  return days.holdsToday && days.dayOffsets.length === PLANNED_OFFSETS.length;
}
