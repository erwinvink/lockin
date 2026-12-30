import { median } from "./numbers";
import { TAPER_LIMITS } from "./running-phase-limits";
import { OUTLINE_LIMITS } from "./season-outline";
import { seasonFrame, weekdayNumbers, type SeasonFrameWeek } from "./season-frame";
import { seasonHistory, seasonStart } from "./season-start";
import { isTimedRun } from "./speed-goal";
import { addDays, dayOfInstant, dayOfMidnight, daysFrom, mondayOf, weekdayOf, type DayKey } from "./training-weeks";
import type { CoachContext, CoachRequest, PlannedSession, RunningWeek, WeeklyPlan } from "./types";
import { HARD_EFFORT_KINDS } from "./week-schedule";

/**
 * A light sketch of the weeks after the six exact days: which weekdays will
 * probably hold a run or strength, with the timed 5K and the race on their
 * days. Computed from the days the athlete usually trains, so it costs no
 * model call. It is a preview: nothing in it is a workout, and the exact plan
 * takes its place day by day.
 */
export type SketchDay = {
  date: DayKey;
  run?: "easy" | "quality" | "long" | "timed_5k" | "race";
  strength?: true;
};

export const SKETCH_LIMITS = {
  /** The sketch runs to the end of the week that holds this day. */
  daysAhead: 27,
  /** The weekdays of these days say what is usual. */
  usualDays: 21,
  /** No strength this close before a race, and no training this close after it. */
  daysAroundRace: 3
} as const;

export type Sketch = { request: CoachRequest; context: CoachContext; runningWeek?: RunningWeek; strengthWeek?: WeeklyPlan };
type UsualWeek = { runs: Set<number>; strength: Set<number>; long: number | null; quality: number | null };

export function seasonSketch(input: Sketch): SketchDay[] {
  const { request, context } = input;
  const today = dayOfMidnight(request.weekStart, request.timeZone);
  const frame = seasonFrame(request, context);
  if (today === null || !frame) return [];
  const usual = usualWeek(input, today);
  const race = frame.flatMap((week) => week.events).find((event) => event.kind === "race");
  const raceDay = race && "date" in race ? race.date : null;
  const until = addDays(mondayOf(addDays(today, SKETCH_LIMITS.daysAhead)), 6);
  return Array.from({ length: daysFrom(today, until) - 6 }, (_, index) => addDays(today, index + 7))
    .map((date) => sketchDay(date, frame.find((week) => week.monday === mondayOf(date))!, usual, raceDay))
    .filter((day) => day.run !== undefined || day.strength);
}

function sketchDay(date: DayKey, week: SeasonFrameWeek, usual: UsualWeek, raceDay: DayKey | null): SketchDay {
  if (date === raceDay) return { date, run: "race" };
  const weekday = weekdayOf(date);
  const toRace = raceDay === null ? Number.POSITIVE_INFINITY : daysFrom(date, raceDay);
  const timed = week.events.find((event) => event.kind === "timed_5k");
  if (timed && "date" in timed && timed.date === date) return { date, run: "timed_5k", ...(usual.strength.has(weekday) ? { strength: true } : {}) };
  if (toRace < 0 && toRace >= -SKETCH_LIMITS.daysAroundRace) return { date };

  const lastDaysBeforeRace = toRace > 0 && toRace < TAPER_LIMITS.lastQualityDaysOut;
  const onlyEasy = lastDaysBeforeRace || timed !== undefined || week.kind === "race" || week.kind === "after_race";
  const kind = onlyEasy ? "easy" : weekday === usual.long ? "long" : weekday === usual.quality ? "quality" : "easy";
  return {
    date,
    ...(usual.runs.has(weekday) && toRace !== 1 ? { run: kind } : {}),
    ...(usual.strength.has(weekday) && !(toRace > 0 && toRace <= SKETCH_LIMITS.daysAroundRace) ? { strength: true } : {})
  };
}

/** The weekdays the athlete trains on: the ones used most in the last three weeks and in the plan, as many as in a normal week. */
function usualWeek({ request, context, runningWeek, strengthWeek }: Sketch, today: DayKey): UsualWeek {
  const running = request.running!;
  const zone = request.timeZone;
  const from = addDays(today, -SKETCH_LIMITS.usualDays);
  const recent = (day: DayKey | null): day is DayKey => day !== null && day >= from && day < today;
  const dayOf = (session: PlannedSession) => dayOfMidnight(session.scheduledDate, zone);
  const isRun = (session: PlannedSession) => session.discipline === "running";
  const todays = request.plannedSessions.filter((session) => dayOf(session) === today && session.status !== "missed");

  const plannedRuns = [
    ...todays.filter(isRun).map((session) => ({ day: today, kind: isTimedRun(session) ? "timed" : session.runKind })),
    ...(runningWeek?.sessions ?? []).map((session) => ({ day: addDays(today, session.dayOffset), kind: isTimedRun(session) ? "timed" : session.kind }))
  ];
  const plannedStrength = [...todays.filter((session) => !isRun(session)).map(() => today), ...(strengthWeek?.sessions ?? []).map((session) => addDays(today, session.dayOffset))];
  const doneRuns = running.recentRuns.map((run) => ({ day: dayOfInstant(run.completedAt, zone), kind: run.kind }))
    .filter((run): run is { day: DayKey; kind: typeof run.kind } => recent(run.day));
  const doneStrength = request.plannedSessions.filter((session) => !isRun(session) && ["completed", "partial", "deload"].includes(session.status)).map(dayOf).filter(recent);

  const runUse = uses([...plannedRuns, ...doneRuns].map((run) => run.day));
  const strengthUse = uses([...plannedStrength, ...doneStrength]);
  const longRuns = uses([...plannedRuns, ...doneRuns].filter((run) => run.kind === "long").map((run) => run.day));
  const long = weekdayNumbers([running.longRunDay ?? ""])[0] ?? mostUsed(longRuns, 1)[0] ?? null;

  const strengthWeeks = seasonHistory(request, context).filter((week) => !week.soFar && !week.note && week.strengthSessions > 0).slice(-3);
  const runCount = Math.min(OUTLINE_LIMITS.mostRunsPerWeek, Math.max(plannedRuns.length, running.recentRuns.length > 0 ? seasonStart(request, context).running.runsPerWeek : 0));
  const strengthCount = Math.max(plannedStrength.length, strengthWeeks.length > 0 ? Math.round(median(strengthWeeks.map((week) => week.strengthSessions))) : 0);
  if (long !== null) runUse[long] += SKETCH_LIMITS.usualDays;
  const runs = new Set(mostUsed(runUse, runCount, weekdayNumbers(running.runningDays)));
  const strength = new Set(mostUsed(strengthUse, strengthCount, weekdayNumbers(request.trainingDays)));
  keepOneDayFree(runs, strength, runUse, strengthUse);

  const fast = uses([...plannedRuns, ...doneRuns].filter((run) => run.kind !== "long" && HARD_EFFORT_KINDS.has(run.kind ?? "")).map((run) => run.day));
  const besideLong = [...runs].filter((day) => day !== long);
  const quality = mostUsed(fast, 1).find((day) => besideLong.includes(day))
    ?? (runs.size >= 3 ? [...besideLong].sort((a, b) => distance(b, long) - distance(a, long) || a - b)[0] : undefined);
  return { runs, strength, long: long !== null && runs.has(long) ? long : null, quality: quality ?? null };
}

/** How often each weekday (0 is Monday) was used. */
function uses(days: DayKey[]): number[] {
  const counts = [0, 0, 0, 0, 0, 0, 0];
  for (const day of days) counts[weekdayOf(day)] += 1;
  return counts;
}

/** The `count` weekdays used most. A chosen day that was never used fills up; other days do not. */
function mostUsed(use: number[], count: number, chosen: number[] = []): number[] {
  return use.map((times, day) => ({ times, day }))
    .filter(({ times, day }) => (chosen.length > 0 ? chosen.includes(day) : times > 0))
    .sort((a, b) => b.times - a.times || a.day - b.day)
    .slice(0, count)
    .map(({ day }) => day);
}

/** Every week keeps one day without training: the day that is used least gives way. */
function keepOneDayFree(runs: Set<number>, strength: Set<number>, runUse: number[], strengthUse: number[]): void {
  if (new Set([...runs, ...strength]).size < 7) return;
  const least = [0, 1, 2, 3, 4, 5, 6].sort((a, b) => runUse[a] + strengthUse[a] - (runUse[b] + strengthUse[b]) || b - a)[0];
  runs.delete(least);
  strength.delete(least);
}

/** Days between two weekdays in a week that repeats, the shorter way round. */
function distance(day: number, other: number | null): number {
  if (other === null) return 0;
  const apart = Math.abs(day - other);
  return Math.min(apart, 7 - apart);
}
