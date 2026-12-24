import { QUALITY_RUN_KINDS } from "./running-phase-limits";
import type { RunIntervals, RunningWeek, RunStep } from "./types";

/** The shortest easy legs around the repetitions, and the most steps the watch gets. */
export const RUN_STEP_LIMITS = { minWarmupMeters: 1000, minCooldownMeters: 500, maxRepeats: 20 } as const;

/**
 * The run's legs for the watch. The caps can change a run's distance after
 * the planner wrote its repetitions, so the easy legs absorb the difference
 * and repetitions only drop when they no longer fit. Null when the run has no
 * usable repetitions: the watch then gets one block, as before.
 */
export function fitRunSteps(intervals: RunIntervals | undefined, distanceKm: number): RunStep[] | null {
  if (!intervals) return null;
  const { warmupMeters, repeats, workMeters, recoverMeters, cooldownMeters } = intervals;
  const values = [warmupMeters, repeats, workMeters, recoverMeters, cooldownMeters];
  if (!values.every((value) => Number.isInteger(value) && value >= 0) || repeats < 1 || workMeters < 50) return null;
  if (repeats > 1 && recoverMeters < 1) return null;

  const total = Math.round(distanceKm * 1000);
  const { minWarmupMeters, minCooldownMeters, maxRepeats } = RUN_STEP_LIMITS;
  const mainMeters = (count: number) => count * workMeters + (count - 1) * recoverMeters;
  let count = Math.min(repeats, maxRepeats);
  while (count > 0 && total - mainMeters(count) < minWarmupMeters + minCooldownMeters) count -= 1;
  if (count === 0) return null;

  const easyMeters = total - mainMeters(count);
  const planned = warmupMeters + cooldownMeters;
  const share = planned > 0 ? cooldownMeters / planned : 1 / 3;
  const cooldown = Math.min(easyMeters - minWarmupMeters, Math.max(minCooldownMeters, Math.round((easyMeters * share) / 100) * 100));
  const steps: RunStep[] = [{ kind: "warmup", meters: easyMeters - cooldown }];
  for (let index = 0; index < count; index += 1) {
    if (index > 0) steps.push({ kind: "recover", meters: recoverMeters });
    steps.push({ kind: "work", meters: workMeters });
  }
  steps.push({ kind: "cooldown", meters: cooldown });
  return steps;
}

/** The week with the watch legs of its quality runs; a run turned easy loses them. */
export function withRunSteps(week: RunningWeek): RunningWeek {
  return {
    ...week,
    sessions: week.sessions.map(({ steps: _previous, ...session }) => {
      const steps = QUALITY_RUN_KINDS.has(session.kind) ? fitRunSteps(session.intervals, session.distanceKm) : null;
      return steps ? { ...session, steps } : session;
    })
  };
}
