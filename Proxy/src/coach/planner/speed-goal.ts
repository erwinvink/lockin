import type { CoachRequest, PlannedSession, RunningRequest, SpeedBlock, SpeedFocus, TimeGoal } from "./types";

/**
 * Races of 10 km or shorter. An ultra season gives running the lead only in
 * the last weeks; a fast 5K is won over many months, so running leads the
 * whole way and general preparation is split into 12-week blocks, each ending
 * with a timed 5K. The blocks count from the plan block start, so "Start a
 * new plan" begins with the aerobic base again.
 */
export const SPEED_GOAL = {
  maxDistanceKm: 10,
  weeksInBlock: 12,
  /** Last week of the block with each focus. */
  focusUntilWeek: { aerobic_base: 4, threshold: 8, speed: 11, test: 12 },
  /** A test this recent is this block's test. */
  testRepeatDays: 21,
  /** A timed result sets interval pace for 12 weeks. */
  measuredForDays: 84
} as const;

/** The title every timed 5K carries: the app asks for the elapsed time on it. */
export const TEST_TITLE = "5K test";

/** The shortest test run: 5 km timed, with a real warm-up and cool-down. */
export const TEST_MIN_KM = 7;

export function isTestRun(session: { title?: string }): boolean {
  return session.title?.toLowerCase().includes(TEST_TITLE.toLowerCase()) ?? false;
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

/** The block week of `day`; null without a readable plan block start. */
export function speedFocusAt(blockStartedAt: string | undefined, day: string): Pick<SpeedBlock, "focus" | "block" | "weekOfBlock"> | null {
  const start = Date.parse(blockStartedAt ?? "");
  const at = Date.parse(day);
  if (!Number.isFinite(start) || !Number.isFinite(at)) return null;
  const week = Math.floor(Math.max(0, Math.round((at - start) / DAY_MS)) / 7);
  const weekOfBlock = (week % SPEED_GOAL.weeksInBlock) + 1;
  const until = SPEED_GOAL.focusUntilWeek;
  const focus: SpeedFocus = weekOfBlock <= until.aerobic_base ? "aerobic_base"
    : weekOfBlock <= until.threshold ? "threshold"
      : weekOfBlock <= until.speed ? "speed" : "test";
  return { focus, block: Math.floor(week / SPEED_GOAL.weeksInBlock) + 1, weekOfBlock };
}

export function computeSpeedBlock(
  request: Pick<CoachRequest, "planBlockStartedAt" | "weekStart" | "plannedSessions">
): SpeedBlock | null {
  const at = speedFocusAt(request.planBlockStartedAt, request.weekStart);
  if (!at) return null;
  const testDue = at.focus === "test" && !testedRecently(request.plannedSessions, request.weekStart);
  return {
    ...at,
    weeksInBlock: SPEED_GOAL.weeksInBlock,
    testDue,
    reason: `Week ${at.weekOfBlock} of ${SPEED_GOAL.weeksInBlock} in training block ${at.block}, ${FOCUS_TEXT[at.focus]}.${at.focus === "test" && !testDue ? " The timed 5K is done or set for today, so the rest of the week is easy." : ""}`
  };
}

export function speedFocusText(focus: SpeedFocus): string {
  return FOCUS_TEXT[focus].split(":")[0];
}

function testedRecently(sessions: PlannedSession[], weekStart: string): boolean {
  const today = Date.parse(weekStart);
  return sessions.some((session) => {
    if (!isTestRun(session)) return false;
    const days = Math.round((today - Date.parse(session.scheduledDate)) / DAY_MS);
    if (days === 0) return session.status !== "missed" && session.status !== "deload";
    return days > 0 && days <= SPEED_GOAL.testRepeatDays && (session.status === "completed" || session.status === "partial");
  });
}

/** The time goal in paces; undefined without a goal time. Unreadable client values count as absent. */
export function timeGoalOf(race: RunningRequest["raceGoal"], weekStart: string): TimeGoal | undefined {
  const goal = positive(race.goalSeconds);
  const distance = positive(race.distanceKm);
  if (goal === null || distance === null) return undefined;
  const current = positive(race.currentSeconds);
  const age = Math.round((Date.parse(weekStart) - Date.parse(race.currentMeasuredAt ?? "")) / DAY_MS);
  return {
    goalTime: clock(goal),
    goalPacePerKm: clock(goal / distance),
    currentTime: current === null ? null : clock(current),
    currentPacePerKm: current === null ? null : clock(current / distance),
    currentIsMeasured: current !== null && Number.isFinite(age) && age >= -1 && age <= SPEED_GOAL.measuredForDays,
    secondsToGain: current === null ? null : Math.max(0, Math.round(current - goal))
  };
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
