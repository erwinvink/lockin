import { round1 } from "./numbers";
import { RUN_STEP_LIMITS } from "./run-steps";
import { maxHardRunsFor } from "./running-guardrails";
import { RUNNING_LIMITS } from "./running-limits";
import { isSpeedGoal } from "./speed-goal";
import type { CoachRequest } from "./types";

/**
 * The hard runs of an outline week: what kind, how many repetitions and how
 * long. The season coach plans how they grow through the half year; the
 * weekly running coach adds the pace, the jogs and the day. The long run is
 * no hard run here: it is easy running that lasts.
 */
export type HardRunEffort = "fast" | "hills" | "five_k" | "threshold" | "steady";

/** Every repetition is `meters` long, or `seconds`: the other one is 0. One block is one repeat. */
export type HardRun = { effort: HardRunEffort; repeats: number; meters: number; seconds: number };

export const HARD_RUN_LIMITS = {
  /**
   * The repetitions of a week together, as a share of its distance. With the
   * warm-up, the jogs and the cool-down that is a run about as long as the longest one.
   */
  weekShare: 0.2,
  /** What an easier week keeps of its hard run. */
  easierShare: 0.5,
  /** Timed work counts at the athlete's race pace; without one of 10 km or shorter, at this one. */
  ordinaryPaceSecPerKm: 330,
  /** An ordinary jog between two repetitions, for the length of the whole run. */
  jogMeters: 200,
  /** One block gets shorter in steps of this. */
  blockStep: { meters: 500, seconds: 60 }
} as const;

const EFFORT_TEXT: Record<HardRunEffort, string> = {
  fast: "fast", hills: "uphill", five_k: "at 5K effort", threshold: "at threshold effort", steady: "at a steady effort"
};
export const HARD_RUN_EFFORTS = Object.keys(EFFORT_TEXT) as HardRunEffort[];

/** Most hard runs of a week beside its long run: what the weekly plan allows, with at least one easy run left for a week of three or more. */
export function mostHardRuns(runsPerWeek: number): number {
  return Math.max(0, Math.min(runsPerWeek, maxHardRunsFor(runsPerWeek)) - 1);
}

export function isReadableHardRun(value: unknown): value is HardRun {
  if (typeof value !== "object" || value === null) return false;
  const { effort, repeats, meters, seconds } = value as Record<string, unknown>;
  const length = (amount: unknown): amount is number => Number.isInteger(amount) && (amount as number) >= 0;
  return HARD_RUN_EFFORTS.includes(effort as HardRunEffort) && Number.isInteger(repeats) && (repeats as number) > 0
    && length(meters) && length(seconds) && (meters > 0) !== (seconds > 0);
}

/** The pace that timed repetitions are counted at, in seconds per km. */
export function workPaceSecPerKm(request: CoachRequest): number {
  const race = request.running?.raceGoal;
  return race && isSpeedGoal(race.distanceKm) && race.currentSeconds && race.currentSeconds > 0
    ? Math.round(race.currentSeconds / race.distanceKm)
    : HARD_RUN_LIMITS.ordinaryPaceSecPerKm;
}

const metersOf = (run: HardRun, pace: number) => run.meters || (run.seconds / pace) * 1000;
const metersTogether = (runs: HardRun[], pace: number) => runs.reduce((sum, run) => sum + run.repeats * metersOf(run, pace), 0);

/** The repetitions together, without the easy running around them. */
export function hardKm(runs: HardRun[], pace: number): number {
  return round1(metersTogether(runs, pace) / 1000);
}

/** The shortest run that holds it: its repetitions, a jog between them, and the least easy running around them. No run is shorter than an easy one. */
export function hardRunKm(run: HardRun, pace: number): number {
  const { firstEasyMeters, lastEasyMeters } = RUN_STEP_LIMITS;
  return Math.max(RUNNING_LIMITS.easyRunMinimumKm, (metersTogether([run], pace) + (run.repeats - 1) * HARD_RUN_LIMITS.jogMeters + firstEasyMeters + lastEasyMeters) / 1000);
}

/**
 * Whether a later week has more hard running than an earlier one: more of it
 * together, or longer repetitions. Null when they do not compare: a kilometre
 * uphill is not a kilometre at threshold. The first run of a week is the main one.
 */
export function hardRunsGrow(before: HardRun[], after: HardRun[], pace: number): boolean | null {
  const [was, is] = [before[0], after[0]];
  if (!was || was.effort !== is?.effort) return null;
  return metersTogether(after, pace) > metersTogether(before, pace) || metersOf(is, pace) > metersOf(was, pace);
}

/** The hard runs that a week of this size carries: the last ones go first, then repetitions, and the last repetition gets shorter before the week is without. */
export function fitHardRuns(runs: HardRun[], week: { weekKm: number; runsPerWeek: number; pace: number }): HardRun[] {
  let left = HARD_RUN_LIMITS.weekShare * week.weekKm * 1000;
  return runs.slice(0, mostHardRuns(week.runsPerWeek)).flatMap((run, index) => {
    const each = metersOf(run, week.pace);
    const whole = Math.min(run.repeats, Math.floor(left / each + 1e-6));
    if (whole < 1 && run.repeats > 1 && index > 0) return [];
    const fitting = whole >= 1 ? { ...run, repeats: whole } : shortened({ ...run, repeats: 1 }, left / each);
    if (!fitting) return [];
    left -= fitting.repeats * metersOf(fitting, week.pace);
    return [fitting];
  });
}

/** An easier week keeps one hard run, of the same kind with about half the work: the legs keep the feeling and get their rest. */
export function easierHardRuns(runs: HardRun[]): HardRun[] {
  const [first] = runs;
  if (!first) return [];
  const { easierShare } = HARD_RUN_LIMITS;
  return first.repeats > 1 ? [{ ...first, repeats: Math.ceil(first.repeats * easierShare) }] : [shortened(first, easierShare) ?? first];
}

/** One block at `share` of its length, in round numbers; null when nothing is left of it. */
function shortened(run: HardRun, share: number): HardRun | null {
  if (share >= 1) return run;
  const { meters, seconds } = HARD_RUN_LIMITS.blockStep;
  const short = {
    ...run,
    meters: Math.floor((run.meters * share) / meters + 1e-6) * meters,
    seconds: Math.floor((run.seconds * share) / seconds + 1e-6) * seconds
  };
  return short.meters + short.seconds > 0 ? short : null;
}

/** "4 x 1000 m at threshold effort", "8 x 30 s uphill", "25 min at a steady effort". */
export function hardRunText({ effort, repeats, meters, seconds }: HardRun): string {
  const length = meters > 0 ? `${meters} m` : seconds >= 120 && seconds % 60 === 0 ? `${seconds / 60} min` : `${seconds} s`;
  return `${repeats > 1 ? `${repeats} x ` : ""}${length} ${EFFORT_TEXT[effort]}`;
}
