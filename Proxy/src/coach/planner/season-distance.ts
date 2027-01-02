import { NORMAL_READINESS_STATES } from "./readiness-state";
import type { SeasonFrameWeek } from "./season-frame";
import { isSpeedGoal } from "./speed-goal";
import type { DayKey } from "./training-weeks";
import type { CoachContext, RunningRequest } from "./types";

/**
 * How much running a goal usually takes, the least an outline does with it,
 * and what may keep it lower. The season coach chooses the distance, but not
 * what it is measured against: a coach that may name its own target can always
 * defend a line that stands still.
 */

/**
 * What most runners at this 5 km time run in a normal week. No study shows one
 * representative group: these rows sum up training studies, race data and
 * published plans of runners at each level. Change a row only for a better source.
 */
export const USUAL_WEEK_KM = [
  { fiveKSeconds: 15 * 60 + 30, low: 60, high: 100 },
  { fiveKSeconds: 17 * 60 + 30, low: 45, high: 70 },
  { fiveKSeconds: 20 * 60, low: 35, high: 55 },
  { fiveKSeconds: 22 * 60 + 30, low: 28, high: 45 },
  { fiveKSeconds: 25 * 60, low: 22, high: 38 },
  { fiveKSeconds: 30 * 60, low: 15, high: 28 }
] as const;

export const DISTANCE_LIMITS = {
  /** For a goal without a time, or a longer race: below this, more easy running is the biggest gain. */
  generalWeekKm: 30,
  /** In half a year at least this share of the way from the start to the usual distance. */
  leastShareOfGap: 0.5,
  /** Who runs more than usual already keeps at least this share of it. */
  keptShare: 0.8,
  /** A complaint holds back the cycle it is in, and the next one for when that cycle was nearly over. */
  blocksHeldBack: 2,
  /** Time over a distance grows with this power of it (Riegel). */
  timePower: 1.06
} as const;

export type UsualWeek = { low: number; high: number };

/** The usual week of the athlete's goal, or null when its time or distance says nothing about it. */
export function usualWeekKm(race: RunningRequest["raceGoal"] | undefined): UsualWeek | null {
  const goal = race?.goalSeconds;
  if (!race || !isSpeedGoal(race.distanceKm) || typeof goal !== "number" || !Number.isFinite(goal) || goal <= 0) return null;
  const fiveK = goal * (5 / race.distanceKm) ** DISTANCE_LIMITS.timePower;
  const slower = USUAL_WEEK_KM.findIndex((row) => row.fiveKSeconds >= fiveK);
  if (slower <= 0) {
    const { low, high } = slower === 0 ? USUAL_WEEK_KM[0] : USUAL_WEEK_KM.at(-1)!;
    return { low, high };
  }
  const [from, to] = [USUAL_WEEK_KM[slower - 1], USUAL_WEEK_KM[slower]];
  const share = (fiveK - from.fiveKSeconds) / (to.fiveKSeconds - from.fiveKSeconds);
  const between = (a: number, b: number) => Math.round(a + share * (b - a));
  return { low: between(from.low, to.low), high: between(from.high, to.high) };
}

/**
 * The least the biggest week of every block should hold: a straight line from
 * the start, rising with every normal week, that ends halfway to the usual
 * distance. Who runs that much already keeps at least the usual distance and
 * most of their own. Null once the race is over.
 */
export function leastLine(input: {
  /** The blocks the season coach decides about. */
  blocks: SeasonFrameWeek[][];
  startKm: number;
  usualLowKm: number;
  /** The most the free running days can hold. */
  daysHoldKm: number;
  raceDay?: DayKey | null;
}): Array<number | null> {
  const { blocks, startKm, raceDay } = input;
  const enough = Math.min(Math.max(input.usualLowKm, DISTANCE_LIMITS.keptShare * startKm), input.daysHoldKm);
  const from = Math.min(startKm, enough);
  const normalWeeks = (weeks: SeasonFrameWeek[]) => weeks.filter((week) => week.kind === "loading").length;
  const all = blocks.reduce((sum, weeks) => sum + normalWeeks(weeks), 0);
  let passed = 0;
  return blocks.map((weeks) => {
    passed += normalWeeks(weeks);
    if (raceDay && weeks[0].monday > raceDay) return null;
    return Math.floor(from + DISTANCE_LIMITS.leastShareOfGap * (enough - from) * (passed / all) + 1e-6);
  });
}

const BODY_FLAGS: ReadonlySet<string> = new Set([
  "recent_pain_level_4_or_higher", "recent_how_you_felt_very_weak", "last_full_month_pain_flag", "last_full_month_how_you_felt_very_weak"
]);
/** The app adds this to the athlete's own note. It says nothing about the body. */
const SESSION_CAP = /Keep each strength session within \d+ minutes\./;

const bodySaysSo = ({ readiness }: CoachContext) =>
  !NORMAL_READINESS_STATES.has(readiness.state) || readiness.riskFlags.some((flag) => BODY_FLAGS.has(flag));
const hasOwnNote = ({ profile }: CoachContext) => profile.profileNotes.replace(SESSION_CAP, "").trim() !== "";

/**
 * Something in tonight's data that can be a reason to keep the distance under
 * the least line: pain, poor recovery or a note of the athlete about it.
 * Caution alone is none.
 */
export function mayHoldBack(context: CoachContext): boolean {
  return bodySaysSo(context) || hasOwnNote(context);
}

/**
 * What can hold the distance back. The coach chooses from these: what it only
 * wants to prevent is "none", and only what the athlete's own note says will
 * last is a lasting limit.
 */
export const COMPLAINTS = ["none", "pain_or_injury", "illness", "poor_recovery", "lasting_limit"] as const;
type Complaint = (typeof COMPLAINTS)[number];
export type HeldBackBy = { complaint: Complaint; text: string };

/**
 * The coach's reason to stay under the least line, when it is one: a complaint
 * that is there, and something in tonight's data that can hold it. The words
 * of the reason decide nothing. "To avoid an injury" and "to avoid making your
 * calf worse" look the same to code, in any language.
 */
export function heldBack(reason: HeldBackBy | null | undefined, context: CoachContext, dataHoldsOne = mayHoldBack(context)): string | undefined {
  const isComplaint = reason?.complaint !== "none" && COMPLAINTS.some((complaint) => complaint === reason?.complaint);
  const isThere = reason?.complaint === "lasting_limit" ? hasOwnNote(context) : dataHoldsOne;
  return (isComplaint && isThere && reason?.text?.trim()) || undefined;
}

/** In how many blocks the distance may stay low and the hard running may wait. */
export const blocksHeldBackBy = (complaint: Complaint) =>
  complaint === "none" ? 0 : complaint === "lasting_limit" ? Number.POSITIVE_INFINITY : DISTANCE_LIMITS.blocksHeldBack;

/**
 * The least line beside a complaint. It climbs on from where the first block
 * was left, as fast as it always does: the coach chooses the complaint, so one
 * wrong choice must not keep half a year flat. A complaint that stays is
 * looked at again every two weeks (season-review.ts).
 */
export function leastLineWith(complaint: Complaint, line: Array<number | null>, firstBlockKm: number): Array<number | null> {
  const free = blocksHeldBackBy(complaint);
  return line.map((km, index) => (km === null || index < free ? null : Math.min(km, firstBlockKm + km - (line[0] ?? km))));
}
