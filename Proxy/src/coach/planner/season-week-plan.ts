import { CONTINUITY_LIMITS } from "./current-plan";
import { orList, plural, round1 } from "./numbers";
import { READINESS_WINDOWS } from "./readiness-flags";
import { workoutToKeep } from "./run-steps";
import { EASY_RUN_KINDS, isRaceDaySession, runningDayAvailability, weeklyBudgetAfterToday, type RunningGuardrails } from "./running-guardrails";
import { RUNNING_LIMITS } from "./running-limits";
import { QUALITY_RUN_KINDS } from "./running-phase-limits";
import { heldBack, mayHoldBack } from "./season-distance";
import { rangeText } from "./season-outline";
import { seasonWeekAsks, type SeasonWeekInput } from "./season-week";
import { othersKm, SEASON_WEEK_LIMITS, type RunsOnTheseDays, type SeasonWeekAsk } from "./season-week-runs";
import { isTimedRun } from "./speed-goal";
import { dayOfInstant, dayOfMidnight, daysFrom, dayText, PLANNED_OFFSETS } from "./training-weeks";
import type { CoachContext, RunKind, RunningWeek } from "./types";
import { validateRunningWeek } from "./validate-running-week";

/**
 * A plan against what the half year has on its days (season-week.ts). Runs
 * that stay under it are made longer, and what is then still missing is asked
 * of the coach once more: distance, a run or a hard run. Tonight's limits
 * always win, a plan never fails on the half year, and a complaint that is
 * there keeps the runs as the coach made them.
 */

/**
 * The complaint that holds tonight's plan, when the coach named one that can be
 * there. A smaller sign is enough than for the half year: anything the athlete
 * reported or wrote in the last two weeks, or nights the watch found poor. A
 * plan that stays short is made again tomorrow; a run that was too long for a
 * sore calf can't be taken back.
 */
export function heldBackTonight({ heldBackBy }: Pick<RunningWeek, "heldBackBy">, context: CoachContext, guardrails: RunningGuardrails): string | undefined {
  return heldBack(heldBackBy, context, mayHoldBack(context) || Boolean(guardrails.wellnessGate) || reportedLately(context));
}

function reportedLately({ profile, history, running }: CoachContext): boolean {
  const since = Date.parse(profile.weekStart) - READINESS_WINDOWS.unconfirmedTriggerDays * 24 * 60 * 60 * 1000;
  const lately = ({ completedAt }: { completedAt: string }) => Date.parse(completedAt) >= since;
  return (history.last5Logs ?? []).some((log) => lately(log) && (log.painLevel > 0 || Boolean(log.notes))) || (running?.recentRuns ?? []).some((run) => lately(run) && Boolean(run.notes));
}

const LONGER_NOTE = "Made a little longer, so your week adds up to your half year.";

type Sessions = RunningWeek["sessions"];
type Run = Sessions[number];
/** The plan's training runs on the days of this week. */
const runsOn = (ask: SeasonWeekAsk, sessions: Sessions, guardrails: RunningGuardrails) =>
  sessions.filter((run) => ask.dayOffsets.includes(run.dayOffset) && !isRaceDaySession(run, guardrails));
/** A hard run on the day of the long run is a hard run: making it that long would be another workout. */
const isLongRun = ({ long }: SeasonWeekAsk, run: Run) => run.dayOffset === long?.dayOffset && !QUALITY_RUN_KINDS.has(run.kind);
const kmOf = (runs: Sessions) => round1(runs.reduce((sum, run) => sum + run.distanceKm, 0));

/** The long run belongs on these days, and tonight's limits hold one. */
const longIsHere = (ask: SeasonWeekAsk) => ask.onTheseDays.longRunKm !== undefined;
/** The km that belong on these days with so many runs beside the long one. */
const kmWith = (ask: SeasonWeekAsk, others: number) => Math.max(0, Math.min((longIsHere(ask) ? ask.long!.km : 0) + othersKm(ask, others), ask.needKm, ask.roomKm, ask.limitKm));

/**
 * The km that belong on these days together, with the runs the plan has there.
 * A run that can still come on a later day of the week is not asked now.
 */
export function leastKm(ask: SeasonWeekAsk, sessions: Sessions, guardrails: RunningGuardrails): number {
  // One cap holds both calendar weeks: what the plan has on the days before these is used up.
  const leftKm = (weeklyBudgetAfterToday(guardrails) ?? Number.POSITIVE_INFINITY) * SEASON_WEEK_LIMITS.capShare - kmOf(sessions.filter((run) => run.dayOffset < ask.dayOffsets[0]));
  return round1(Math.max(0, Math.min(kmWith(ask, runsDue(ask, sessions, guardrails).others), leftKm)));
}

type MissingRuns = { long: boolean; others: number };

/** How many runs count on these days beside the long one, and which ones the plan misses there. */
function runsDue(ask: SeasonWeekAsk, sessions: Sessions, guardrails: RunningGuardrails): { others: number; missing: MissingRuns } {
  const runs = runsOn(ask, sessions, guardrails);
  const hasLong = longIsHere(ask) && runs.some((run) => isLongRun(ask, run));
  const planned = runs.length - (hasLong ? 1 : 0);
  const least = ask.runs.low - (longIsHere(ask) ? 1 : 0);
  return { others: Math.min(ask.other.runs, Math.max(planned, least)), missing: { long: longIsHere(ask) && !hasLong, others: Math.max(0, least - planned) } };
}

/** The hard runs beside the long one that a plan misses there. */
const hardMissingOn = (ask: SeasonWeekAsk, sessions: Sessions, guardrails: RunningGuardrails) => Math.max(0, ask.hardRuns.due - hardRunsOn(ask, sessions, guardrails).length);

/** What tonight's checks say about a plan. Without the numbers, because a problem that gets smaller is the same one, but with the day it is about. */
const problemsOf = (week: RunningWeek, context: CoachContext, guardrails: RunningGuardrails) =>
  validateRunningWeek(week, context, guardrails).messages.map((message) => message.replace(/(offset )?[\d.]+/g, (number, day) => (day ? number : "#")));
/** One problem solved with another is no gain. */
function hasNewProblem(before: string[], after: string[]): boolean {
  const times = (messages: string[], message: string) => messages.filter((other) => other === message).length;
  return after.some((message) => times(after, message) > times(before, message));
}

/**
 * Makes the runs of a plan that stays under the half year longer: the one
 * furthest from its own length first, half a kilometre at a time, until the
 * days hold what belongs there. A run that is too short for one gets the length
 * of the shortest run in any case. Only easy running is added. A run grows by
 * 15% from one night to the next at most, never on a day that has to stay easy,
 * and never when tonight's checks would then find a problem that wasn't there.
 */
export function lengthenRuns(week: RunningWeek, asks: SeasonWeekAsk[], context: CoachContext, guardrails: RunningGuardrails): { week: RunningWeek; adjustments: string[] } {
  if (asks.length === 0 || heldBackTonight(week, context, guardrails)) return { week, adjustments: [] };
  const adjustments: string[] = [];
  const sessions = week.sessions.map((run) => ({ ...run, notes: [...run.notes] }));
  /** An easy run on the day of the long run counts as one as soon as it grows, so it needs the room of one between the hard runs. */
  const counted = (run: Run, index: number): Run => (run.distanceKm > week.sessions[index].distanceKm && asks.some((ask) => isLongRun(ask, run)) ? { ...run, kind: "long" } : run);
  const problems = () => problemsOf({ ...week, sessions: sessions.map(counted) }, context, guardrails);
  let known = problems();
  /** Whether the run took a step: there is room for one, and tonight's checks allow it. */
  const grow = (run: Run, mostKm: number): boolean => {
    const was = run.distanceKm;
    const longer = Math.min(round1(was + SEASON_WEEK_LIMITS.stepKm), Math.floor(mostKm * 10 + 1e-6) / 10);
    if (longer <= was) return false;
    run.distanceKm = longer;
    const now = problems();
    if (hasNewProblem(known, now)) {
      run.distanceKm = was;
      return false;
    }
    known = now;
    return true;
  };

  for (const ask of asks) {
    const runs = runsOn(ask, sessions, guardrails);
    const fromKm = kmOf(runs);
    for (const run of runs) {
      const { mostKm } = lengthOf(run, ask, context, guardrails);
      while (grow(run, Math.min(mostKm, RUNNING_LIMITS.easyRunMinimumKm)));
    }
    for (let grew = true; grew && kmOf(runs) < leastKm(ask, sessions, guardrails) - 0.05;) {
      grew = runs
        .map((run) => ({ run, ...lengthOf(run, ask, context, guardrails) }))
        .sort((a, b) => Number(a.run.kind === "recovery") - Number(b.run.kind === "recovery") || a.run.distanceKm / a.usualKm - b.run.distanceKm / b.usualKm)
        .some(({ run, mostKm }) => grow(run, mostKm));
    }
    if (kmOf(runs) > fromKm) adjustments.push(`Half year, week of ${dayText(ask.monday)}: ${fromKm} km became ${kmOf(runs)} km, ${leastKm(ask, sessions, guardrails)} km belong on these days.`);
  }
  sessions.forEach((run, index) => {
    const was = week.sessions[index];
    if (run.distanceKm === was.distanceKm) return;
    run.workout = workoutToKeep(was);
    run.durationMinutes = Math.round((was.durationMinutes * run.distanceKm) / (was.distanceKm || run.distanceKm));
    if (!run.notes.includes(LONGER_NOTE)) run.notes.push(LONGER_NOTE);
  });
  return { week: { ...week, sessions }, adjustments };
}

/** About how long a run is in this week of the half year, and the most it may become tonight. */
function lengthOf(run: Run, ask: SeasonWeekAsk, context: CoachContext, guardrails: RunningGuardrails): { usualKm: number; mostKm: number } {
  const staysAsIs = isTimedRun(run) || guardrails.wellnessGate?.offsets.includes(run.dayOffset);
  const hardKm = QUALITY_RUN_KINDS.has(run.kind) ? ask.hardRuns.km : [];
  const otherKm = { low: Math.max(ask.other.km.low, ...hardKm), high: Math.max(ask.other.km.high, ...hardKm) };
  const length = ask.long && isLongRun(ask, run) ? { low: ask.long.km, high: ask.long.km } : ask.other.runs > 0 ? otherKm : { low: 0, high: 0 };
  const lastNight = context.currentPlan?.runs.find((planned) => planned.dayOffset === run.dayOffset)?.distanceKm ?? 0;
  const fromLastNight = lastNight > 0 ? round1(lastNight * (1 + CONTINUITY_LIMITS.runDistanceTolerance)) : Number.POSITIVE_INFINITY;
  return { usualKm: length.low || 1, mostKm: staysAsIs ? 0 : Math.min(length.high, fromLastNight) };
}

/** What a plan misses of what belongs on the days of one week. */
type Gap = {
  ask: SeasonWeekAsk;
  km: number;
  leastKm: number;
  /** Under the distance by more than a rounding. */
  tooShort: boolean;
  missing: MissingRuns;
  /** With a run too few that tonight's limits still hold. */
  tooFew: boolean;
  /** The week's hard runs beside the long run: what it has with the days that are over, and how many are still missing on these days. */
  hardRuns: number;
  hardMissing: number;
  hardFix: HardRunFix | null;
};
/** The run that can be the hard one the week misses: one that is there, one that is there in place of a hard run of another week, or one that is still to be added. */
type HardRunFix = { onOffset: number; easyOffset?: number; isNew?: true };

function gapsOf(week: RunningWeek, asks: SeasonWeekAsk[], context: CoachContext, guardrails: RunningGuardrails): Gap[] {
  if (heldBackTonight(week, context, guardrails)) return [];
  return asks.flatMap((ask): Gap[] => {
    const runs = runsOn(ask, week.sessions, guardrails);
    const km = kmOf(runs);
    const least = leastKm(ask, week.sessions, guardrails);
    const { missing } = runsDue(ask, week.sessions, guardrails);
    const hardMissing = hardMissingOn(ask, week.sessions, guardrails);
    // Days without a run that hold less than the shortest one stay free.
    const canHoldARun = runs.length > 0 || least >= RUNNING_LIMITS.easyRunMinimumKm;
    const tooShort = canHoldARun && least - km >= SEASON_WEEK_LIMITS.askedFromKm - 0.05;
    const addsOthers = canHoldARun && missing.others > 0;
    const tooFew = addsOthers || (canHoldARun && missing.long);
    if (!tooShort && !tooFew && hardMissing === 0) return [];
    const hardFix = hardMissing > 0 ? hardRunFix({ ask, asks, week, addsOthers }, context, guardrails) : null;
    return [{ ask, km, leastKm: least, tooShort, missing, tooFew, hardRuns: ask.hardRuns.soFar + hardRunsOn(ask, week.sessions, guardrails).length, hardMissing, hardFix }];
  });
}

const hardRunsOn = (ask: SeasonWeekAsk, sessions: Sessions, guardrails: RunningGuardrails) => runsOn(ask, sessions, guardrails).filter((run) => QUALITY_RUN_KINDS.has(run.kind));

/** The smallest change that gives the week its hard run and breaks no rule of tonight, or null when none of its days can take one. */
function hardRunFix({ ask, asks, week, addsOthers }: { ask: SeasonWeekAsk; asks: SeasonWeekAsk[]; week: RunningWeek; addsOthers: boolean }, context: CoachContext, guardrails: RunningGuardrails): HardRunFix | null {
  const { sessions } = week;
  const known = problemsOf(week, context, guardrails);
  const fits = (kinds: Map<Run, RunKind>, added: Sessions = []) => {
    const changed = [...sessions.map((run) => ({ ...run, kind: kinds.get(run) ?? run.kind })), ...added].sort((a, b) => a.dayOffset - b.dayOffset);
    return !hasNewProblem(known, problemsOf({ ...week, sessions: changed }, context, guardrails));
  };

  const easyRuns = runsOn(ask, sessions, guardrails).filter((run) => EASY_RUN_KINDS.has(run.kind) && !isLongRun(ask, run));
  const becomes = easyRuns.find((run) => fits(new Map([[run, "tempo"]])));
  if (becomes) return { onOffset: becomes.dayOffset };
  const toSpare = asks.filter((other) => other !== ask).flatMap((other) => {
    const hardRuns = hardRunsOn(other, sessions, guardrails);
    return hardRuns.slice(0, Math.max(0, hardRuns.length - other.hardRuns.due));
  });
  for (const run of easyRuns) {
    const hard = toSpare.find((other) => fits(new Map([[run, "tempo"], [other, "easy"]])));
    if (hard) return { onOffset: run.dayOffset, easyOffset: hard.dayOffset };
  }
  const free = !addsOthers ? [] : runningDayAvailability(context).offsets
    .filter((offset) => ask.dayOffsets.includes(offset) && offset !== ask.long?.dayOffset && !sessions.some((run) => run.dayOffset === offset));
  const added = free.find((dayOffset) => fits(new Map(), [plainRun({ dayOffset, kind: "tempo", distanceKm: RUNNING_LIMITS.easyRunMinimumKm })]));
  return added === undefined ? null : { onOffset: added, isNew: true };
}

const plainRun = (run: Pick<Run, "dayOffset" | "kind" | "distanceKm"> & Partial<Run>): Run => ({ title: "", purpose: "", durationMinutes: 0, elevationMeters: 0, target: { type: "none", low: 0, high: 0 }, zone: "", notes: [], ...run });

/** What the coach is asked once more when a plan stays under the half year. It never makes a plan fail. */
export function seasonWishes(week: RunningWeek, asks: SeasonWeekAsk[], context: CoachContext, guardrails: RunningGuardrails): string[] {
  return gapsOf(week, asks, context, guardrails).flatMap((gap) => {
    const { monday, weekKm, weekRuns, dayOffsets, onTheseDays, hardRuns: { texts } } = gap.ask;
    const weekOf = `The week of ${dayText(monday)} has`;
    const { onOffset, easyOffset, isNew } = gap.hardFix ?? {};
    return [
      ...(gap.tooShort || gap.tooFew ? [[
        `${weekOf} ${rangeText(weekKm)} km in the half year, in ${plural(weekRuns, "run")}. ${gap.leastKm} km of it belong on offset ${orList(dayOffsets)}, and the plan has ${gap.km} km there${missingText(gap.missing, gap.ask)}.`,
        ...lengthsText(onTheseDays),
        ...(isNew ? [`Make the run you add on offset ${onOffset} ${gap.hardRuns > 0 ? "the other hard run" : "the hard run"} of that week: ${texts.join(" or ")}.`] : []),
        "Stay under it only for a complaint that is there now and touches running, named in `heldBackBy`."
      ].join(" ")] : []),
      ...(onOffset !== undefined && !isNew ? [[
        `${weekOf} ${plural(texts.length, "hard run")} beside the long run in the half year (${texts.join("; ")}), and the plan has ${gap.hardRuns || "none"}.`,
        `Make the run on offset ${onOffset} ${gap.hardRuns > 0 ? "the other one" : "that one"}${easyOffset === undefined ? "" : `, and the run on offset ${easyOffset} an easy run: its own week doesn't need a hard one on these days`}.`
      ].join(" ")] : [])
    ];
  });
}

/**
 * How far a plan is from what belongs on its days, in km, to compare two plans
 * for the same night. Both are held to the most runs these days can have, so a
 * plan doesn't come closer by leaving one out. A run or a hard run that is
 * missing counts as the shortest run on top.
 */
export function seasonShortBy(week: RunningWeek, asks: SeasonWeekAsk[], context: CoachContext, guardrails: RunningGuardrails): number {
  if (heldBackTonight(week, context, guardrails)) return 0;
  return round1(asks.reduce((sum, ask) => {
    const km = kmWith(ask, ask.runs.high - (longIsHere(ask) ? 1 : 0));
    const { missing } = runsDue(ask, week.sessions, guardrails);
    const missingRuns = (missing.long ? 1 : 0) + missing.others + hardMissingOn(ask, week.sessions, guardrails);
    return sum + Math.max(0, km - kmOf(runsOn(ask, week.sessions, guardrails))) + RUNNING_LIMITS.easyRunMinimumKm * missingRuns;
  }, 0));
}

function missingText({ long, others }: MissingRuns, ask: SeasonWeekAsk): string {
  if (long) return `: the long run on offset ${ask.long!.dayOffset} ${others > 0 ? `and ${others} other ${others > 1 ? "runs" : "run"} are` : "is"} missing`;
  return others > 0 ? `: ${plural(others, "run")} ${others > 1 ? "are" : "is"} missing${ask.long ? " beside the long run" : ""}` : "";
}

/** For the log: where the days stay under the half year, and why. A complaint is named in every week, because last night's plan is not kept then. */
export function seasonNotes(week: RunningWeek, asks: SeasonWeekAsk[], context: CoachContext, guardrails: RunningGuardrails): string[] {
  const complaint = week.heldBackBy?.complaint ?? "none";
  return [
    ...(complaint === "none" ? [] : [heldBackTonight(week, context, guardrails)
      ? `Half year: the runs stay as the coach made them (${complaint}).`
      : `Half year: nothing in tonight's data knows the complaint the coach named (${complaint}).`]),
    ...seasonWishes(week, asks, context, guardrails).map((wish) => `Half year, still open: ${wish}`),
    ...gapsOf(week, asks, context, guardrails).filter(({ hardMissing, hardFix }) => hardMissing > 0 && !hardFix)
      .map(({ ask }) => `Half year: the week of ${dayText(ask.monday)} stays without a hard run it should have, because none of its days can take one.`)
  ];
}

function lengthsText({ longRunKm, otherRunsAverageKm }: RunsOnTheseDays): string[] {
  if (longRunKm && otherRunsAverageKm) return [`The long run is ${longRunKm} km, the other runs ${otherRunsAverageKm} km on average.`];
  if (longRunKm) return [`The long run is ${longRunKm} km.`];
  return otherRunsAverageKm ? [`The other runs are ${otherRunsAverageKm} km on average.`] : [];
}

/**
 * The plan made last night is no plan to keep when it can't become the week of
 * the half year: within the 15% that a kept run may change, and with the runs
 * it has. The day that is new tonight is not held against it.
 */
export function seasonChangeSignals({ outline, request, context, guardrails }: Omit<SeasonWeekInput, "through">): string[] {
  const plan = context.currentPlan;
  const today = dayOfMidnight(request.weekStart, request.timeZone);
  if (!plan || today === null) return [];
  const madeOn = plan.generatedAt ? dayOfInstant(plan.generatedAt, request.timeZone) : null;
  const through = PLANNED_OFFSETS.at(-1)! - (madeOn ? Math.max(0, daysFrom(madeOn, today)) : 1);
  const asks = seasonWeekAsks({ outline, request, context, guardrails, through });
  const week: RunningWeek = {
    summary: "", safetyFlags: [],
    sessions: plan.runs.filter((run) => run.dayOffset <= through).map((run) => plainRun({
      title: run.title, dayOffset: run.dayOffset, kind: (run.kind ?? "easy") as RunKind, distanceKm: run.distanceKm ?? 0, elevationMeters: run.elevationMeters ?? 0, ...(run.target ? { target: run.target } : {})
    }))
  };
  const tolerance = Math.round(CONTINUITY_LIMITS.runDistanceTolerance * 100);
  return gapsOf(lengthenRuns(week, asks, context, guardrails).week, asks, context, guardrails).flatMap((gap) => {
    const planned = `The planned week of ${dayText(gap.ask.monday)}`;
    return [
      ...(gap.tooShort ? [`${planned} is under the half year: kept within ${tolerance}% it reaches ${gap.km} km on the days that are left, where ${gap.leastKm} km belong.`]
        : gap.tooFew ? [`${planned} has ${plural(gap.missing.others + (gap.missing.long ? 1 : 0), "run")} too few for the half year.`] : []),
      ...(gap.hardFix && !gap.hardFix.isNew ? [`${planned} has ${gap.hardRuns || "none"} of the ${plural(gap.ask.hardRuns.texts.length, "hard run")} the half year has beside its long run.`] : [])
    ];
  });
}
