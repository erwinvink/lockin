import { GOAL_METRICS, metricForExercise, prescribedValue, type GoalMetric } from "./goal-metrics";
import { round1 } from "./numbers";
import { NORMAL_READINESS_STATES } from "./readiness-state";
import { recoveryDays } from "./recovery-days";
import { runningGuardrails, weeklyBudgetAfterToday } from "./running-guardrails";
import { QUALITY_RUN_KINDS } from "./running-phase-limits";
import { seasonFrame, type SeasonFocus, type SeasonFrameWeek, type SeasonWeekKind } from "./season-frame";
import { hardRunText } from "./season-hard-runs";
import { OUTLINE_LIMITS, weekHolds, type SeasonLead, type SeasonOutline, type SeasonOutlineWeek, type SeasonRange, type StrengthFocus } from "./season-outline";
import { ordinaryWeekCap, seasonHistory, strengthSessionsPerWeek } from "./season-start";
import { sessionBudget } from "./session-budget";
import { addDays, dayOfMidnight, daysFrom, mondayOf, PLANNED_OFFSETS, type DayKey } from "./training-weeks";
import type { CoachContext, CoachRequest } from "./types";

/**
 * What the half-year outline says about the days of one weekly plan. It helps
 * the weekly coaches choose between weeks that are all allowed; it is never a
 * limit or a debt. So an amount is only named for a whole week that can still
 * hold it, by an athlete who is ready for it, and never as what is left to do.
 */
export type SeasonDirection = {
  weeks: DirectionWeek[];
  /** What the block after these days works on. */
  next?: { from: DayKey; leads: SeasonLead; purpose: string; runningFocus?: SeasonFocus[]; focus?: ExerciseFocus };
};
type ExerciseFocus = Record<"pullUps" | "pushUps" | "plank", StrengthFocus>;
export type DirectionWeek = {
  from: DayKey;
  until: DayKey;
  dayOffsets: number[];
  kind: string;
  leads?: SeasonLead;
  runningFocus?: SeasonFocus;
  focus?: ExerciseFocus;
  purpose?: string;
  tests?: string[];
  /** The hard runs beside the long run, for the whole week: where the coach starts from. Also named when the distance no longer fits. */
  hardRuns?: string[];
  /** Monday to Sunday, from and to. */
  wholeWeek?: Record<string, string | number>;
  /** Of the week that is under way: finished work and what is planned today. */
  doneAndToday?: Record<string, number>;
};

const KIND: Record<SeasonWeekKind, string> = {
  loading: "normal week", easier: "recovery week", taper: "taper before the race", race: "race week", after_race: "easy week after the race"
};

export function seasonDirection(outline: SeasonOutline, request: CoachRequest, context: CoachContext, discipline: "running" | "strength"): SeasonDirection | null {
  const today = dayOfMidnight(request.weekStart, request.timeZone);
  const frame = seasonFrame(request, context);
  if (today === null || !frame) return null;
  const describe = discipline === "running" ? runningWeek : strengthWeek;
  const weeks = frame.slice(0, 2).flatMap((week): DirectionWeek[] => {
    const planned = outline.weeks.find((entry) => entry.monday === week.monday);
    const dayOffsets = PLANNED_OFFSETS.filter((offset) => mondayOf(addDays(today, offset)) === week.monday);
    if (!planned || dayOffsets.length === 0) return [];
    const choice = outline.blocks.find((block) => block.from <= week.monday && week.monday <= block.to)?.choice;
    const own = describe({ request, context, week, planned, dayOffsets, underWay: week.monday <= today });
    const kind = week.monday > today ? nextWeekKind(week.kind, dayOffsets, context) : week.kind;
    const tests = week.events.flatMap((event) => (event.kind === "strength_test" ? [] : [`${event.kind === "race" ? "race" : "timed 5K"} on ${event.date} (dayOffset ${daysFrom(today, event.date)})`]));
    // A calendar that moved since the outline was written keeps the job of the week, but not its amounts.
    const counts = planned.kind === kind && NORMAL_READINESS_STATES.has(context.readiness.state);
    return [{
      from: week.monday, until: addDays(week.monday, 6), dayOffsets, kind: KIND[kind],
      ...(choice ? { leads: choice.leads } : {}),
      ...(discipline === "running" ? { runningFocus: week.focus } : choice ? { focus: exerciseFocus(choice.strengthFocus) } : {}),
      ...(choice ? { purpose: discipline === "running" ? choice.runningPurpose : choice.strengthPurpose } : {}),
      ...(tests.length > 0 ? { tests } : {}),
      ...(counts && own.hardRuns ? { hardRuns: own.hardRuns } : {}),
      ...(counts && own.holds ? { wholeWeek: own.amounts } : {}),
      ...(own.done ? { doneAndToday: own.done } : {})
    }];
  });
  if (weeks.length === 0) return null;
  const next = outline.blocks.find((block) => block.choice && block.from > weeks.at(-1)!.from);
  return {
    weeks,
    ...(next?.choice ? {
      next: {
        from: next.from, leads: next.choice.leads,
        ...(discipline === "running"
          ? { runningFocus: next.focus, purpose: next.choice.runningPurpose }
          : { focus: exerciseFocus(next.choice.strengthFocus), purpose: next.choice.strengthPurpose })
      }
    } : {})
  };
}

/** The calendar takes this week as planned until Monday. Tonight's limits already know how it went, and they decide whether the next one is an easier week. */
function nextWeekKind(kind: SeasonWeekKind, dayOffsets: number[], context: CoachContext): SeasonWeekKind {
  if (!context.periodization || (kind !== "loading" && kind !== "easier")) return kind;
  const light = recoveryDays(context).flatMap((week) => week.dayOffsets);
  return dayOffsets.some((offset) => light.includes(offset)) ? "easier" : "loading";
}

type WeekInput = { request: CoachRequest; context: CoachContext; week: SeasonFrameWeek; planned: SeasonOutlineWeek; dayOffsets: number[]; underWay: boolean };
/** `holds`: the days that are left can still make it a week like that, inside tonight's limits. */
type WeekAmounts = { amounts: Record<string, string | number>; hardRuns?: string[]; done: Record<string, number> | null; holds: boolean };

function runningWeek({ request, context, week, planned, dayOffsets, underWay }: WeekInput): WeekAmounts {
  const guardrails = runningGuardrails(context);
  const { availability } = guardrails;
  const today = guardrails.today?.source === "planned" ? guardrails.today : null;
  const finished = underWay ? thisWeek(request, context) : undefined;
  const done = underWay ? round1((finished?.km ?? 0) + (today?.distanceKm ?? 0)) : 0;
  const hardToday = today?.kinds.some((kind) => QUALITY_RUN_KINDS.has(kind) || kind === "race") ? 1 : 0;
  const days = Math.min(OUTLINE_LIMITS.mostRunsPerWeek, dayOffsets.filter((offset) => availability.offsets.includes(offset)).length);
  // A timed 5K takes the place of the long run and of the hard run, also when it joined the week after the outline was written.
  const timed = week.events.some((event) => event.kind === "timed_5k");
  const plannedLongest = timed ? null : planned.longestRunKm;
  // Then, and beside a race, no run is longer than tonight's limit for one.
  const longest = plannedLongest ?? guardrails.longRun?.capKm ?? Number.POSITIVE_INFINITY;
  const daysHold = days > 0 ? weekHolds(longest, days) : 0;
  const most = underWay ? done + Math.min(daysHold, weeklyBudgetAfterToday(guardrails) ?? Number.POSITIVE_INFINITY) : ordinaryWeekCap(context);
  return {
    amounts: {
      ...(planned.km ? { km: rangeText(planned.km) } : {}),
      ...(plannedLongest !== null ? { longestRunKm: plannedLongest } : {}),
      ...(planned.runs !== undefined ? { runs: planned.runs } : {})
    },
    hardRuns: planned.hardRuns && (timed ? [] : planned.hardRuns.map(hardRunText)),
    done: underWay ? { km: done, runs: (finished?.runs ?? 0) + (today ? 1 : 0), hardRuns: (finished?.hardRuns ?? 0) + hardToday } : null,
    holds: planned.km !== null && planned.km.low <= most
  };
}

function strengthWeek({ request, context, planned, dayOffsets, underWay }: WeekInput): WeekAmounts {
  const metrics = GOAL_METRICS.filter((metric) => planned[metric] !== null);
  const finished = underWay ? thisWeek(request, context) : undefined;
  const done = Object.fromEntries(metrics.map((metric) => [metric, (finished?.[metric] ?? 0) + (underWay ? plannedToday(request, metric) : 0)]));
  const sessions = Math.min(strengthSessionsPerWeek(request), dayOffsets.filter((offset) => context.profile.trainingDays.length === 0 || context.profile.trainingDayOffsets.includes(offset)).length);
  const most = (metric: GoalMetric) => done[metric] + sessions * (sessionBudget(metric, context.history.bestRecentTests[metric]) ?? 0);
  return {
    amounts: Object.fromEntries(metrics.map((metric) => [metric, rangeText(planned[metric]!)])),
    done: underWay ? done : null,
    holds: metrics.length > 0 && (!underWay || metrics.every((metric) => planned[metric]!.low <= most(metric)))
  };
}

const thisWeek = (request: CoachRequest, context: CoachContext) => seasonHistory(request, context).find((week) => week.soFar);

/** Reps (seconds for the plank) of a session that is planned today and not finished yet. */
function plannedToday(request: CoachRequest, metric: GoalMetric): number {
  const today = dayOfMidnight(request.weekStart, request.timeZone);
  return request.plannedSessions
    .filter((session) => session.status === "planned" && dayOfMidnight(session.scheduledDate, request.timeZone) === today)
    .flatMap((session) => session.exercises ?? [])
    .reduce((sum, exercise) => sum + (metricForExercise(exercise.exercise) === metric ? exercise.sets * prescribedValue(metric, exercise) : 0), 0);
}

const exerciseFocus = (focus: Record<GoalMetric, StrengthFocus>): ExerciseFocus => ({ pullUps: focus.pullUps, pushUps: focus.pushUps, plank: focus.plankSeconds });
const rangeText = ({ low, high }: SeasonRange) => (low === high ? String(low) : `${low} to ${high}`);
