import { ASSESSMENT_LIMITS, hasPullUpBar, lastTestOf } from "./assessment";
import { GOAL_METRICS, METRIC_PLURAL, type GoalMetric } from "./goal-metrics";
import { RECOVERY_CYCLE } from "./periodization";
import { computeSeason } from "./season";
import { isTimedRun, SPEED_GOAL, speedWeek } from "./speed-goal";
import { addDays, dayOfInstant, dayOfMidnight, daysFrom, mondayOf, trainingWeeksStart, WEEKDAYS, type DayKey } from "./training-weeks";
import type { CoachContext, CoachRequest, RunningRequest, SeasonPhase, SpeedFocus } from "./types";

/**
 * The frame of the season outline: the 26 calendar weeks from this one with
 * everything the rules already decide, projected forward. It follows the same
 * rules as the nightly plan (periodization.ts, speed-goal.ts, season.ts,
 * assessment.ts) as if every week goes as planned, so the outline shows the
 * weeks the athlete will really get. The season coach decides what the blocks
 * hold (season-outline.ts).
 */
export const SEASON_WEEKS = 26;

/** What a week works on: the part of a 12-week 5K round, or the season phase. */
export type SeasonFocus = SpeedFocus | SeasonPhase;
export type SeasonWeekKind = "loading" | "easier" | "taper" | "race" | "after_race";

export type SeasonEvent =
  | { kind: "timed_5k"; date: DayKey }
  /** Its day follows from that week's runs, so only the week is known. */
  | { kind: "strength_test"; metrics: GoalMetric[] }
  | { kind: "race"; date: DayKey; name: string | null };

export type SeasonFrameWeek = { monday: DayKey; kind: SeasonWeekKind; focus: SeasonFocus; events: SeasonEvent[] };

/** Null without a running goal or a readable plan start: then there is no calendar to plan on. */
export function seasonFrame(request: CoachRequest, context: CoachContext): SeasonFrameWeek[] | null {
  const today = dayOfMidnight(request.weekStart, request.timeZone);
  const planStart = trainingWeeksStart(request);
  const race = request.running?.raceGoal;
  if (today === null || planStart === null || !race) return null;

  const firstWeek = dayOfMidnight(planStart, request.timeZone)!;
  const raceDay = dayOfMidnight(race.raceDate, request.timeZone);
  const timed5K = timed5KPlanner(request, today);
  const strengthTests = strengthTestPlanner(request, context, today);
  const weeks: SeasonFrameWeek[] = [];
  let loadingWeeks = context.periodization?.loadingWeeksSinceRecovery ?? 0;

  for (let index = 0; index < SEASON_WEEKS; index += 1) {
    const monday = addDays(mondayOf(today), index * 7);
    // A plan of Friday to Sunday starts its first training week on the Monday after it.
    const trainingWeek = Math.floor(daysFrom(firstWeek, monday) / 7) + 1;
    const season = computeSeason(raceDay ? { ...race, raceDate: raceDay } : null, monday);
    const holdsRace = raceDay !== null && raceDay >= monday && raceDay <= addDays(monday, 6);
    const kind: SeasonWeekKind = holdsRace ? "race"
      : season.phase === "taper" ? "taper"
        : season.phase === "transition" ? "after_race"
          : loadingWeeks >= RECOVERY_CYCLE.loadingWeeksBeforeRecovery ? "easier" : "loading";
    const round = season.speedGoal && season.raceState === "upcoming" && season.phase === "general_preparation" ? speedWeek(Math.max(1, trainingWeek)) : null;
    const events: SeasonEvent[] = [
      ...(round ? timed5K(monday, round.weekOfBlock) : []),
      ...(holdsRace ? [{ kind: "race" as const, date: raceDay, name: race.name?.trim() || null }] : [])
    ];
    if (kind === "loading" && events.length === 0) events.push(...strengthTests(monday, weeks.at(-1)?.kind === "easier"));
    weeks.push({ monday, kind, focus: round?.focus ?? season.phase, events });
    if (trainingWeek >= 1) loadingWeeks = kind === "loading" ? loadingWeeks + 1 : 0;
  }
  return weeks;
}

/**
 * The weeks in blocks the season coach decides about: the loading weeks with
 * the easier week that closes them, the taper with the race, and the weeks
 * after it.
 */
export function seasonBlocks(weeks: SeasonFrameWeek[]): SeasonFrameWeek[][] {
  const part = (kind: SeasonWeekKind) => (kind === "taper" || kind === "race" ? "race" : kind === "after_race" ? "after_race" : "training");
  const blocks: SeasonFrameWeek[][] = [];
  for (const week of weeks) {
    const previous = blocks.at(-1)?.at(-1);
    if (!previous || previous.kind === "easier" || part(previous.kind) !== part(week.kind)) blocks.push([week]);
    else blocks.at(-1)!.push(week);
  }
  return blocks;
}

/** "timed 5K on 2027-01-16", or "pull-ups and plank in the week of 2027-02-15" for a test whose day is not known yet. */
export function seasonEventText(event: SeasonEvent, monday: DayKey, date: (day: DayKey) => string = (day) => day): string {
  if (event.kind !== "strength_test") return `${event.kind === "race" ? "race" : "timed 5K"} on ${date(event.date)}`;
  const names = event.metrics.map((metric) => METRIC_PLURAL[metric]);
  return `${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]} in the week of ${date(monday)}`;
}

/** The timed 5K of a week, by the rules of speed-goal.ts; call it for the weeks in order. */
function timed5KPlanner(request: CoachRequest, today: DayKey) {
  const running = request.running!;
  const timed = request.plannedSessions.filter(isTimedRun).flatMap((session) => {
    const day = dayOfMidnight(session.scheduledDate, request.timeZone);
    return day ? [{ day, status: session.status }] : [];
  });
  const done = timed.filter(({ day, status }) => day <= today && (status === "completed" || status === "partial")).map(({ day }) => day).sort().at(-1) ?? null;
  const planned = timed.filter(({ day, status }) => day >= today && status === "planned").map(({ day }) => day).sort()[0] ?? null;
  const runningDays = weekdayNumbers(running.runningDays);
  // The day of the long run first, else the latest running day that is still to come.
  const days = [longRunWeekday(running), ...(runningDays.length > 0 ? runningDays : WEEKDAYS.map((_, day) => day)).sort((a, b) => b - a)];
  let last = done;
  let measured = (running.raceGoal.currentSeconds ?? 0) > 0 ? dayOfInstant(running.raceGoal.currentMeasuredAt ?? "", request.timeZone) : null;

  return (monday: DayKey, weekOfBlock: number): SeasonEvent[] => {
    const inWeek = (day: DayKey | null): day is DayKey => day !== null && day >= monday && day <= addDays(monday, 6);
    if (inWeek(done)) return [{ kind: "timed_5k", date: done }];
    const expected = days.map((day) => addDays(monday, day)).find((day) => day > today);
    const isDue = (day: DayKey) =>
      !(last && daysFrom(last, day) <= SPEED_GOAL.testRepeatDays) &&
      (weekOfBlock === SPEED_GOAL.focusUntilWeek.test ||
        (SPEED_GOAL.firstTestWeeks.includes(weekOfBlock) && !(measured && daysFrom(measured, day) <= SPEED_GOAL.measuredForDays)));
    const date = inWeek(planned) ? planned : expected && isDue(expected) ? expected : null;
    if (!date) return [];
    last = date;
    measured = date;
    return [{ kind: "timed_5k", date }];
  };
}

/**
 * The strength tests of a normal week, by the rules of assessment.ts: due 42
 * days after the last one, planned from the night after that, on a strength
 * day that is not the long-run day or the day before it. The plan of a Monday
 * starts on Tuesday, so after an easier week a test comes on Tuesday at the
 * earliest. Call it for the weeks in order.
 */
function strengthTestPlanner(request: CoachRequest, context: CoachContext, today: DayKey) {
  const chosen = weekdayNumbers(request.trainingDays);
  const longRunDay = weekdayNumbers([request.running!.longRunDay ?? ""])[0];
  const days = (chosen.length > 0 ? chosen : WEEKDAYS.map((_, day) => day))
    .filter((day) => longRunDay === undefined || (day !== longRunDay && (day + 1) % 7 !== longRunDay))
    .sort((a, b) => a - b);
  const dueAgain = (day: DayKey) => addDays(day, ASSESSMENT_LIMITS.dueAfterDays);
  const due = new Map(GOAL_METRICS
    .filter((metric) => metric !== "pullUps" || hasPullUpBar(context))
    .map((metric) => [metric, dueAgain(addDays(today, -(lastTestOf(context, metric)?.days ?? ASSESSMENT_LIMITS.dueAfterDays)))]));

  return (monday: DayKey, afterEasierWeek: boolean): SeasonEvent[] => {
    const dates = days.filter((day) => day > 0 || !afterEasierWeek).map((day) => addDays(monday, day)).filter((day) => day > today);
    const metrics: GoalMetric[] = [];
    for (const [metric, from] of due) {
      const date = dates.find((day) => day > from);
      if (!date) continue;
      metrics.push(metric);
      due.set(metric, dueAgain(date));
    }
    return metrics.length > 0 ? [{ kind: "strength_test", metrics }] : [];
  };
}

/** The day of the long run: the one the athlete chose, else the latest running day of the week, as the app shows it. */
export function longRunWeekday({ longRunDay, runningDays }: Pick<RunningRequest, "longRunDay" | "runningDays">): number {
  const days = weekdayNumbers(runningDays);
  const [chosen] = weekdayNumbers([longRunDay ?? ""]);
  if (chosen !== undefined && (days.length === 0 || days.includes(chosen))) return chosen;
  return days.length > 0 ? Math.max(...days) : WEEKDAYS.length - 1;
}

/** 0 is Monday; names that are no weekday are left out. */
export function weekdayNumbers(names: string[] | undefined): number[] {
  return [...new Set((names ?? []).map((name) => WEEKDAYS.findIndex((day) => day === name.trim().toLowerCase())))].filter((day) => day >= 0);
}
