import { GOAL_METRICS, isGoalTest, LOGGED_FLAG, metricForExercise, prescriptionEffort, type GoalMetric } from "./goal-metrics";
import { dayOfInstant, dayOfMidnight, type DayKey } from "./training-weeks";
import type { CoachContext, CoachRequest, PlannedSession, StrengthResult } from "./types";

/**
 * What the athlete can do now: the last test, or the plan's own number when
 * there was none since the plan started, and any better set after it. Nothing
 * expires: ordinary training never lowers the level, a newer test does.
 *
 * A result counts on the day of its session, because a workout can be logged
 * the morning after. A plan has its first session the day after it was made:
 * what was trained on the day itself came before it.
 *
 * The app sends every result that counts (`strengthResults`), because its logs
 * and sessions only reach back a few months. An older app sends no list: then
 * the tests are the ones in the sessions it did send.
 */
export type StrengthLevel = {
  /** Per goal exercise; null when nothing is known. */
  best: CoachContext["history"]["bestRecentTests"];
  /** The latest day with a test: a finished one, or one set for today. */
  lastTestDate: Record<GoalMetric, string | null>;
  /** For the coach: every finished test, and higher results from before this plan. */
  shown: Pick<CoachContext["history"], "strengthTests" | "bestBeforeBlock">;
};

type Result = StrengthResult & { day: DayKey };

/** Statuses of a session that was trained as a session: a missed test, or one stopped for pain, is no test. */
const DONE_STATUSES = new Set(["completed", "partial"]);

export function strengthLevel(request: CoachRequest, planStartMs: number | null, today: { start: number; end: number }): StrengthLevel {
  const results = resultsOf(request, today.end);
  const planStart = planStartMs === null ? null : dayOfMidnight(planStartMs, request.timeZone);
  const isInPlan = (result: Result) => planStart === null || result.day > planStart;
  return {
    best: perMetric((metric) => bestSince(results[metric].filter(isInPlan), request.baseline[metric])),
    lastTestDate: perMetric((metric) => lastTestDate(request, metric, results[metric], today)),
    shown: {
      ...testsForCoach(results),
      ...(planStartMs === null ? {} : higherBefore(request, planStartMs, perMetric((metric) => results[metric].filter((result) => !isInPlan(result)))))
    }
  };
}

/** The last test (or the plan's own number) and everything after it. */
function bestSince(results: StrengthResult[], baseline: number): number | null {
  const lastTest = results.map((result) => result.kind).lastIndexOf("test");
  const values = results.slice(Math.max(0, lastTest)).map((result) => result.value);
  if (lastTest >= 0) return Math.max(...values);
  return values.length > 0 || baseline > 0 ? Math.max(baseline, ...values) : null;
}

/** Tests and sets per goal exercise, the oldest first; on one day the test comes before the sets. */
function resultsOf(request: CoachRequest, endOfToday: number): Record<GoalMetric, Result[]> {
  const sent = (request.strengthResults ?? testsInSessions(request))
    .filter((result) => (result?.kind === "test" || result?.kind === "set") && Number.isFinite(result.value))
    .filter(({ date }) => typeof date === "string" && Date.parse(date) < endOfToday)
    .map((result) => ({ ...result, day: dayOfMidnight(result.date, request.timeZone) }));
  const sessionDates = new Map(request.plannedSessions.map((session) => [session.id, session.scheduledDate]));
  const sets = request.trainingLogs.flatMap((log) => {
    const planned = sessionDates.get(log.sessionId);
    // Without its session the day of an older log is a guess, and the app's list already holds what counts of it.
    if (!planned && request.strengthResults) return [];
    const day = planned ? dayOfMidnight(planned, request.timeZone) : dayOfInstant(log.completedAt, request.timeZone);
    return GOAL_METRICS
      .filter((metric) => log[LOGGED_FLAG[metric]] && Number.isFinite(log[metric]))
      .map((metric) => ({ metric, date: planned ?? log.completedAt, day, value: log[metric], kind: "set" as const }));
  });
  const all = [...sent, ...sets]
    .filter((result): result is Result => result.day !== null)
    .sort((a, b) => a.day.localeCompare(b.day) || Number(b.kind === "test") - Number(a.kind === "test"));
  return perMetric((metric) => {
    const results = all.filter((result) => result.metric === metric);
    // A 0 from an athlete who can do more is an exercise they skipped.
    return request.baseline[metric] > 0 || results.some((result) => result.value > 0) ? results.filter((result) => result.value > 0) : results;
  });
}

function testsInSessions(request: CoachRequest): StrengthResult[] {
  const logs = new Map(request.trainingLogs.map((log) => [log.sessionId, log]));
  return request.plannedSessions.filter((session) => DONE_STATUSES.has(session.status)).flatMap((session) => {
    const log = logs.get(session.id);
    return GOAL_METRICS
      .filter((metric) => log?.[LOGGED_FLAG[metric]] && testsMetric(session, metric))
      .map((metric): StrengthResult => ({ metric, date: session.scheduledDate, value: log![metric], kind: "test" }));
  });
}

function testsMetric(session: PlannedSession, metric: GoalMetric): boolean {
  return (session.exercises ?? []).some((exercise) => metricForExercise(exercise.exercise) === metric && isGoalTest(prescriptionEffort(exercise)));
}

/** The last finished test, or the one set for today: it happens today, so the coming days need no second one. */
function lastTestDate(request: CoachRequest, metric: GoalMetric, results: Result[], today: { start: number; end: number }): string | null {
  const isToday = (at: number) => at >= today.start && at < today.end;
  const setForToday = request.plannedSessions.find((session) =>
    session.status === "planned" && isToday(Date.parse(session.scheduledDate)) && testsMetric(session, metric));
  return setForToday?.scheduledDate ?? results.filter((result) => result.kind === "test").at(-1)?.date ?? null;
}

function testsForCoach(results: Record<GoalMetric, Result[]>): Pick<CoachContext["history"], "strengthTests"> {
  const tests = GOAL_METRICS
    .map((metric) => [metric, results[metric].filter((result) => result.kind === "test").map(({ day, value }) => ({ day, result: value }))] as const)
    .filter(([, list]) => list.length > 0);
  return tests.length > 0 ? { strengthTests: Object.fromEntries(tests) } : {};
}

/** Higher results from before this plan, as context only: the athlete restarted lower on purpose. Omitted when none is higher. */
function higherBefore(request: CoachRequest, planStartMs: number, before: Record<GoalMetric, Result[]>): Pick<CoachContext["history"], "bestBeforeBlock"> {
  const higher = perMetric((metric) => {
    const best = Math.max(0, ...before[metric].map((result) => result.value));
    return best > request.baseline[metric] ? best : null;
  });
  if (GOAL_METRICS.every((metric) => higher[metric] === null)) return {};
  return {
    bestBeforeBlock: {
      blockStartedAt: new Date(planStartMs).toISOString(),
      ...higher,
      note: "Higher values logged before the current plan block. Context only: working caps and progression use the current level (bestRecentTests)."
    }
  };
}

function perMetric<T>(valueOf: (metric: GoalMetric) => T): Record<GoalMetric, T> {
  return Object.fromEntries(GOAL_METRICS.map((metric) => [metric, valueOf(metric)])) as Record<GoalMetric, T>;
}
