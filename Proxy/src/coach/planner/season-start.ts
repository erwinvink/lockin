import { hasPullUpBar } from "./assessment";
import { isRaceRun } from "./compute-training-signals";
import { GOAL_METRICS, metricForExercise, prescribedValue, type GoalMetric } from "./goal-metrics";
import { median, round1 } from "./numbers";
import { runningGuardrails } from "./running-guardrails";
import { RUNNING_LIMITS } from "./running-limits";
import { QUALITY_RUN_KINDS } from "./running-phase-limits";
import { STRENGTH_LIMITS, usefulFloor } from "./strength-limits";
import { addDays, dayOfInstant, dayOfMidnight, mondayOf, type DayKey } from "./training-weeks";
import type { CoachContext, CoachRequest } from "./types";

/**
 * Where the season outline starts: the last calendar weeks as the athlete did
 * them, and the level that follows from them. One big week is no level yet, and
 * an easier, sick or race week is not one either.
 */
export const START_LIMITS = {
  historyWeeks: 10,
  /** The level is the middle one of this many normal weeks. */
  normalWeeks: 3,
  /**
   * A last week above the level counts for this share, up to what an earlier
   * week showed. Without one it lifts the level by one step at most.
   */
  lastWeekShare: 0.85,
  provenStep: { share: 0.2, km: 4 },
  /** A week below this share of the level is a quiet one; two of them, or four, bring the start down. */
  quietShare: 0.4,
  afterQuietWeeks: [{ weeks: 4, share: 0.4 }, { weeks: 2, share: 0.7 }],
  /** Someone who starts from nothing. */
  leastWeekKm: 6,
  leastRunKm: 3,
  mostStrengthSessions: 3
} as const;

export type SeasonHistoryWeek = Record<GoalMetric, number> & {
  monday: DayKey;
  km: number;
  runs: number;
  /** Tempo, intervals, hills and races. */
  hardRuns: number;
  /** Races left out. */
  longestRunKm: number;
  strengthSessions: number;
  /** The current week, which is not over. */
  soFar?: true;
  /** Why it was no normal training week. */
  note?: string;
};

/** The longest run is at most this share of a week's distance. With two runs a week one of them is longer. */
export function longRunShare(runsPerWeek: number): number {
  return runsPerWeek <= 1 ? 1 : runsPerWeek === 2 ? 0.6 : 0.5;
}

/** Strength sessions the outline counts on in a normal week: three at most, and never more than the athlete has time for. */
export function strengthSessionsPerWeek(request: CoachRequest): number {
  return Math.max(1, Math.min(START_LIMITS.mostStrengthSessions, request.weeklySessions, request.trainingDays?.length || Number.POSITIVE_INFINITY));
}

export type SeasonStart = {
  running: {
    weeklyKm: number;
    longestRunKm: number;
    runsPerWeek: number;
  };
} & Record<GoalMetric, {
  best: number;
  /** Strict reps (seconds for the plank) in a normal week: sets times reps. 0 when they are no measure yet. */
  weekly: number;
}>;

const EXECUTED_SHARE: Record<string, number> = { completed: 1, deload: 1, partial: 0.5 };

export function seasonHistory(request: CoachRequest, context: CoachContext): SeasonHistoryWeek[] {
  const zone = request.timeZone;
  const today = dayOfMidnight(request.weekStart, zone);
  if (today === null) return [];
  const thisMonday = mondayOf(today);
  const weeks = Array.from({ length: START_LIMITS.historyWeeks }, (_, index): SeasonHistoryWeek => {
    const monday = addDays(thisMonday, (index + 1 - START_LIMITS.historyWeeks) * 7);
    return { monday, km: 0, runs: 0, hardRuns: 0, longestRunKm: 0, strengthSessions: 0, pullUps: 0, pushUps: 0, plankSeconds: 0, ...(monday === thisMonday ? { soFar: true as const } : {}) };
  });
  const weekOf = (day: DayKey | null) => weeks.find((week) => day !== null && day <= today && week.monday === mondayOf(day));

  for (const run of request.running?.recentRuns ?? []) {
    const week = weekOf(dayOfInstant(run.completedAt, zone));
    if (!week) continue;
    week.km += run.distanceKm;
    week.runs += 1;
    const isRace = isRaceRun(run, request.running?.raceGoal.raceDate);
    if (isRace || QUALITY_RUN_KINDS.has(run.kind ?? "")) week.hardRuns += 1;
    if (isRace) week.note = "race";
    else week.longestRunKm = Math.max(week.longestRunKm, round1(run.distanceKm));
  }
  for (const week of weeks) week.km = round1(week.km);
  for (const session of request.plannedSessions) {
    const done = EXECUTED_SHARE[session.status] ?? 0;
    const week = done > 0 && (session.exercises ?? []).length > 0 ? weekOf(dayOfMidnight(session.scheduledDate, zone)) : undefined;
    if (!week) continue;
    week.strengthSessions += 1;
    for (const exercise of session.exercises!) {
      const metric = metricForExercise(exercise.exercise);
      if (metric) week[metric] += Math.round(done * exercise.sets * prescribedValue(metric, exercise));
    }
  }
  for (const summary of context.periodization?.recentWeeks ?? []) {
    const week = weekOf(dayOfMidnight(summary.startsAt, zone));
    if (week && summary.classification !== "loading") week.note ??= summary.note;
  }
  return weeks;
}

export function seasonStart(request: CoachRequest, context: CoachContext, history = seasonHistory(request, context)): SeasonStart {
  const past = history.filter((week) => !week.soFar);
  const strength = (metric: GoalMetric): SeasonStart[GoalMetric] => {
    const best = context.history.bestRecentTests[metric] ?? request.baseline[metric];
    const least = metric === "pullUps" && !hasPullUpBar(context) ? 0 : leastStrengthWeek(metric, best, strengthSessionsPerWeek(request));
    const usual = past.filter((week) => !week.note && week[metric] > 0).slice(-START_LIMITS.normalWeeks).map((week) => week[metric]);
    return {
      best,
      weekly: least > 0 && usual.length > 0 ? Math.max(least, Math.round(median(usual))) : least
    };
  };
  return {
    running: runningStart(request, context, past, history.find((week) => week.soFar)?.km ?? 0),
    ...(Object.fromEntries(GOAL_METRICS.map((metric) => [metric, strength(metric)])) as Record<GoalMetric, SeasonStart[GoalMetric]>)
  };
}

/**
 * The least useful work a normal week holds: two sessions (or the only one) of
 * three sets at 45% of the best (strength-limits.ts). 0 below a best of 2
 * reps: strict reps are no measure yet when every single one is a test.
 */
export function leastStrengthWeek(metric: GoalMetric, best: number, sessions: number): number {
  return Math.min(sessions, STRENGTH_LIMITS.minSessionsPerGoalExercise) * STRENGTH_LIMITS.normalWeekGoalSets * (usefulFloor(metric, best) ?? 0);
}

function runningStart(request: CoachRequest, context: CoachContext, past: SeasonHistoryWeek[], kmSoFar: number): SeasonStart["running"] {
  const running = request.running;
  const normal = past.filter((week) => !week.note && week.km > 0);
  const recentNormal = normal.slice(-START_LIMITS.normalWeeks);
  const usual = recentNormal.length > 0 ? median(recentNormal.map((week) => week.km)) : running?.baselineWeeklyKm ?? 0;
  const quiet = [...past].reverse().findIndex((week) => week.km >= START_LIMITS.quietShare * usual);
  const quietWeeks = quiet === -1 ? past.length : quiet;
  const share = START_LIMITS.afterQuietWeeks.find(({ weeks }) => quietWeeks >= weeks)?.share ?? 1;
  const lastWeek = past.at(-1);
  const proven = Math.max(
    usual * (1 + START_LIMITS.provenStep.share),
    usual + START_LIMITS.provenStep.km,
    ...normal.filter((week) => week !== lastWeek).map((week) => week.km)
  );
  const fromLastWeek = lastWeek && !lastWeek.note ? Math.min(proven, START_LIMITS.lastWeekShare * lastWeek.km) : 0;
  const level = Math.max(share * usual, fromLastWeek, START_LIMITS.leastWeekKm);
  const weeklyKm = Math.min(level, kmSoFar + ordinaryWeekCap(context));
  const runsPerWeek = recentNormal.length > 0
    ? Math.round(median(recentNormal.map((week) => week.runs)))
    : Math.min(3, running?.runningDays?.length || 3);

  const from = addDays(dayOfMidnight(request.weekStart, request.timeZone) ?? "", -RUNNING_LIMITS.longRunWindowDays);
  const recent = (running?.recentRuns ?? []).filter((run) =>
    !isRaceRun(run, running?.raceGoal.raceDate) && (dayOfInstant(run.completedAt, request.timeZone) ?? "") >= from
  );
  const longest = recent.length > 0 ? Math.max(...recent.map((run) => run.distanceKm)) : share * (running?.longestRecentRunKm ?? 0);
  return {
    weeklyKm: round1(weeklyKm),
    longestRunKm: round1(Math.max(Math.min(longest, longRunShare(runsPerWeek) * weeklyKm), START_LIMITS.leastRunKm)),
    runsPerWeek
  };
}

/** The most the seven days from today may hold (running-guardrails.ts). The lower limit of an easier week or a taper says nothing about the level. */
export function ordinaryWeekCap(context: CoachContext): number {
  const limit = runningGuardrails(context).weeklyVolume;
  return limit.kind === "capped" && !limit.phase ? limit.capKm : Number.POSITIVE_INFINITY;
}
