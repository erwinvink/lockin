import { round1 } from "./numbers";
import { NORMAL_READINESS_STATES } from "./readiness-state";
import { recoveryDays } from "./recovery-days";
import { easyRunsIn, partialRecoveryWeeks, type RunningGuardrails } from "./running-guardrails";
import { RUNNING_LIMITS } from "./running-limits";
import { QUALITY_RUN_KINDS, runRuleFor } from "./running-phase-limits";
import { longRunWeekday, seasonFrame, weekdayNumbers, type SeasonFrameWeek, type SeasonWeekKind } from "./season-frame";
import { hardRunKm, hardRunText, workPaceSecPerKm } from "./season-hard-runs";
import { OUTLINE_LIMITS, type SeasonOutline, type SeasonOutlineWeek } from "./season-outline";
import { seasonHistory } from "./season-start";
import { runsOnTheseDays, SEASON_WEEK_LIMITS, type SeasonWeekAsk, type WeekLeft } from "./season-week-runs";
import { isTimedRun } from "./speed-goal";
import { addDays, dayOfInstant, dayOfMidnight, daysFrom, mondayOf, PLANNED_OFFSETS, type DayKey } from "./training-weeks";
import type { CoachContext, CoachRequest } from "./types";

/**
 * From the half year to the days. The outline says what a calendar week holds;
 * a plan covers six days of one or two of them. This module computes how many
 * runs belong on those days and how long they are, so that the exact days add
 * up to the week. The coach is told, and its plan is held to it
 * (season-week-plan.ts).
 *
 * What was planned for the days that are over counts, run or not: a missed
 * kilometre is never added to a later day. Tonight's limits always win
 * (season-week-runs.ts).
 */

/** A calendar week that holds days of tonight's plan, with what the outline says about it. */
export type OutlinedWeek = {
  week: SeasonFrameWeek;
  planned: SeasonOutlineWeek;
  dayOffsets: number[];
  underWay: boolean;
  /** The kind tonight's limits make it. */
  kind: SeasonWeekKind;
  /** Its amounts hold: the calendar did not move since the outline was written, and the athlete is ready. */
  counts: boolean;
  /** A timed 5K takes the place of the long run and of the hard run, also when it joined the week after the outline was written. */
  timed: boolean;
};

export function outlinedWeeks(outline: SeasonOutline, request: CoachRequest, context: CoachContext): OutlinedWeek[] {
  const today = dayOfMidnight(request.weekStart, request.timeZone);
  const frame = seasonFrame(request, context);
  if (today === null || !frame) return [];
  return frame.slice(0, 2).flatMap((week): OutlinedWeek[] => {
    const planned = outline.weeks.find((entry) => entry.monday === week.monday);
    const dayOffsets = PLANNED_OFFSETS.filter((offset) => mondayOf(addDays(today, offset)) === week.monday);
    if (!planned || dayOffsets.length === 0) return [];
    const kind = week.monday > today ? nextWeekKind(week.kind, dayOffsets, context) : week.kind;
    return [{
      week, planned, dayOffsets, underWay: week.monday <= today, kind,
      counts: planned.kind === kind && NORMAL_READINESS_STATES.has(context.readiness.state),
      timed: week.events.some((event) => event.kind === "timed_5k")
    }];
  });
}

/** The calendar takes this week as planned until Monday. Tonight's limits already know how it went, and they decide whether the next one is an easier week. */
function nextWeekKind(kind: SeasonWeekKind, dayOffsets: number[], context: CoachContext): SeasonWeekKind {
  if (!context.periodization || (kind !== "loading" && kind !== "easier")) return kind;
  const light = recoveryDays(context).flatMap((week) => week.dayOffsets);
  return dayOffsets.some((offset) => light.includes(offset)) ? "easier" : "loading";
}

/** The fewest runs the half year has in a week these days are in. That is the athlete's rhythm, also in a week whose amounts don't hold. */
export function seasonRuns({ outline, request, context }: Pick<SeasonWeekInput, "outline" | "request" | "context">): number | undefined {
  const runs = outlinedWeeks(outline, request, context).flatMap(({ planned }) => planned.runs ?? []);
  return runs.length > 0 ? Math.min(...runs) : undefined;
}

export type SeasonWeekInput = {
  outline: SeasonOutline;
  request: CoachRequest;
  context: CoachContext;
  guardrails: RunningGuardrails;
  /** The last day the plan covers; the plan made last night ends a day earlier. */
  through?: number;
};

/**
 * Nothing for an athlete who is not ready, around a race, in the week of a
 * timed 5K and after a calendar that moved: there the outline's amounts don't hold.
 */
export function seasonWeekAsks({ outline, request, context, guardrails, through = PLANNED_OFFSETS.at(-1)! }: SeasonWeekInput): SeasonWeekAsk[] {
  const running = request.running;
  const today = dayOfMidnight(request.weekStart, request.timeZone);
  if (!running || today === null || guardrails.relaxations.some(({ code }) => code !== "planned_recovery_week")) return [];
  const chosen = weekdayNumbers(running.runningDays);
  const runs = (weekday: number) => chosen.length === 0 || chosen.includes(weekday);
  const longWeekday = longRunWeekday(running);
  const pace = workPaceSecPerKm(request);

  const asks = outlinedWeeks(outline, request, context).flatMap(({ week, planned, dayOffsets: days, underWay, counts, timed }): WeekLeft[] => {
    const dayOffsets = days.filter((offset) => offset <= through);
    if (!counts || timed || !planned.km || !planned.runs || planned.longestRunKm === null || dayOffsets.length === 0) return [];
    // A recovery week has a limit of its own. With less than a run left in it its days stay free.
    const recoveryKm = partialRecoveryWeeks(guardrails).find((light) => dayOffsets.some((offset) => light.dayOffsets.includes(offset)))?.kmLeft ?? Number.POSITIVE_INFINITY;
    if (recoveryKm < RUNNING_LIMITS.easyRunMinimumKm) return [];
    const { low, high } = planned.km;
    const monday = daysFrom(today, week.monday);
    const behind = underWay ? weekSoFar(request, context, guardrails, { monday: week.monday, today }) : NOTHING_YET;

    const longDay = monday + longWeekday;
    const otherDays = [0, 1, 2, 3, 4, 5, 6].filter(runs).map((weekday) => monday + weekday).filter((offset) => offset >= 1 && offset !== longDay);
    const longIsToCome = longDay >= 1;
    const longKm = Math.min(
      planned.longestRunKm,
      recoveryKm,
      guardrails.longRun?.capKm ?? Number.POSITIVE_INFINITY,
      runRuleFor({ dayOffset: longDay, kind: "long", distanceKm: 0 }, guardrails.phase).maxKm ?? Number.POSITIVE_INFINITY
    );
    if (longKm < RUNNING_LIMITS.easyRunMinimumKm) return [];
    const later = otherDays.filter((offset) => offset > through);
    const runsToCome = Math.max(0, Math.min(planned.runs - behind.runs - (longIsToCome ? 1 : 0), otherDays.length, easyRunsIn(recoveryKm) - (longIsToCome ? 1 : 0)));
    const hardRuns = planned.hardRuns ?? [];
    const takesHardRuns = (offsets: number[]) => apart(offsets.filter((offset) => Math.abs(offset - longDay) > 1));
    const hardToCome = hardRuns.slice(behind.hardRuns).slice(0, Math.min(runsToCome, takesHardRuns(otherDays)));
    const hardKm = hardToCome.map((run) => hardRunKm(run, pace)).sort((a, b) => a - b);
    const hardDue = Math.max(0, hardRuns.length - behind.hardRuns - takesHardRuns(later));
    const behindKm = Math.max(behind.plannedKm, behind.doneKm);
    // After a run nobody planned the week may be full before its last easy run, by more than a rounding. A hard run that is still to come keeps its place.
    const needed = Math.min(runsToCome, hardToCome.length + Math.max(0, easyRunsIn(high - behindKm - (longIsToCome ? longKm : 0) - hardKm.reduce((sum, km) => sum + km, 0) + SEASON_WEEK_LIMITS.stepKm)));

    // What the days that are over leave for each run that is still to come, and never much more than an ordinary run of this week.
    const ordinary = (weekKm: number) => (planned.runs === 1 ? 0 : Math.min((weekKm - longKm) / (planned.runs! - 1), OUTLINE_LIMITS.otherRunShare * longKm));
    const each = (weekKm: number, overKm: number) => runsToCome === 0 ? 0
      : Math.max(RUNNING_LIMITS.easyRunMinimumKm, Math.min((weekKm - overKm - (longIsToCome ? longKm : 0)) / runsToCome, (1 + SEASON_WEEK_LIMITS.catchUpShare) * ordinary(weekKm)));
    const lowKm = Math.min(each(low, behind.plannedKm), each(high, behindKm));
    // A week that comes holds no more than seven days may now, its long run included, also when that is on a later day.
    const mostKm = underWay || guardrails.weeklyVolume.kind !== "capped" ? high : Math.min(high, guardrails.weeklyVolume.capKm);
    const other = { km: { low: round1(lowKm), high: round1(Math.max(lowKm, each(mostKm, behindKm))) }, runs: runsToCome, needed, days: otherDays.length - later.length, laterDays: later.length };
    const long: SeasonWeekAsk["long"] = longIsToCome ? { km: round1(longKm), on: longDay <= through ? "these" : "later", dayOffset: longDay } : null;
    return [{
      monday: week.monday, dayOffsets, weekKm: planned.km, weekRuns: planned.runs, long, other,
      needKm: round1(Math.max(0, low - behind.plannedKm)), roomKm: round1(Math.max(0, high - behind.doneKm)), recoveryKm,
      hardRuns: { texts: hardRuns.map(hardRunText), soFar: behind.hardRuns, due: hardDue, km: hardKm.slice(0, hardDue) }
    }];
  });
  return runsOnTheseDays(asks, guardrails, context.season?.speedBlock?.testDue === true);
}

/** How many of these days can hold a hard run with a day between them. */
function apart(days: number[]): number {
  return days.reduce<number[]>((chosen, day) => (chosen.length === 0 || day - chosen.at(-1)! > 1 ? [...chosen, day] : chosen), []).length;
}

/** The days of a calendar week up to and with today: what the plan had there, and what was really run. */
type WeekSoFar = { plannedKm: number; doneKm: number; runs: number; hardRuns: number };
const NOTHING_YET: WeekSoFar = { plannedKm: 0, doneKm: 0, runs: 0, hardRuns: 0 };

function weekSoFar(request: CoachRequest, context: CoachContext, guardrails: RunningGuardrails, { monday, today }: { monday: DayKey; today: DayKey }): WeekSoFar {
  type PlannedRun = { title: string; kind: string | null; distanceKm: number | null };
  const inPlan = [...request.plannedSessions, ...(request.unreportedSessions ?? [])]
    .filter((session) => session.discipline === "running")
    .map((session) => ({ title: session.title, kind: session.runKind ?? null, distanceKm: session.distanceKm ?? null, day: dayOfMidnight(session.scheduledDate, request.timeZone) ?? "" }));
  // The plan made last night knows today's run better than an app that did not take it in yet.
  const todays = (context.todayPlannedRuns ?? []).length > 0 ? context.todayPlannedRuns! : inPlan.filter((run) => run.day === today);
  const thePlan = ([...inPlan.filter((run) => run.day >= monday && run.day < today), ...todays] as PlannedRun[]).filter((run) => (run.distanceKm ?? 0) > 0);
  // On days before there was a plan, what was run is the plan.
  const ran = request.running!.recentRuns.filter((run) => (dayOfInstant(run.completedAt, request.timeZone) ?? "") >= monday);
  const planned: PlannedRun[] = thePlan.length > 0 ? thePlan : ran.map((run) => ({ title: "", kind: run.kind ?? null, distanceKm: run.distanceKm }));

  const done = seasonHistory(request, context).find((week) => week.soFar);
  const stillToday = guardrails.today?.source === "planned" ? guardrails.today : null;
  const hardToday = stillToday?.kinds.some((kind) => QUALITY_RUN_KINDS.has(kind) || kind === "race") ? 1 : 0;
  return {
    plannedKm: planned.reduce((sum, run) => sum + run.distanceKm!, 0),
    doneKm: (done?.km ?? 0) + (stillToday?.distanceKm ?? 0),
    runs: planned.length,
    hardRuns: Math.max(planned.filter((run) => QUALITY_RUN_KINDS.has(run.kind ?? "") || isTimedRun(run)).length, (done?.hardRuns ?? 0) + hardToday)
  };
}
