import { zonedDateTimeToUTC } from "../local-time";
import { buildCoachContext } from "./build-coach-context";
import type { SeasonAnswer } from "./season-answer";
import type { HardRun } from "./season-hard-runs";
import type { SeasonBlockAnswer } from "./season-outline";
import type { SeasonResearch } from "./season-research";
import { addDays, dayOfInstant, type DayKey } from "./training-weeks";
import type { CoachContext, CoachRequest, EffortLabel, PlannedSession, RunningRequest, RunSummary } from "./types";

/**
 * An invented athlete for the season outline tests: back after a break, about
 * 18 km a week, a fast 5 km as the goal two years away and a current time that
 * is an estimate. The plan started on Thursday 24 December 2026, so training
 * week 1 is Monday 21 December.
 */
export const ZONE = "Europe/Amsterdam";
export const TODAY: DayKey = "2026-12-30";
export const PLAN_START: DayKey = "2026-12-24";

/** The start of a calendar day (or an hour on it) in the athlete's time zone. */
export function localTime(day: DayKey, hour = 0): string {
  const [year, month, date] = day.split("-").map(Number);
  return zonedDateTimeToUTC(year, month, date, hour, 0, ZONE).toISOString();
}

/** A week of three runs, on Tuesday, Thursday and Saturday (the long one). */
export function runWeek(monday: DayKey, km: number): RunSummary[] {
  return ([[1, 0.3, "easy"], [3, 0.3, "easy"], [5, 0.4, "long"]] as const).map(([weekday, share, kind]) => {
    const distanceKm = Math.round(km * share * 10) / 10;
    return { completedAt: localTime(addDays(monday, weekday), 18), distanceKm, movingSeconds: Math.round(distanceKm * 390), elevationGainM: 10, kind };
  });
}

/** A finished strength session with three sets of each goal exercise. */
export function strengthSession(day: DayKey, reps = { pullUps: 3, pushUps: 18, plankSeconds: 30 }, status = "completed", effort: EffortLabel = "medium"): PlannedSession {
  const work = { sets: 3, plannedEffortLabel: effort, plannedEffortStimulus: "strength" } as const;
  return {
    id: `strength-${day}`, scheduledDate: localTime(day), title: "Strength", focus: "mixed", status, discipline: "strength",
    exercises: [
      { ...work, exercise: "pullUp", targetReps: reps.pullUps, targetSeconds: 0 },
      { ...work, exercise: "pushUp", targetReps: reps.pushUps, targetSeconds: 0 },
      { ...work, exercise: "plank", targetReps: 0, targetSeconds: reps.plankSeconds }
    ]
  };
}

export function seasonRequest(overrides: Partial<CoachRequest> = {}, running: Partial<RunningRequest> = {}): CoachRequest {
  const offsets = (days: string[], today: DayKey) => {
    const names = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
    return [1, 2, 3, 4, 5, 6].filter((offset) => days.includes(names[(new Date(`${addDays(today, offset)}T12:00:00Z`).getUTCDay() + 6) % 7]));
  };
  const today = overrides.weekStart ? addDays(overrides.weekStart.slice(0, 10), overrides.weekStart.includes("T00") ? 0 : 1) : TODAY;
  const runningDays = running.runningDays ?? ["tuesday", "thursday", "saturday"];
  const longRunDay = "longRunDay" in running ? running.longRunDay : "saturday";
  const trainingDays = overrides.trainingDays ?? ["monday", "wednesday", "friday"];
  return {
    userId: "synthetic",
    model: "test-model",
    timeZone: ZONE,
    baseline: { pullUps: 5, pushUps: 30, plankSeconds: 60 },
    goals: { pullUps: 50, pushUps: 100, plankSeconds: 300 },
    profileNotes: "",
    weekStart: localTime(today),
    weeklySessions: 3,
    trainingDays,
    trainingDayOffsets: offsets(trainingDays, today),
    equipment: ["pullUpBar"],
    targetDate: localTime("2028-12-24"),
    trainingLogs: [],
    plannedSessions: ["2026-12-14", "2026-12-16", "2026-12-18", "2026-12-21", "2026-12-23", "2026-12-25", "2026-12-28"].map((day) => strengthSession(day)),
    planBlockStartedAt: localTime(PLAN_START),
    running: {
      raceGoal: { name: "Fast 5K", raceDate: localTime("2028-12-24"), distanceKm: 5, elevationGainM: 0, goalSeconds: 1050, currentSeconds: 1725 },
      baselineWeeklyKm: 15,
      longestRecentRunKm: 7,
      runningDays,
      runningDayOffsets: offsets(runningDays, today),
      longRunDay,
      longRunDayOffset: longRunDay ? offsets([longRunDay], today)[0] : undefined,
      recentRuns: [...runWeek("2026-11-30", 12), ...runWeek("2026-12-07", 15), ...runWeek("2026-12-14", 17), ...runWeek("2026-12-21", 19), ...runWeek("2026-12-28", 18).slice(0, 1)],
      ...running
    },
    ...overrides
  };
}

/**
 * The athlete on `today` with their weeks as they went and as they are planned: what lies before today is done, the
 * rest is the plan in the app. Every week has three runs and three strength sessions; one of them is hard. On a day
 * of `timed5Ks` the long run is the timed 5K, and one that is done gave a new current time.
 */
export function diaryRequest(
  today: DayKey,
  weeksKm: Record<DayKey, number>,
  overrides: Partial<CoachRequest> = {},
  running: Partial<RunningRequest> = {},
  timed5Ks: DayKey[] = []
): CoachRequest {
  const mondays = Object.keys(weeksKm);
  const runs = mondays.flatMap((monday) => runWeek(monday, weeksKm[monday])).map((run) =>
    timed5Ks.includes(run.completedAt.slice(0, 10)) ? { ...run, kind: "intervals" } : run);
  const dayOf = (run: RunSummary) => run.completedAt.slice(0, 10);
  const plannedRuns = runs.filter((run) => dayOf(run) >= today || run.kind === "intervals").map((run): PlannedSession => ({
    id: `run-${dayOf(run)}`, scheduledDate: localTime(dayOf(run)), title: run.kind === "intervals" ? "5K test" : run.kind === "long" ? "Long run" : "Easy run", focus: "mixed",
    status: dayOf(run) < today ? "completed" : "planned", exercises: [], discipline: "running", runKind: run.kind, distanceKm: run.distanceKm
  }));
  const strength = mondays.flatMap((monday) => [0, 2, 4].map((weekday) => {
    const day = addDays(monday, weekday);
    return strengthSession(day, undefined, day < today ? "completed" : "planned", weekday === 0 ? "hard" : "medium");
  }));
  const measured = timed5Ks.filter((day) => day < today).sort().at(-1);
  const base = seasonRequest().running!.raceGoal;
  return seasonRequest(
    { weekStart: localTime(today), plannedSessions: [...strength, ...plannedRuns], ...overrides },
    {
      recentRuns: runs.filter((run) => dayOf(run) < today),
      ...(measured ? { raceGoal: { ...base, currentSeconds: 1500, currentMeasuredAt: localTime(measured, 18) } } : {}),
      ...running
    }
  );
}

/** The same athlete with the runs the plan had for the days that are over, the way the app sends them. */
export function withPastPlan(request: CoachRequest): CoachRequest {
  const planned = new Set(request.plannedSessions.map((session) => session.id));
  const past = request.running!.recentRuns.map((run): PlannedSession => {
    const day = dayOfInstant(run.completedAt, request.timeZone)!;
    return { id: `run-${day}`, scheduledDate: localTime(day), title: "Run", focus: "mixed", status: "completed", exercises: [], discipline: "running", runKind: run.kind, distanceKm: run.distanceKm };
  });
  return { ...request, plannedSessions: [...past.filter((session) => !planned.has(session.id)), ...request.plannedSessions] };
}
/** The same athlete, who wrote this with the run of that day. */
export const withRunNote = (request: CoachRequest, day: DayKey, notes: string): CoachRequest => ({
  ...request, running: { ...request.running!, recentRuns: request.running!.recentRuns.map((run) => (dayOfInstant(run.completedAt, request.timeZone) === day ? { ...run, notes } : run)) }
});

export function seasonContext(request: CoachRequest, hour = 1.5): CoachContext {
  return buildCoachContext(request, new Date(Date.parse(request.weekStart) + hour * 60 * 60 * 1000));
}

/** The top of a block: km a week, longest run, strict pull-ups and push-ups a week, plank seconds a week. */
export type Tops = [km: number, longest: number, pullUps: number, pushUps: number, plank: number];

/** Seven blocks for the half year from 28 December 2026 that stay inside every limit and reach the least distance for the goal from a start of 17 or 18 km. */
export const STEADY: Tops[] = [
  [19, 8, 27, 165, 270], [21, 8.5, 28, 165, 270], [22, 9, 29, 170, 270], [24, 10, 30, 175, 280], [26, 10.5, 31, 180, 280], [27, 11, 32, 185, 280], [30, 12, 33, 190, 280]
];

/** One controlled run, small enough for every week of the fixtures. */
export const THREE_600: HardRun = { effort: "threshold", repeats: 3, meters: 600, seconds: 0 };
/** Every Monday a half year of the tests can hold: an outline takes the entries of its own weeks. */
const MONDAYS: DayKey[] = Array.from({ length: 60 }, (_, index) => addDays("2026-12-07", 7 * index));
export const everyWeek = (...runs: HardRun[]): SeasonBlockAnswer["running"]["hardRuns"] => MONDAYS.map((week) => ({ week, runs }));
/** From 3 x 600 m in the week of 28 December on, every week 10 m longer: it never stands still. */
const growing = MONDAYS.map((week, index) => ({ week, runs: [{ ...THREE_600, meters: THREE_600.meters + 10 * (index - 3) }] }));

export function blockAnswer(number: number, [km, longest, pullUps, pushUps, plank]: Tops): SeasonBlockAnswer {
  return {
    block: number, leads: "running_distance", readyWhen: `Ready after block ${number}.`,
    running: { biggestWeekKm: km, longestRunKm: longest, runsPerWeek: 3, purpose: `Running of block ${number}.`, hardRuns: growing },
    pullUps: { focus: "strength", weeklyReps: pullUps }, pushUps: { focus: "volume", weeklyReps: pushUps }, plank: { focus: "hold", weeklySeconds: plank },
    strengthPurpose: `Strength of block ${number}.`
  };
}

/** What the season coach answers when the body holds nothing back, and when a calf does. */
export const NOTHING: SeasonAnswer["heldBackBy"] = { complaint: "none", text: "" };
export const SORE_CALF: SeasonAnswer["heldBackBy"] = { complaint: "pain_or_injury", text: "Your calf hurts." };

export function seasonAnswer(tops: Tops[] = STEADY, overrides: Partial<SeasonAnswer> = {}): SeasonAnswer {
  const open = { low: null, high: null, note: "The next test shows it." };
  return {
    summary: "Running leads until spring, then pull-ups.", whatChanged: "", later: "Build on it in the autumn.", assumptions: ["Four free running days."],
    blocks: tops.map((top, index) => blockAnswer(index + 1, top)), evidence: [], heldBackBy: NOTHING,
    expectations: { raceSeconds: { ...open, note: "After the timed 5K on 16 January." }, pullUps: { low: 6, high: 9, note: "From 5 now." }, pushUps: { low: 34, high: 42, note: "From 30 now." }, plankSeconds: open },
    ...overrides
  };
}

/** What a search about the fixture's goals brought. */
export const RESEARCH: SeasonResearch = {
  about: '{"km":5,"climbM":0,"goal":1050,"pullUps":50,"pushUps":100,"plankSeconds":300}',
  foundOn: "2026-12-29",
  findings: [
    { id: 1, text: "Runners at 17:30 usually run 45 to 70 km a week.", sources: [{ title: "Training of 5 km runners", url: "https://example.org/runners" }] },
    { id: 2, text: "Most of them do two hard runs a week.", sources: [{ title: "A plan for 18 minutes", url: "https://plans.example/sub-18" }] }
  ]
};
