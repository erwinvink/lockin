import { validTimeZone } from "../local-time";
import { dayOfInstant, PLANNED_OFFSETS, planWeekOf, trainingWeekAt } from "./training-weeks";
import type { CoachRequest, PlannedSession, RunningRequest, SpeedBlock, SpeedFocus, TimeGoal } from "./types";

/**
 * Races of 10 km or shorter. An ultra season gives running the lead only in
 * the last weeks; a fast 5K is won over many months, so running leads the
 * whole way and general preparation is split into 12-week blocks, each ending
 * with a timed 5K. While the athlete's 5K time is an estimate, the base weeks
 * end with one too: threshold and speed work need a measured pace. The blocks
 * count in training weeks from the plan block start (training-weeks.ts), so
 * "Start a new plan" begins with the aerobic base again.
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

/** What a plan made on `day` works on: the training week it belongs to; null without a readable plan block start. */
export function speedFocusAt(request: Pick<CoachRequest, "planBlockStartedAt" | "timeZone">, day: string): SpeedWeek | null {
  const at = trainingWeekAt(request, day);
  return at ? speedWeek(planWeekOf(at)) : null;
}

type SpeedWeek = Pick<SpeedBlock, "focus" | "block" | "weekOfBlock">;

/** What a training week of the plan (from 1) works on. */
export function speedWeek(week: number): SpeedWeek {
  const weekOfBlock = ((week - 1) % SPEED_GOAL.weeksInBlock) + 1;
  const until = SPEED_GOAL.focusUntilWeek;
  const focus: SpeedFocus = weekOfBlock <= until.aerobic_base ? "aerobic_base"
    : weekOfBlock <= until.threshold ? "threshold"
      : weekOfBlock <= until.speed ? "speed" : "test";
  return { focus, block: Math.floor((week - 1) / SPEED_GOAL.weeksInBlock) + 1, weekOfBlock };
}

type SpeedRequest = Pick<CoachRequest, "planBlockStartedAt" | "weekStart" | "plannedSessions" | "timeZone"> & {
  running?: Pick<RunningRequest, "raceGoal"> & Partial<Pick<RunningRequest, "runningDays" | "runningDayOffsets" | "longRunDayOffset">>;
};

/**
 * Whether the test is done or set for today comes from the sessions the app
 * sent, also when a newer plan waits on the server: until the app is opened,
 * its own plan is the one the athlete runs.
 */
export function computeSpeedBlock(request: SpeedRequest): SpeedBlock | null {
  const calendar = testCalendar(request);
  if (!calendar) return null;
  const { today, testWeeks, testOffsets, inTestWeek, testDue, testedThisWeek } = calendar;
  const { weeksInBlock } = SPEED_GOAL;
  // The focus is that of the week the plan belongs to; the timed 5K follows the calendar.
  const week = speedWeek(planWeekOf(today));
  const thisWeek = speedWeek(today.week);
  const isAhead = planWeekOf(today) !== today.week;
  const nextTestWeek = testDue && inTestWeek ? undefined : testWeeks.find((candidate) => candidate > thisWeek.weekOfBlock);
  const startOf = (weekOfBlock: number) => dateAfter(request, (weekOfBlock - thisWeek.weekOfBlock) * 7 - today.dayOfWeek);
  return {
    ...week,
    weeksInBlock,
    testDue,
    ...(testDue ? { testFromDayOffset: testOffsets[0] } : {}),
    testedThisWeek,
    reason: [
      `Week ${week.weekOfBlock} of ${weeksInBlock} in training block ${week.block}${isAhead ? ` (from ${dateAfter(request, 7 - today.dayOfWeek)})` : ""}, ${FOCUS_TEXT[week.focus]}.`,
      testDue && inTestWeek && thisWeek.focus !== "test" ? "The current 5K time is an estimate, so this week has a timed 5K." : "",
      testedThisWeek ? "The timed 5K is done or set for today: the rest of this training week is easy, and so are the two days after the test." : "",
      nextTestWeek ? `The next timed 5K comes in week ${nextTestWeek}, which starts on ${startOf(nextTestWeek)}.` : ""
    ].filter(Boolean).join(" ")
  };
}

/** The training weeks around a plan that hold a timed 5K: done, set for today or still to come. */
export type TestWeeks = {
  thisWeek: boolean;
  nextWeek: boolean;
  /** Next week's test lies after the planned days, which leave room for it. */
  beyondPlan: boolean;
};

export function testWeeksAround(request: SpeedRequest): TestWeeks {
  const calendar = testCalendar(request);
  if (!calendar) return { thisWeek: false, nextWeek: false, beyondPlan: false };
  const { today, testedDaysAgo, inTestWeek, isTestWeek, testDue, testedThisWeek } = calendar;
  const plannedThisWeek = request.plannedSessions.some((session) =>
    isTimedRun(session) && session.status === "planned" && trainingWeekAt(request, session.scheduledDate)?.week === today.week && Date.parse(session.scheduledDate) >= Date.parse(request.weekStart));
  const nextWeek = testedDaysAgo === null && !plannedThisWeek && isTestWeek(today.week + 1);
  return { thisWeek: testedThisWeek || (testDue && inTestWeek), nextWeek, beyondPlan: nextWeek && !testDue };
}

/** Where the plan stands between the timed 5Ks. */
function testCalendar(request: SpeedRequest) {
  const today = trainingWeekAt(request, request.weekStart);
  if (!today) return null;
  const { firstTestWeeks, focusUntilWeek } = SPEED_GOAL;
  const testedDaysAgo = daysSinceTest(request.plannedSessions, request.weekStart);
  const measured = request.running !== undefined && isMeasured(request.running.raceGoal, request.weekStart);
  const testWeeks = [...(measured || testedDaysAgo !== null ? [] : firstTestWeeks), focusUntilWeek.test];
  const isTestWeek = (week: number) => testWeeks.includes(speedWeek(week).weekOfBlock);
  const inTestWeek = isTestWeek(today.week);
  // The plan covers offsets 1-6. The test is due from the night its long-run
  // day comes into reach: known that early, the days before it stay easy.
  const { runningDays = [], runningDayOffsets = [], longRunDayOffset = 0 } = request.running ?? {};
  const testOffsets = testedDaysAgo !== null ? [] : PLANNED_OFFSETS.filter((offset) =>
    (runningDays.length === 0 || runningDayOffsets.includes(offset)) && isTestWeek(today.week + Math.floor((today.dayOfWeek + offset) / 7)));
  const testDue = testOffsets.length > 0 && (inTestWeek || testOffsets.includes(longRunDayOffset));
  const testedThisWeek = testedDaysAgo !== null && (speedWeek(today.week).focus === "test" || testedDaysAgo <= today.dayOfWeek);
  return { today, testedDaysAgo, testWeeks, isTestWeek, inTestWeek, testOffsets, testDue, testedThisWeek };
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
export function timeGoalOf(race: RunningRequest["raceGoal"], weekStart: string, timeZone?: string): TimeGoal | undefined {
  const goal = positive(race.goalSeconds);
  const distance = positive(race.distanceKm);
  if (goal === null || distance === null) return undefined;
  const current = positive(race.currentSeconds);
  const timed5Ks = (race.timed5Ks ?? [])
    .filter((run) => positive(run.seconds) !== null && Number.isFinite(Date.parse(run.date)))
    .sort((a, b) => Date.parse(a.date) - Date.parse(b.date))
    .map((run) => ({ day: dayOfInstant(run.date, timeZone)!, time: clock(run.seconds) }));
  return {
    goalTime: clock(goal),
    goalPacePerKm: clock(goal / distance),
    currentTime: current === null ? null : clock(current),
    currentPacePerKm: current === null ? null : clock(current / distance),
    currentIsMeasured: isMeasured(race, weekStart),
    secondsToGain: current === null ? null : Math.max(0, Math.round(current - goal)),
    ...(timed5Ks.length > 0 ? { timed5Ks } : {})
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
export function clock(seconds: number): string {
  const total = Math.round(seconds);
  const pad = (value: number) => String(value).padStart(2, "0");
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(total % 60)}` : `${minutes}:${pad(total % 60)}`;
}
