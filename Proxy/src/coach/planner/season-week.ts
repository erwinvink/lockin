import { CONTINUITY_LIMITS } from "./current-plan";
import { orList, plural, round1 } from "./numbers";
import { NORMAL_READINESS_STATES } from "./readiness-state";
import { recoveryDays } from "./recovery-days";
import { EASY_RUN_KINDS, isRaceDaySession, partialRecoveryWeeks, weeklyBudgetAfterToday, type RunningGuardrails } from "./running-guardrails";
import { RUNNING_LIMITS } from "./running-limits";
import { QUALITY_RUN_KINDS, runRuleFor } from "./running-phase-limits";
import { heldBack } from "./season-distance";
import { seasonFrame, weekdayNumbers, type SeasonFrameWeek, type SeasonWeekKind } from "./season-frame";
import { hardRunText } from "./season-hard-runs";
import { OUTLINE_LIMITS, type SeasonOutline, type SeasonOutlineWeek, type SeasonRange } from "./season-outline";
import { seasonHistory } from "./season-start";
import { isTimedRun } from "./speed-goal";
import { addDays, dayOfInstant, dayOfMidnight, daysFrom, dayText, mondayOf, PLANNED_OFFSETS, type DayKey } from "./training-weeks";
import type { CoachContext, CoachRequest, RunKind, RunningWeek } from "./types";
import { validateRunningWeek } from "./validate-running-week";

/**
 * From the half year to the days. The outline says what a calendar week holds;
 * a plan covers six days of one or two of them. This module computes how long
 * the runs on those days are when the week becomes what the outline says, so
 * that the exact days add up to it: the coach is told, a plan that stays under
 * it gets longer runs, and what is then still missing is asked once more.
 *
 * What was planned for the days that are over counts, run or not: a missed
 * kilometre is never added to a later day. Tonight's limits always win, and a
 * complaint that is there keeps the plan as the coach wrote it.
 */
export const SEASON_WEEK_LIMITS = {
  /** So much longer than its share of the week a run may get, for a day before it that was planned too short. */
  catchUpShare: 0.15,
  /** At most this share of the cap of the seven days is asked, so no plan has to sit at it. */
  capShare: 0.95,
  /** A run that is too short gets longer in steps of this. */
  stepKm: 0.5,
  /** The coach is asked again when this much is still missing. Less is not worth a call. */
  askedFromKm: 1
} as const;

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

/** What belongs on the days of one calendar week that tonight's plan covers. */
export type SeasonWeekAsk = {
  monday: DayKey;
  dayOffsets: number[];
  /** The whole week in the outline. */
  weekKm: SeasonRange;
  weekRuns: number;
  /** How long the runs on these days are, in half kilometres and inside tonight's limits. What the coach is told. */
  lengths: RunLengths;
  /** The long run while it is still to come: on one of these days, on a later one, or on any day when the athlete chose none. */
  long: { km: number; on: "these" | "later" | "any"; dayOffset: number | null } | null;
  /** The other runs that are still to come: how long each is, how many, and how many running days may hold one: these, and the ones after them. */
  other: { km: SeasonRange; runs: number; days: number; laterDays: number };
  /** What the week still needs to reach its range, and the most that still fits in it and in a recovery week's limit. */
  needKm: number;
  roomKm: number;
  /** The hard runs beside the long run: what the outline has, how many the days up to today had, and how many belong on these days. */
  hardRuns: { texts: string[]; soFar: number; due: number };
};
type WithoutLengths = Omit<SeasonWeekAsk, "lengths">;
/** An average for the other runs: a hard run with its warm-up is longer, the easy runs beside it are shorter. */
export type RunLengths = { longRunKm?: number; otherRunsAverageKm?: string };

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
  const longWeekday = weekdayNumbers([running.longRunDay ?? ""]).find(runs);

  const asks = outlinedWeeks(outline, request, context).flatMap(({ week, planned, dayOffsets: days, underWay, counts, timed }): WithoutLengths[] => {
    const dayOffsets = days.filter((offset) => offset <= through);
    if (!counts || timed || !planned.km || !planned.runs || planned.longestRunKm === null || dayOffsets.length === 0) return [];
    const { low, high } = planned.km;
    const monday = daysFrom(today, week.monday);
    const behind = underWay ? weekSoFar(request, context, guardrails, { monday: week.monday, today }) : NOTHING_YET;

    const longDay = longWeekday === undefined ? null : monday + longWeekday;
    const longIsToCome = longDay === null ? !behind.hadLongRun : longDay >= 1;
    const longKm = Math.min(
      planned.longestRunKm,
      guardrails.longRun?.capKm ?? Number.POSITIVE_INFINITY,
      runRuleFor({ dayOffset: longDay ?? dayOffsets[0], kind: "long", distanceKm: 0 }, guardrails.phase).maxKm ?? Number.POSITIVE_INFINITY
    );
    const otherDays = [0, 1, 2, 3, 4, 5, 6].filter(runs).map((weekday) => monday + weekday).filter((offset) => offset >= 1 && offset !== longDay);
    const later = otherDays.filter((offset) => offset > through);
    const runsToCome = Math.max(0, Math.min(planned.runs - behind.runs - (longIsToCome ? 1 : 0), otherDays.length - (longIsToCome && longDay === null ? 1 : 0)));

    // What the days that are over leave for each run that is still to come, and never much more than an ordinary run of this week.
    const ordinary = (weekKm: number) => (planned.runs === 1 ? 0 : Math.min((weekKm - longKm) / (planned.runs! - 1), OUTLINE_LIMITS.otherRunShare * longKm));
    const each = (weekKm: number, behindKm: number) => runsToCome === 0 ? 0
      : Math.max(0, Math.min((weekKm - behindKm - (longIsToCome ? longKm : 0)) / runsToCome, (1 + SEASON_WEEK_LIMITS.catchUpShare) * ordinary(weekKm)));
    const lowKm = each(low, behind.plannedKm);
    // A week that comes holds no more than seven days may now, its long run included, also when that is on a later day.
    const mostKm = underWay || guardrails.weeklyVolume.kind !== "capped" ? high : Math.min(high, guardrails.weeklyVolume.capKm);
    const other = { km: { low: round1(lowKm), high: round1(Math.max(lowKm, each(mostKm, Math.max(behind.plannedKm, behind.doneKm)))) }, runs: runsToCome, days: otherDays.length - later.length, laterDays: later.length };
    const long: SeasonWeekAsk["long"] = longIsToCome ? { km: round1(longKm), on: longDay === null ? "any" : longDay <= through ? "these" : "later", dayOffset: longDay } : null;

    const recovery = partialRecoveryWeeks(guardrails).find((light) => dayOffsets.some((offset) => light.dayOffsets.includes(offset)));
    const roomKm = round1(Math.max(0, Math.min(high - behind.doneKm, recovery?.kmLeft ?? Number.POSITIVE_INFINITY)));
    const hardRuns = planned.hardRuns ?? [];
    const hardLater = apart(later.filter((offset) => longDay === null || Math.abs(offset - longDay) > 1));
    return [{
      monday: week.monday, dayOffsets, weekKm: planned.km, weekRuns: planned.runs, long, other,
      needKm: round1(Math.max(0, low - behind.plannedKm)), roomKm,
      hardRuns: { texts: hardRuns.map(hardRunText), soFar: behind.hardRuns, due: Math.max(0, hardRuns.length - behind.hardRuns - hardLater) }
    }];
  });
  return withLengths(asks, weeklyBudgetAfterToday(guardrails) ?? Number.POSITIVE_INFINITY);
}

/**
 * How long tonight's runs are. The least of both weeks goes first. Where
 * tonight's limits don't hold that, every run is as much shorter, and the long
 * run gives way first when the others would get too short to run. What the cap
 * then still holds is for the longer end of the ranges, the same for every run.
 */
function withLengths(asks: WithoutLengths[], capKm: number): SeasonWeekAsk[] {
  const shortest = RUNNING_LIMITS.easyRunMinimumKm;
  let askedKm = 0;
  const tonight = asks.map(({ long, other, roomKm }) => {
    const runs = Math.min(other.runs, other.days);
    const longKm = long && long.on !== "later" ? long.km : 0;
    // Without a day of its own the long run can wait while the week has later days, so it takes no room yet.
    const canWait = long?.on === "any" && other.laterDays > 0;
    const needKm = (canWait ? 0 : longKm) + runs * other.km.low;
    const leftKm = Math.min(roomKm, capKm * SEASON_WEEK_LIMITS.capShare - askedKm);
    const fits = Math.min(1, leftKm / Math.max(needKm, 1));
    askedKm += needKm * fits;
    const staysLongest = leftKm - runs * shortest >= shortest / OUTLINE_LIMITS.otherRunShare;
    const leastKm = Math.max(other.km.low * fits, other.km.low >= shortest && staysLongest ? shortest : 0);
    return {
      runs, leastKm, longKm: canWait ? Math.min(longKm * fits, leftKm) : Math.min(longKm, leftKm - runs * leastKm),
      spareKm: fits < 1 ? 0 : (roomKm - needKm) / Math.max(1, runs)
    };
  });
  const spareKm = (capKm - askedKm) / Math.max(1, tonight.reduce((sum, { runs }) => sum + runs, 0));
  return asks.map((ask, index) => {
    const { leastKm, longKm, spareKm: inThisWeek } = tonight[index];
    const mostKm = leastKm + Math.max(0, Math.min(spareKm, inThisWeek));
    return { ...ask, lengths: lengthsToTell(longKm, ask.other.runs > 0 ? { leastKm, mostKm, highKm: ask.other.km.high } : null) };
  });
}

const halfDown = (km: number) => Math.floor(km * 2 + 1e-6) / 2;
const halfUp = (km: number) => Math.ceil(km * 2 - 1e-6) / 2;

/** In half kilometres, and nothing that is too short for a run. */
function lengthsToTell(longKm: number, others: OtherRuns | null): RunLengths {
  const long = halfDown(longKm);
  const average = others && averageToTell(others);
  return {
    ...(long >= RUNNING_LIMITS.easyRunMinimumKm ? { longRunKm: long } : {}),
    ...(average ? { otherRunsAverageKm: rangeText(average) } : {})
  };
}

/** What each other run has in the least of the week, the most tonight's limits hold, and what it has at the top of the week. */
type OtherRuns = { leastKm: number; mostKm: number; highKm: number };
/** Rounded up to reach the least of the week, and never under the shortest run while the week holds one; down where tonight's limits don't hold that. */
function averageToTell({ leastKm, mostKm, highKm }: OtherRuns): SeasonRange | null {
  const shortest = RUNNING_LIMITS.easyRunMinimumKm;
  const least = Math.max(halfUp(leastKm), highKm >= shortest ? shortest : 0);
  const low = least <= mostKm + 1e-6 ? least : halfDown(leastKm);
  return low >= shortest ? { low, high: Math.max(low, halfDown(Math.min(highKm, mostKm))) } : null;
}

/** How many of these days can hold a hard run with a day between them. */
function apart(days: number[]): number {
  return days.reduce<number[]>((chosen, day) => (chosen.length === 0 || day - chosen.at(-1)! > 1 ? [...chosen, day] : chosen), []).length;
}

const capLeft = (guardrails: RunningGuardrails) => (weeklyBudgetAfterToday(guardrails) ?? Number.POSITIVE_INFINITY) * SEASON_WEEK_LIMITS.capShare;

/** The days of a calendar week up to and with today: what the plan had there, and what was really run. */
type WeekSoFar = { plannedKm: number; doneKm: number; runs: number; hardRuns: number; hadLongRun: boolean };
const NOTHING_YET: WeekSoFar = { plannedKm: 0, doneKm: 0, runs: 0, hardRuns: 0, hadLongRun: false };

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
    hardRuns: Math.max(planned.filter((run) => QUALITY_RUN_KINDS.has(run.kind ?? "") || isTimedRun(run)).length, (done?.hardRuns ?? 0) + hardToday),
    hadLongRun: planned.some((run) => run.kind === "long")
  };
}

const LONGER_NOTE = "Made a little longer, so your week adds up to your half year.";

type Sessions = RunningWeek["sessions"];
type Run = Sessions[number];
/** The plan's training runs on the days of this week. */
const runsOn = (ask: SeasonWeekAsk, sessions: Sessions, guardrails: RunningGuardrails) =>
  sessions.filter((run) => ask.dayOffsets.includes(run.dayOffset) && !isRaceDaySession(run, guardrails));
/** A hard run on the day of the long run is a hard run: making it that long would be another workout. */
const isLongRun = ({ long }: SeasonWeekAsk, run: Run) => !QUALITY_RUN_KINDS.has(run.kind) && (typeof long?.dayOffset === "number" ? run.dayOffset === long.dayOffset : run.kind === "long");
const kmOf = (runs: Sessions) => round1(runs.reduce((sum, run) => sum + run.distanceKm, 0));

/**
 * The km that belong on these days together, with the runs the plan has there.
 * A run that can still come on a later day of the week is not asked now.
 */
export function leastKm(ask: SeasonWeekAsk, sessions: Sessions, guardrails: RunningGuardrails): number {
  const { longIsHere, others } = runsDue(ask, sessions, guardrails);
  const km = (longIsHere ? ask.long!.km : 0) + others * ask.other.km.low;
  // One cap holds both calendar weeks: the days before these take their part first.
  const beforeKm = kmOf(sessions.filter((run) => run.dayOffset < ask.dayOffsets[0]));
  return round1(Math.max(0, Math.min(km, ask.needKm, ask.roomKm, capLeft(guardrails) - beforeKm)));
}

type MissingRuns = { long: boolean; others: number };

/** Whether the long run belongs on these days, how many other runs count there, and which runs the plan misses. */
function runsDue(ask: SeasonWeekAsk, sessions: Sessions, guardrails: RunningGuardrails): { longIsHere: boolean; others: number; missing: MissingRuns } {
  const runs = runsOn(ask, sessions, guardrails);
  const hasLong = runs.some((run) => isLongRun(ask, run));
  const longIsHere = ask.long !== null && (ask.long.on === "these" || (ask.long.on === "any" && (hasLong || ask.other.laterDays === 0)));
  const planned = runs.length - (longIsHere && hasLong ? 1 : 0);
  const least = ask.other.runs - ask.other.laterDays;
  return { longIsHere, others: Math.min(ask.other.runs, Math.max(planned, least)), missing: { long: longIsHere && !hasLong, others: Math.max(0, least - planned) } };
}

/**
 * Makes the runs of a plan that stays under the half year longer: the one
 * furthest from its own length first, half a kilometre at a time, until the
 * days hold what belongs there. Only easy running is added. A run grows by 15%
 * from one night to the next at most, never on a day that has to stay easy, and
 * never when one of tonight's checks would then say more than before.
 */
export function lengthenRuns(week: RunningWeek, asks: SeasonWeekAsk[], context: CoachContext, guardrails: RunningGuardrails): { week: RunningWeek; adjustments: string[] } {
  if (asks.length === 0 || heldBack(week.heldBackBy, context)) return { week, adjustments: [] };
  const adjustments: string[] = [];
  const sessions = week.sessions.map((run) => ({ ...run, notes: [...run.notes] }));
  const problems = () => validateRunningWeek({ ...week, sessions }, context, guardrails).messages.length;
  let allowed = problems();
  /** Whether the run took a step that tonight's checks allow. */
  const grow = (run: Run, mostKm: number): boolean => {
    const was = run.distanceKm;
    run.distanceKm = round1(Math.min(was + SEASON_WEEK_LIMITS.stepKm, Math.floor(mostKm * 10 + 1e-6) / 10));
    const now = problems();
    if (now > allowed) run.distanceKm = was;
    else allowed = now;
    return run.distanceKm > was;
  };

  for (const ask of asks) {
    const runs = runsOn(ask, sessions, guardrails);
    const fromKm = kmOf(runs);
    for (let grew = true; grew && kmOf(runs) < leastKm(ask, sessions, guardrails) - 0.05;) {
      grew = runs
        .map((run) => ({ run, ...lengthOf(run, ask, context, guardrails) }))
        .filter(({ run, mostKm }) => run.distanceKm + 0.1 <= mostKm + 1e-6)
        .sort((a, b) => Number(a.run.kind === "recovery") - Number(b.run.kind === "recovery") || a.run.distanceKm / a.usualKm - b.run.distanceKm / b.usualKm)
        .some(({ run, mostKm }) => grow(run, mostKm));
    }
    if (kmOf(runs) > fromKm) adjustments.push(`Half year, week of ${dayText(ask.monday)}: ${fromKm} km became ${kmOf(runs)} km, ${leastKm(ask, sessions, guardrails)} km belong on these days.`);
  }
  sessions.forEach((run, index) => {
    const wasKm = week.sessions[index].distanceKm;
    if (run.distanceKm === wasKm) return;
    run.durationMinutes = Math.round((run.durationMinutes * run.distanceKm) / (wasKm || run.distanceKm));
    if (!run.notes.includes(LONGER_NOTE)) run.notes.push(LONGER_NOTE);
  });
  return { week: { ...week, sessions }, adjustments };
}

/** About how long a run is in this week of the half year, and the most it may become tonight. */
function lengthOf(run: Run, ask: SeasonWeekAsk, context: CoachContext, guardrails: RunningGuardrails): { usualKm: number; mostKm: number } {
  const staysAsIs = isTimedRun(run) || guardrails.wellnessGate?.offsets.includes(run.dayOffset);
  const length = ask.long && isLongRun(ask, run) ? { low: ask.long.km, high: ask.long.km } : ask.other.runs > 0 ? ask.other.km : { low: 0, high: 0 };
  const lastNight = context.currentPlan?.runs.find((planned) => planned.dayOffset === run.dayOffset)?.distanceKm ?? 0;
  const fromLastNight = lastNight > 0 ? Math.max(lastNight * (1 + CONTINUITY_LIMITS.runDistanceTolerance), lastNight + SEASON_WEEK_LIMITS.stepKm) : Number.POSITIVE_INFINITY;
  return { usualKm: length.low || 1, mostKm: staysAsIs ? 0 : Math.min(length.high, fromLastNight) };
}

type Gap = { ask: SeasonWeekAsk; km: number; leastKm: number; tooShort: boolean; missing: MissingRuns } | { ask: SeasonWeekAsk; hardRuns: number; onOffset: number };

/** Where the days stay under the half year: in distance by more than a rounding, with a run too few that tonight's limits still hold, or with a hard run too few on days that can take one. */
function gapsOf(week: RunningWeek, asks: SeasonWeekAsk[], context: CoachContext, guardrails: RunningGuardrails): Gap[] {
  if (heldBack(week.heldBackBy, context)) return [];
  const problems = (sessions: Sessions) => validateRunningWeek({ ...week, sessions }, context, guardrails).messages.length;
  return asks.flatMap((ask): Gap[] => {
    const runs = runsOn(ask, week.sessions, guardrails);
    const km = kmOf(runs);
    const least = leastKm(ask, week.sessions, guardrails);
    const hardRuns = runs.filter((run) => QUALITY_RUN_KINDS.has(run.kind)).length;
    const canBeHard = (run: Run) => EASY_RUN_KINDS.has(run.kind) && !isLongRun(ask, run)
      && problems(week.sessions.map((other) => (other === run ? { ...other, kind: "tempo" } : other))) <= problems(week.sessions);
    const hardDay = hardRuns < ask.hardRuns.due ? runs.find(canBeHard)?.dayOffset : undefined;
    const { missing } = runsDue(ask, week.sessions, guardrails);
    const tooShort = least - km >= SEASON_WEEK_LIMITS.askedFromKm - 0.05;
    const tooFew = (missing.long && ask.lengths.longRunKm !== undefined) || (missing.others > 0 && ask.lengths.otherRunsAverageKm !== undefined);
    return [
      ...(tooShort || tooFew ? [{ ask, km, leastKm: least, tooShort, missing }] : []),
      ...(hardDay !== undefined ? [{ ask, hardRuns: ask.hardRuns.soFar + hardRuns, onOffset: hardDay }] : [])
    ];
  });
}

/** What the coach is asked once more when a plan stays under the half year. It never makes a plan fail. */
export function seasonWishes(week: RunningWeek, asks: SeasonWeekAsk[], context: CoachContext, guardrails: RunningGuardrails): string[] {
  return gapsOf(week, asks, context, guardrails).map((gap) => {
    const { monday, weekKm, weekRuns, dayOffsets, lengths, hardRuns } = gap.ask;
    const weekOf = `The week of ${dayText(monday)} has`;
    if ("hardRuns" in gap) {
      return `${weekOf} ${plural(hardRuns.texts.length, "hard run")} beside the long run in the half year (${hardRuns.texts.join("; ")}), and the plan has ${gap.hardRuns || "none"}. Make the run on offset ${gap.onOffset} ${gap.hardRuns > 0 ? "the other one" : "that one"}.`;
    }
    return [
      `${weekOf} ${rangeText(weekKm)} km in the half year, in ${plural(weekRuns, "run")}. ${gap.leastKm} km of it belong on offset ${orList(dayOffsets)}, and the plan has ${gap.km} km there${missingText(gap.missing, gap.ask)}.`,
      ...lengthsText(lengths),
      "Stay under it only for a complaint that is there now and touches running, named in `heldBackBy`."
    ].join(" ");
  });
}

function missingText({ long, others }: MissingRuns, ask: SeasonWeekAsk): string {
  if (long) return others > 0 ? `: the long run and ${others} other ${others > 1 ? "runs" : "run"} are missing` : ": the long run is missing";
  return others > 0 ? `: ${plural(others, "run")} ${others > 1 ? "are" : "is"} missing${ask.long ? " beside the long run" : ""}` : "";
}

/** For the log: why the days stay under the half year, when they do. */
export function seasonNotes(week: RunningWeek, asks: SeasonWeekAsk[], context: CoachContext, guardrails: RunningGuardrails): string[] {
  const complaint = week.heldBackBy?.complaint ?? "none";
  if (asks.length === 0) return [];
  return [
    ...(complaint === "none" ? [] : [heldBack(week.heldBackBy, context)
      ? `Half year: the runs stay as the coach made them (${complaint}).`
      : `Half year: nothing in tonight's data knows the complaint the coach named (${complaint}).`]),
    ...seasonWishes(week, asks, context, guardrails).map((wish) => `Half year, still open: ${wish}`)
  ];
}

function lengthsText({ longRunKm, otherRunsAverageKm }: RunLengths): string[] {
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
    sessions: plan.runs.filter((run) => run.dayOffset <= through).map((run) => ({
      title: run.title, dayOffset: run.dayOffset, kind: (run.kind ?? "easy") as RunKind, purpose: "", distanceKm: run.distanceKm ?? 0, durationMinutes: 0,
      elevationMeters: run.elevationMeters ?? 0, target: run.target ?? { type: "none", low: 0, high: 0 }, zone: "", notes: []
    }))
  };
  const tolerance = Math.round(CONTINUITY_LIMITS.runDistanceTolerance * 100);
  return gapsOf(lengthenRuns(week, asks, context, guardrails).week, asks, context, guardrails).map((gap) => {
    const planned = `The planned week of ${dayText(gap.ask.monday)}`;
    if ("hardRuns" in gap) return `${planned} has ${gap.hardRuns || "none"} of the ${plural(gap.ask.hardRuns.texts.length, "hard run")} the half year has beside its long run.`;
    if (!gap.tooShort) return `${planned} has ${plural(gap.missing.others + (gap.missing.long ? 1 : 0), "run")} too few for the half year.`;
    return `${planned} is under the half year: kept within ${tolerance}% it reaches ${gap.km} km on the days that are left, where ${gap.leastKm} km belong.`;
  });
}

const rangeText = ({ low, high }: SeasonRange) => (low === high ? String(low) : `${low} to ${high}`);
