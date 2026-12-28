import type { RunLap, RunRepetitions, RunSummary } from "./types";

/**
 * What the athlete ran in the work legs of a structured run. The run's own
 * average pace mixes in the warm-up, the jogs and the cool-down, so it says
 * nothing about the repetitions. Null for a run without separate work legs.
 * The app sends no laps of a planned easy, long or recovery run: the watch
 * names its easy running and its strides "work" too.
 */
export function runRepetitions(run: RunSummary): RunRepetitions | null {
  // Running on after the last step ("run") is no leg of the workout.
  const laps = (run.laps ?? []).filter((lap) => lap.seconds > 0 && lap.kind !== "run");
  const work = laps.filter((lap) => lap.kind === "work" && lap.meters > 0);
  if (work.length === 0 || work.length === laps.length) return null;

  const recoveries = laps.filter((lap) => lap.kind === "recover");
  const withHeartRate = work.filter((lap) => lap.averageHr > 0);
  const target = run.plannedTarget;
  return {
    meters: work.map((lap) => lap.meters),
    seconds: work.map((lap) => lap.seconds),
    paceSecPerKm: work.map((lap) => pace([lap])),
    averagePaceSecPerKm: pace(work),
    averageHr: withHeartRate.length > 0
      ? Math.round(total(withHeartRate, (lap) => lap.averageHr * lap.seconds) / total(withHeartRate, (lap) => lap.seconds))
      : null,
    averageRecovery: recoveries.length > 0
      ? {
          meters: Math.round(total(recoveries, (lap) => lap.meters) / recoveries.length),
          seconds: Math.round(total(recoveries, (lap) => lap.seconds) / recoveries.length)
        }
      : null,
    plannedTarget: target && target.type !== "none" && target.low > 0 && target.high > 0 ? target : null
  };
}

/** The run as the coach sees it: its repetitions instead of the raw laps. */
export function withRepetitions(run: RunSummary): RunSummary {
  const { laps: _laps, plannedTarget: _plannedTarget, ...summary } = run;
  const repetitions = runRepetitions(run);
  return repetitions ? { ...summary, repetitions } : summary;
}

function pace(laps: RunLap[]): number {
  return Math.round((total(laps, (lap) => lap.seconds) / total(laps, (lap) => lap.meters)) * 1000);
}

function total(laps: RunLap[], value: (lap: RunLap) => number): number {
  return laps.reduce((sum, lap) => sum + value(lap), 0);
}
