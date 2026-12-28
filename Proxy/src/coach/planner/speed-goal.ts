import { validTimeZone } from "../local-time";
import type { CoachRequest, PlannedSession, RunningRequest, SpeedBlock, SpeedFocus, TimeGoal } from "./types";

/**
 * Races of 10 km or shorter. An ultra season gives running the lead only in
 * the last weeks; a fast 5K is won over many months, so running leads the
 * whole way and general preparation is split into 12-week blocks, each ending
 * with a timed 5K. While the athlete's 5K time is an estimate, the base weeks
 * end with one too: threshold and speed work need a measured pace. The blocks
 * count from the plan block start, so "Start a new plan" begins with the
 * aerobic base again.
 */
export const SPEED_GOAL = {
  maxDistanceKm: 10,
  weeksInBlock: 12,
  /** Last week of the block with each focus. */
  focusUntilWeek: { aerobic_base: 4, threshold: 8, speed: 11, test: 12 },
  /** The early test of an athlete without a measured time; the second week is spare. */
  firstTestWeeks: [4, 5] as readonly number[],
  /** A test this recent is this block's test. */
  testRepeatDays: 21,
  /** A timed result sets interval pace for 12 weeks. */
  measuredForDays: 84
} as const;

/** The title every timed 5K carries: the app asks for the elapsed time on it. */
export const TEST_TITLE = "5K test";
/** The title of the run in its place while 5 km is too far. */
const SHORT_TEST_TITLE = "3K time trial";
/** What the app shows as its target. */
export const TEST_EFFORT = "Best effort";

/** The shortest test run: 5 km timed, with a real warm-up and cool-down. */
export const TEST_MIN_KM = 7;
/** The usual one: 2 km of warm-up and 1 km of cool-down. */
export const TEST_KM = 8;

export function isTestRun(session: { title?: string }): boolean {
  return hasTitle(session, TEST_TITLE);
}

/** A timed 5K, or the shorter time trial in its place. */
export function isTimedRun(session: { title?: string }): boolean {
  return isTestRun(session) || hasTitle(session, SHORT_TEST_TITLE);
}

function hasTitle({ title }: { title?: string }, wanted: string): boolean {
  return typeof title === "string" && title.toLowerCase().includes(wanted.toLowerCase());
}

const DAY_MS = 24 * 60 * 60 * 1000;

const FOCUS_TEXT: Record<SpeedFocus, string> = {
  aerobic_base: "aerobic base: repeatable easy running with strides and short hills",
  threshold: "threshold: controlled, comfortably hard repeats",
  speed: "speed: short repeats at 5K effort and faster",
  test: "test week: easy running around a timed 5K"
};

export function isSpeedGoal(distanceKm: number): boolean {
  return Number.isFinite(distanceKm) && distanceKm > 0 && distanceKm <= SPEED_GOAL.maxDistanceKm;
}

/** The block week of `day`, and which day of that week it is (0-6); null without a readable plan block start. */
export function speedFocusAt(
  blockStartedAt: string | undefined,
  day: string
): (Pick<SpeedBlock, "focus" | "block" | "weekOfBlock"> & { dayOfWeek: number }) | null {
  const start = Date.parse(blockStartedAt ?? "");
  const at = Date.parse(day);
  if (!Number.isFinite(start) || !Number.isFinite(at)) return null;
  const days = Math.max(0, Math.round((at - start) / DAY_MS));
  const week = Math.floor(days / 7);
  const weekOfBlock = (week % SPEED_GOAL.weeksInBlock) + 1;
  const until = SPEED_GOAL.focusUntilWeek;
  const focus: SpeedFocus = weekOfBlock <= until.aerobic_base ? "aerobic_base"
    : weekOfBlock <= until.threshold ? "threshold"
      : weekOfBlock <= until.speed ? "speed" : "test";
  return { focus, block: Math.floor(week / SPEED_GOAL.weeksInBlock) + 1, weekOfBlock, dayOfWeek: days % 7 };
}

/**
 * Whether the test is done or set for today comes from the sessions the app
 * sent, also when a newer plan waits on the server: until the app is opened,
 * its own plan is the one the athlete runs.
 */
export function computeSpeedBlock(
  request: Pick<CoachRequest, "planBlockStartedAt" | "weekStart" | "plannedSessions" | "timeZone"> & {
    running?: Pick<RunningRequest, "raceGoal"> & Partial<Pick<RunningRequest, "runningDays" | "runningDayOffsets" | "longRunDayOffset">>;
  }
): SpeedBlock | null {
  const at = speedFocusAt(request.planBlockStartedAt, request.weekStart);
  if (!at) return null;
  const { dayOfWeek, ...week } = at;
  const { weeksInBlock, firstTestWeeks, focusUntilWeek } = SPEED_GOAL;
  const testedDaysAgo = daysSinceTest(request.plannedSessions, request.weekStart);
  const measured = request.running !== undefined && isMeasured(request.running.raceGoal, request.weekStart);
  const testWeeks = [...(measured || testedDaysAgo !== null ? [] : firstTestWeeks), focusUntilWeek.test];
  const inTestWeek = testWeeks.includes(week.weekOfBlock);
  // The plan covers offsets 1-6. The test is due from the night its long-run
  // day comes into reach: known that early, the days before it stay easy.
  const { runningDays = [], runningDayOffsets = [], longRunDayOffset = 0 } = request.running ?? {};
  const testOffsets = testedDaysAgo !== null ? [] : [1, 2, 3, 4, 5, 6].filter((offset) =>
    (runningDays.length === 0 || runningDayOffsets.includes(offset)) &&
    testWeeks.includes(((week.weekOfBlock - 1 + Math.floor((dayOfWeek + offset) / 7)) % weeksInBlock) + 1));
  const testDue = testOffsets.length > 0 && (inTestWeek || testOffsets.includes(longRunDayOffset));
  const testedThisWeek = testedDaysAgo !== null && (week.focus === "test" || testedDaysAgo <= dayOfWeek);
  const nextTestWeek = testDue && inTestWeek ? undefined : testWeeks.find((candidate) => candidate > week.weekOfBlock);
  return {
    ...week,
    weeksInBlock,
    testDue,
    ...(testDue ? { testFromDayOffset: testOffsets[0] } : {}),
    testedThisWeek,
    reason: [
      `Week ${week.weekOfBlock} of ${weeksInBlock} in training block ${week.block}, ${FOCUS_TEXT[week.focus]}.`,
      testDue && inTestWeek && week.focus !== "test" ? "The current 5K time is an estimate, so this week has a timed 5K." : "",
      testedThisWeek ? "The timed 5K is done or set for today, so the rest of the week is easy." : "",
      nextTestWeek ? `The next timed 5K comes in week ${nextTestWeek}, which starts on ${dateAfter(request, (nextTestWeek - week.weekOfBlock) * 7 - dayOfWeek)}.` : ""
    ].filter(Boolean).join(" ")
  };
}

/** "14 January": the athlete's calendar date `days` after weekStart, read at noon so that a clock change cannot shift it. */
function dateAfter(request: Pick<CoachRequest, "weekStart" | "timeZone">, days: number): string {
  const timeZone = validTimeZone(request.timeZone) ?? "UTC";
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone }).format(Date.parse(request.weekStart) + (days + 0.5) * DAY_MS);
}

export function speedFocusText(focus: SpeedFocus): string {
  return FOCUS_TEXT[focus].split(":")[0];
}

/** Days since this block's test, 0 when it is set for today; null when it was not run in the last weeks. */
export function daysSinceTest(sessions: PlannedSession[], weekStart: string): number | null {
  const today = Date.parse(weekStart);
  const days = sessions.filter(isTimedRun).flatMap((session) => {
    const ago = Math.round((today - Date.parse(session.scheduledDate)) / DAY_MS);
    const counts = ago === 0
      ? session.status !== "missed" && session.status !== "deload"
      : ago > 0 && ago <= SPEED_GOAL.testRepeatDays && (session.status === "completed" || session.status === "partial");
    return counts ? [ago] : [];
  });
  return days.length > 0 ? Math.min(...days) : null;
}

/** The time goal in paces; undefined without a goal time. Unreadable client values count as absent. */
export function timeGoalOf(race: RunningRequest["raceGoal"], weekStart: string): TimeGoal | undefined {
  const goal = positive(race.goalSeconds);
  const distance = positive(race.distanceKm);
  if (goal === null || distance === null) return undefined;
  const current = positive(race.currentSeconds);
  return {
    goalTime: clock(goal),
    goalPacePerKm: clock(goal / distance),
    currentTime: current === null ? null : clock(current),
    currentPacePerKm: current === null ? null : clock(current / distance),
    currentIsMeasured: isMeasured(race, weekStart),
    secondsToGain: current === null ? null : Math.max(0, Math.round(current - goal))
  };
}

/** The current time is a recent result, not an estimate. */
function isMeasured(race: RunningRequest["raceGoal"], weekStart: string): boolean {
  const age = Math.round((Date.parse(weekStart) - Date.parse(race.currentMeasuredAt ?? "")) / DAY_MS);
  return positive(race.currentSeconds) !== null && Number.isFinite(age) && age >= -1 && age <= SPEED_GOAL.measuredForDays;
}

function positive(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

/** "17:30", "1:02:05". */
function clock(seconds: number): string {
  const total = Math.round(seconds);
  const pad = (value: number) => String(value).padStart(2, "0");
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(total % 60)}` : `${minutes}:${pad(total % 60)}`;
}
