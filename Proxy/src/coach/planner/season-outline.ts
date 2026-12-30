import { hasPullUpBar } from "./assessment";
import { GOAL_METRICS, type GoalMetric } from "./goal-metrics";
import { RECOVERY_CYCLE } from "./periodization";
import { weeklyCapFrom } from "./running-guardrails";
import { RUNNING_LIMITS } from "./running-limits";
import { phaseForDaysToRace, TAPER_LIMITS } from "./running-phase-limits";
import { postRaceDaysFor } from "./season";
import { seasonBlocks, type SeasonFocus, type SeasonFrameWeek } from "./season-frame";
import { leastStrengthWeek, longRunShare, strengthSessionsPerWeek, type SeasonHistoryWeek, type SeasonStart } from "./season-start";
import { sessionBudget } from "./session-budget";
import { TEST_KM, TEST_MIN_KM } from "./speed-goal";
import { usefulFloor } from "./strength-limits";
import { addDays, dayOfMidnight, daysFrom, type DayKey } from "./training-weeks";
import type { CoachContext, CoachRequest } from "./types";

/**
 * The season outline: 26 weeks with an amount per week. The season coach
 * decides the biggest normal week of every block; this module keeps those
 * choices inside what a block may add and draws the weeks between them. Every
 * week is projected through the limits of the nightly plan, so the outline
 * never asks for a week that the plan of that night would refuse.
 */
export const OUTLINE_LIMITS = {
  /** Most above the block before: a share, or a fixed step when that is more. */
  step: {
    weekKm: { share: 0.2, fixed: 4 },
    longestRunKm: { share: 0.25, fixed: 2 },
    pullUps: { share: 0.3, fixed: 6 },
    pushUps: { share: 0.3, fixed: 15 },
    plankSeconds: { share: 0.3, fixed: 30 }
  },
  /** Loading weeks a full step takes. The first one repeats the block before, so with two there is one rise: half a step. */
  fullStepLoadingWeeks: 3,
  /** A block holds at least this share of the one before it. After a race there is no floor. */
  leastShare: 0.7,
  /** What fits in a week: the longest run, and this share of it on every other running day. */
  otherRunShare: 0.75,
  mostRunsPerWeek: 5,
  /** No training run needs to be longer, by race distance. */
  longestRunKm: [{ raceKm: 10, km: 16 }, { raceKm: 21.5, km: 22 }, { raceKm: 42.5, km: 32 }, { raceKm: Number.POSITIVE_INFINITY, km: 45 }],
  /** Half the width of a range: the first three weeks, up to week 8, up to week 16 and after that. */
  halfWidth: [{ untilWeek: 3, share: 0.05 }, { untilWeek: 8, share: 0.1 }, { untilWeek: 16, share: 0.12 }, { untilWeek: 26, share: 0.15 }],
  /** Strength work beside the runs, as a share of the block's top. */
  strengthShare: { easier: 0.65, taper: 0.65, race: 0.4, after_race: 0.65 },
  unit: { weekKm: 1, longestRunKm: 0.5, pullUps: 1, pushUps: 5, plankSeconds: 10 }
} as const;

export type SeasonAmounts = { weekKm: number; longestRunKm: number } & Record<GoalMetric, number>;
export type SeasonTrack = keyof SeasonAmounts;
export const SEASON_TRACKS: readonly SeasonTrack[] = ["weekKm", "longestRunKm", ...GOAL_METRICS];

export type SeasonLead = "running_distance" | "running_speed" | "pull_ups" | "push_ups";
export type StrengthFocus = "strength" | "volume" | "density" | "long_sets" | "hold";

/** One block as the season coach answers it (references/season-outline.schema.json). */
export type SeasonBlockAnswer = {
  block: number;
  leads: SeasonLead;
  running: { biggestWeekKm: number; longestRunKm: number; purpose: string };
  pullUps: { focus: StrengthFocus; weeklyReps: number };
  pushUps: { focus: StrengthFocus; weeklyReps: number };
  plank: { focus: StrengthFocus; weeklySeconds: number };
  strengthPurpose: string;
  /** What shows that the athlete is ready for the next block. */
  readyWhen: string;
};

export type SeasonRange = { low: number; high: number };

export type SeasonOutlineWeek = SeasonFrameWeek & {
  /** Beside a race. */
  km: SeasonRange | null;
  /** Null in a week whose timed 5K or race takes its place, and in the easy weeks around a race. */
  longestRunKm: number | null;
  /** Planned strict reps (seconds for the plank): sets times reps. Null while they are no measure. */
} & Record<GoalMetric, SeasonRange | null>;

export type SeasonOutlineBlock = {
  /** The Mondays of its first and last week. */
  from: DayKey;
  to: DayKey;
  /** What the running works on, in order. */
  focus: SeasonFocus[];
  /** The biggest normal week, or null for the weeks around a race: the race rules set those. */
  amounts: SeasonAmounts | null;
  choice: Pick<SeasonBlockAnswer, "leads" | "strengthPurpose" | "readyWhen"> & { runningPurpose: string; strengthFocus: Record<GoalMetric, StrengthFocus> } | null;
};

/** What may change on its own. The two running tracks belong together. */
export type SeasonTopic = "running" | GoalMetric;
export const SEASON_TOPICS: readonly SeasonTopic[] = ["running", ...GOAL_METRICS];

/** What the outline was written for; season-review.ts compares it with today. */
export type SeasonBasis = {
  /** Where the athlete was. */
  timeZone: string | null;
  /** The plan block: its id, when the app sent one, and the day it started. */
  planBlockId: string | null;
  planStartedOn: DayKey | null;
  goals: Record<GoalMetric, number>;
  race: { day: DayKey | null; distanceKm: number; elevationGainM: number; goalSeconds: number | null };
  days: { running: string[]; strength: string[]; strengthSessions: number; longRun: string | null; bar: boolean };
  /** The results it knows. */
  fiveK: { seconds: number | null; measuredOn: DayKey | null };
  best: Record<GoalMetric, number>;
};

/** A result at the end of the 26 weeks, or both null with what will tell. Seconds for a race and the plank. */
export type SeasonExpectation = { low: number | null; high: number | null; note: string };

/** Raise it when a change in the rules makes an outline of before wrong; every outline is then written again. */
export const OUTLINE_VERSION = 1;

export type SeasonOutline = {
  version: number;
  writtenOn: DayKey;
  /** The Monday of the week in which it was last held against what the athlete did. */
  reviewedOn: DayKey;
  basis: SeasonBasis;
  summary: string;
  whatChanged: string;
  later: string;
  assumptions: string[];
  expectations: Record<"raceSeconds" | GoalMetric, SeasonExpectation>;
  /** Up to twelve weeks that are over, as they were planned, and the weeks ahead. */
  weeks: SeasonOutlineWeek[];
  blocks: SeasonOutlineBlock[];
};

export type OutlineLimits = {
  runsPerWeek: number;
  longestRunKm: number;
  strength: Record<GoalMetric, { least: number; most: number; set: number }>;
  race: { day: DayKey; postRaceDays: number } | null;
};

export function outlineLimits(request: CoachRequest, context: CoachContext): OutlineLimits {
  const race = request.running?.raceGoal;
  const raceDay = race ? dayOfMidnight(race.raceDate, request.timeZone) : null;
  const sessions = strengthSessionsPerWeek(request);
  return {
    runsPerWeek: Math.min(OUTLINE_LIMITS.mostRunsPerWeek, request.running?.runningDays?.length || OUTLINE_LIMITS.mostRunsPerWeek),
    longestRunKm: OUTLINE_LIMITS.longestRunKm.find(({ raceKm }) => (race?.distanceKm ?? 0) <= raceKm)!.km,
    strength: Object.fromEntries(GOAL_METRICS.map((metric) => {
      const best = context.history.bestRecentTests[metric] ?? request.baseline[metric];
      const least = metric === "pullUps" && !hasPullUpBar(context) ? 0 : leastStrengthWeek(metric, best, sessions);
      const most = least > 0 ? sessions * (sessionBudget(metric, best) ?? 0) : 0;
      return [metric, { least, most, set: usefulFloor(metric, best) ?? 0 }];
    })) as OutlineLimits["strength"],
    race: race && raceDay ? { day: raceDay, postRaceDays: postRaceDaysFor(race.distanceKm) } : null
  };
}

export type SeasonDrawing = {
  weeks: SeasonOutlineWeek[];
  blocks: SeasonOutlineBlock[];
  /** What was changed in the answer, for the log. */
  notes: string[];
};

/** The blocks the season coach decides about. The weeks around a race follow the race rules. */
export function decidedBlocks(frame: SeasonFrameWeek[]): SeasonFrameWeek[][] {
  return seasonBlocks(frame).filter((weeks) => loadingWeeks(weeks) > 0);
}

/** How much of a full step a block may take: with one loading week it repeats the block before. */
export function stepShare(weeks: SeasonFrameWeek[]): number {
  return Math.min(1, Math.max(0, loadingWeeks(weeks) - 1) / (OUTLINE_LIMITS.fullStepLoadingWeeks - 1));
}

/** The most a block may hold after `before`, by the step alone. */
export function mostAfter(track: SeasonTrack, before: number, share: number): number {
  const step = OUTLINE_LIMITS.step[track];
  return before + share * Math.max(step.share * before, step.fixed);
}

export function drawSeason(input: {
  frame: SeasonFrameWeek[];
  start: SeasonStart;
  history: SeasonHistoryWeek[];
  limits: OutlineLimits;
  /** One for every block of decidedBlocks, in order. */
  answers: SeasonBlockAnswer[];
  /** The outline before this one, and the topics of it that nothing touched: their weeks stay as they are. */
  kept?: { outline: SeasonOutline; topics: ReadonlySet<SeasonTopic> };
}): SeasonDrawing {
  const { limits } = input;
  const keptWeek = (week: SeasonFrameWeek, topic: SeasonTopic) => {
    const old = input.kept?.topics.has(topic) ? input.kept.outline.weeks.find((entry) => entry.monday === week.monday) : undefined;
    return old?.kind === week.kind ? old : null;
  };
  const notes: string[] = [];
  const weeks: SeasonOutlineWeek[] = [];
  const line = runningLine(input.history, input.start, limits);
  const answers = [...input.answers];
  let before: SeasonAmounts = {
    weekKm: input.start.running.weeklyKm,
    longestRunKm: input.start.running.longestRunKm,
    pullUps: input.start.pullUps.weekly,
    pushUps: input.start.pushUps.weekly,
    plankSeconds: input.start.plankSeconds.weekly
  };

  const blocks = seasonBlocks(input.frame).map((blockWeeks, index, all): SeasonOutlineBlock => {
    const loading = loadingWeeks(blockWeeks);
    const answer = loading > 0 ? answers.shift() ?? null : null;
    const old = input.kept?.outline.blocks.find((entry) => entry.to === blockWeeks.at(-1)!.monday)?.amounts ?? null;
    const isKept = (topic: SeasonTopic) => old !== null && blockWeeks.every((week) => keptWeek(week, topic) !== null);
    const afterRace = index > 0 && loadingWeeks(all[index - 1]) === 0;
    const step = { up: stepShare(blockWeeks), least: afterRace ? 0 : OUTLINE_LIMITS.leastShare };
    const top: SeasonAmounts = {
      ...(answer ? withinLimits(answer, before, step, limits, (note) => notes.push(`Block ${index + 1}: ${note}`)) : before),
      ...(isKept("running") ? { weekKm: old!.weekKm, longestRunKm: old!.longestRunKm } : {}),
      ...Object.fromEntries(GOAL_METRICS.filter(isKept).map((metric) => [metric, old![metric]]))
    };
    let rise = 0;
    for (const week of blockWeeks) {
      const at = (track: SeasonTrack) => climb(before[track], top[track], rise, loading);
      const row = weeks.length + 1;
      const strength = strengthWeek(week, row, (metric) => (week.kind === "loading" ? at(metric) : top[metric]), limits);
      for (const metric of GOAL_METRICS) strength[metric] = (keptWeek(week, metric) ?? strength)[metric];
      weeks.push({ ...week, ...line.next(week, row, { km: at("weekKm"), longest: at("longestRunKm") }, keptWeek(week, "running")), ...strength });
      if (week.kind === "loading") rise += 1;
    }
    if (isKept("running")) before = top;
    else if (loading > 0) {
      // What the weekly limits left of the running is where the next block goes on.
      const reached = line.lastLoading();
      before = { ...top, weekKm: Math.min(top.weekKm, reached.km), longestRunKm: Math.min(top.longestRunKm, reached.longest) };
    }
    return {
      from: blockWeeks[0].monday,
      to: blockWeeks.at(-1)!.monday,
      focus: [...new Set(blockWeeks.filter((week) => week.kind === "loading" || loading === 0).map((week) => week.focus))],
      amounts: answer ? { ...before, weekKm: roundDown(before.weekKm, "weekKm"), longestRunKm: roundDown(before.longestRunKm, "longestRunKm") } : null,
      choice: answer && {
        leads: answer.leads,
        runningPurpose: answer.running.purpose,
        strengthPurpose: answer.strengthPurpose,
        strengthFocus: { pullUps: answer.pullUps.focus, pushUps: answer.pushUps.focus, plankSeconds: answer.plank.focus },
        readyWhen: answer.readyWhen
      }
    };
  });
  return { weeks, blocks, notes };
}

function isTestWeek(week: SeasonFrameWeek): boolean {
  return week.events.some((event) => event.kind === "timed_5k");
}

function loadingWeeks(weeks: SeasonFrameWeek[]): number {
  return weeks.filter((week) => week.kind === "loading").length;
}

/** The first loading week repeats the block before, the last one is the new top. A lower top starts at once. */
function climb(from: number, to: number, rise: number, loading: number): number {
  return to <= from || loading <= 1 ? to : from + ((to - from) * Math.min(rise, loading - 1)) / (loading - 1);
}

const NAMES: Record<SeasonTrack, [name: string, unit: string]> = {
  weekKm: ["biggest week", " km"],
  longestRunKm: ["longest run", " km"],
  pullUps: ["pull-ups a week", ""],
  pushUps: ["push-ups a week", ""],
  plankSeconds: ["plank a week", " s"]
};

function answered(answer: SeasonBlockAnswer): SeasonAmounts {
  return {
    weekKm: answer.running.biggestWeekKm,
    longestRunKm: answer.running.longestRunKm,
    pullUps: answer.pullUps.weeklyReps,
    pushUps: answer.pushUps.weeklyReps,
    plankSeconds: answer.plank.weeklySeconds
  };
}

function withinLimits(answer: SeasonBlockAnswer, before: SeasonAmounts, step: { up: number; least: number }, limits: OutlineLimits, note: (text: string) => void): SeasonAmounts {
  const wanted = answered(answer);
  const top = { ...wanted };
  for (const track of SEASON_TRACKS) {
    const strength = track === "weekKm" || track === "longestRunKm" ? null : limits.strength[track];
    const most = Math.min(mostAfter(track, before[track], step.up), strength?.most ?? Number.POSITIVE_INFINITY, track === "longestRunKm" ? limits.longestRunKm : Number.POSITIVE_INFINITY);
    const least = Math.min(most, Math.max(step.least * before[track], strength?.least ?? 0));
    // The start is no round number, so a block that repeats it keeps it.
    if (wanted[track] > most) top[track] = Math.max(roundDown(most, track), Math.min(before[track], most));
    else if (wanted[track] < least) top[track] = Math.min(most, roundUp(least, track));
  }
  // The runs of a week: one longest, and the others at most three quarters of it.
  const holds = (longest: number) => longest * (1 + OUTLINE_LIMITS.otherRunShare * (limits.runsPerWeek - 1));
  if (top.weekKm > holds(top.longestRunKm)) top.weekKm = Math.max(1, roundDown(holds(top.longestRunKm), "weekKm"));
  const longestShare = longRunShare(limits.runsPerWeek) * top.weekKm;
  if (top.longestRunKm > longestShare) top.longestRunKm = roundDown(longestShare, "longestRunKm");

  for (const track of SEASON_TRACKS) {
    const [name, unit] = NAMES[track];
    if (Math.abs(top[track] - wanted[track]) >= OUTLINE_LIMITS.unit[track]) note(`${name} ${wanted[track]}${unit} became ${top[track]}${unit}.`);
  }
  return top;
}

/** A week as it is lived by someone on the lower side of every range, in the middle or on the upper side. */
type Lived = { monday: DayKey; low: number; mid: number; high: number; longest: number };
type Side = "low" | "mid" | "high";

/** The running of the outline week by week, each one inside the limits that follow from the weeks before it. */
function runningLine(history: SeasonHistoryWeek[], start: SeasonStart, limits: OutlineLimits) {
  const lived: Lived[] = history.filter((week) => !week.soFar)
    .map((week) => ({ monday: week.monday, low: week.km, mid: week.km, high: week.km, longest: week.longestRunKm }));
  const soFar = history.find((week) => week.soFar);
  const mean = (side: Side, weeks = lived.slice(-4)) => weeks.reduce((sum, week) => sum + week[side], 0) / Math.max(1, weeks.length);
  const cap = (side: Side) => {
    const reference = Math.max(lived.at(-1)?.[side] ?? 0, mean(side));
    return reference > 0 ? weeklyCapFrom(reference) : RUNNING_LIMITS.returningFromBreakCapKm;
  };
  let reached = { km: start.running.weeklyKm, longest: start.running.longestRunKm };

  /** The share of the weeks before the taper that this week may hold, or null when no day of it is near the race. */
  const raceShare = (monday: DayKey): number | null => {
    if (!limits.race) return null;
    const { day, postRaceDays } = limits.race;
    const phases = [0, 1, 2, 3, 4, 5, 6].map((offset) => phaseForDaysToRace(daysFrom(addDays(monday, offset), day), postRaceDays));
    return phases.every((phase) => phase === "normal") ? null : phases.reduce((sum, phase) => sum + TAPER_LIMITS.weeklyRatio[phase], 0) / phases.length;
  };
  const beforeTaper = () => {
    const from = addDays(limits.race!.day, -TAPER_LIMITS.taperDays);
    const weeks = lived.filter((week) => addDays(week.monday, 6) < from).slice(-4);
    return weeks.length >= 2 ? mean("mid", weeks) : start.running.weeklyKm;
  };

  const live = (week: SeasonFrameWeek, row: number, km: SeasonRange, mid: number, longest: number | null) => {
    // The first week is the current one: it holds at least what is already run.
    const done = row === 1 ? soFar?.km ?? 0 : 0;
    // Beside a race the runs are short. A timed 5K says nothing about the longest run: the weeks before it do.
    const usual = isTestWeek(week) ? 0 : longRunShare(limits.runsPerWeek) * mid;
    lived.push({ monday: week.monday, low: Math.max(km.low, done), mid: Math.max(mid, done), high: Math.max(km.high, done), longest: longest ?? usual });
    if (week.kind === "loading") reached = { km: mid, longest: longest ?? reached.longest };
  };
  const recentLongestKm = () => Math.max(0, ...lived.slice(-4).map((entry) => entry.longest)) || start.running.longestRunKm;

  const next = (week: SeasonFrameWeek, row: number, wanted: { km: number; longest: number }, kept: SeasonOutlineWeek | null): Pick<SeasonOutlineWeek, "km" | "longestRunKm"> => {
    if (kept?.km) {
      live(week, row, kept.km, (kept.km.low + kept.km.high) / 2, kept.longestRunKm);
      return { km: kept.km, longestRunKm: kept.longestRunKm };
    }
    const width = halfWidth(row);
    const share = raceShare(week.monday);
    const mostNearRace = share === null ? Number.POSITIVE_INFINITY : share * beforeTaper();
    const recentLongest = recentLongestKm();
    const tested = isTestWeek(week);
    let mid: number;
    let low: number;
    let high: number;
    let longest: number | null;
    if (week.kind === "loading") {
      // The first week is the current one: the start already keeps to what it can still hold.
      mid = Math.min(wanted.km, row === 1 ? Number.POSITIVE_INFINITY : cap("mid"), mostNearRace);
      const half = Math.max(width * mid, 1);
      low = Math.min(mid - half, row === 1 ? mid : cap("low"));
      high = Math.min(mid + half, Math.max(mid, cap("high")), mostNearRace);
      longest = tested ? null : Math.min(wanted.longest, RUNNING_LIMITS.longRunCapRatio * recentLongest, Math.max(RUNNING_LIMITS.easyRunMinimumKm, longRunShare(limits.runsPerWeek) * mid));
    } else if (week.kind === "easier") {
      const { weeklyKmTargetRatio, testWeekKm, longRunRatio } = RECOVERY_CYCLE.running;
      const reference = mean("mid");
      const roomForTest = tested && weeklyKmTargetRatio.high * reference < testWeekKm.high;
      // The other runs of a week with a timed 5K are easy ones.
      const holds = (testKm: number) => (tested ? testKm + (limits.runsPerWeek - 1) * OUTLINE_LIMITS.otherRunShare * recentLongest : Number.POSITIVE_INFINITY);
      high = Math.min(roomForTest ? testWeekKm.high : weeklyKmTargetRatio.high * reference, cap("mid"), holds(TEST_KM));
      low = Math.min(roomForTest ? testWeekKm.low : weeklyKmTargetRatio.low * reference, high, holds(TEST_MIN_KM));
      mid = (low + high) / 2;
      longest = tested ? null : longRunRatio * recentLongest;
    } else {
      high = Math.min(mostNearRace, cap("mid"));
      low = 0.8 * high;
      mid = (low + high) / 2;
      longest = week.kind === "taper" ? (TAPER_LIMITS.longRunRatio.taper_2w ?? 0.6) * recentLongest : null;
    }
    const km = { low: Math.max(0, roundDown(low, "weekKm")), high: Math.max(0, roundDown(high, "weekKm")) };
    live(week, row, km, mid, longest);
    return { km, longestRunKm: longest === null ? null : roundDown(longest, "longestRunKm") };
  };
  return { next, lastLoading: () => reached };
}

function strengthWeek(week: SeasonFrameWeek, row: number, wanted: (metric: GoalMetric) => number, limits: OutlineLimits): Record<GoalMetric, SeasonRange | null> {
  return Object.fromEntries(GOAL_METRICS.map((metric) => {
    const { least, most, set } = limits.strength[metric];
    if (most <= 0) return [metric, null];
    const loading = week.kind === "loading";
    const mid = wanted(metric) * (week.kind === "loading" ? 1 : OUTLINE_LIMITS.strengthShare[week.kind]);
    // A range narrower than one set leaves the weekly plan no choice.
    const half = Math.max(halfWidth(row) * mid, loading ? set : 0);
    const low = Math.max(roundDown(mid - half, metric), loading ? roundUp(least, metric) : 0);
    return [metric, { low, high: Math.max(low, roundDown(Math.min(mid + half, most), metric)) }];
  })) as Record<GoalMetric, SeasonRange | null>;
}

function halfWidth(row: number): number {
  return (OUTLINE_LIMITS.halfWidth.find(({ untilWeek }) => row <= untilWeek) ?? OUTLINE_LIMITS.halfWidth.at(-1)!).share;
}

/** Down to whole kilometres, half kilometres for the longest run, whole reps, five push-ups or ten seconds. */
export function roundDown(value: number, track: SeasonTrack): number {
  const unit = OUTLINE_LIMITS.unit[track];
  return Math.floor(value / unit + 1e-6) * unit;
}

function roundUp(value: number, track: SeasonTrack): number {
  const unit = OUTLINE_LIMITS.unit[track];
  return Math.ceil(value / unit - 1e-6) * unit;
}
