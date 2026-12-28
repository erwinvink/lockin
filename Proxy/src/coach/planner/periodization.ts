import { isRaceRun } from "./compute-training-signals";
import { highEffortOffPlan } from "./effort-flags";
import { plural, round1 } from "./numbers";
import { daysBetween, POST_RACE_STRENGTH_TEXT, postRaceDaysFor, SEASON_LIMITS } from "./season";
import { isTimedRun } from "./speed-goal";
import type {
  BlockWeekClassification,
  BlockWeekSummary,
  CoachRequest,
  ContextState,
  PeriodizationContext,
  PlannedSession,
  RunSummary,
  TrainingLog
} from "./types";

/**
 * Planned recovery weeks on the plan-block calendar.
 *
 * Rule (3:1): after three loading weeks in a row, counted from the block
 * start or the last unloading week, the next block week is a recovery week:
 * running and strength back off together (strength alone for a
 * strength-only athlete). Ultra coaches commonly
 * use 3:1 (2:1 for older or heavier athletes); a hybrid athlete carries two
 * loads, so the shorter end of the 3-5 week range is the default.
 *
 * Stateless and deterministic: the decision for block week K depends only
 * on complete weeks before K, so every nightly re-plan inside K reaches the
 * same answer. A week counts as unloading when it was
 * - a reactive offload: pain >= 4 or very weak feedback (whole-body), and
 *   for a strength-only athlete also a deloaded session or three sessions
 *   rated RPE 9+ on work planned below very_hard (tests and planned
 *   near-max work rated as planned do not count). A hybrid athlete's count
 *   follows the shared load: strength effort ratings and deloaded strength
 *   sessions alone never reset it (one hard strength week would push the
 *   running recovery week out by weeks),
 * - taper, race or post-race (the race's post-race window, season.ts),
 * - a planned recovery week that was actually done lighter, or
 * - simply low volume (illness, travel): running at or below 80% of the four
 *   weeks before, or (strength only) hard sets at or below 60%.
 * Only the block's own weeks count as loading weeks; the four weeks before
 * the block only serve as a volume reference.
 */
export const RECOVERY_CYCLE = {
  loadingWeeksBeforeRecovery: 3,
  referenceWeeks: 4,
  /** A block week at or below 80% of the four weeks before counts as unloading. */
  lowVolumeRatio: 0.8,
  /** Days 2-7 of a planned recovery week at or below 90% of 6/7 of the reference: it was done. */
  executedRecoveryRatio: 0.9,
  /** Strength-only athletes: executed hard sets at or below 60% of the reference. */
  strengthLowVolumeRatio: 0.6,
  /** Below this weekly average the running volume does not classify a week. */
  minReferenceKm: 10,
  minReferenceHardSets: 3,
  maxScanWeeks: 10,
  /** How far back the app sends runs and planned sessions. */
  runHistoryDays: 70,
  sessionHistoryDays: 56,
  taperDays: SEASON_LIMITS.phaseUntilDays.taper,
  running: {
    weeklyKmCapRatio: 0.75,
    weeklyKmTargetRatio: { low: 0.6, high: 0.75 },
    /**
     * A timed 5K keeps its length (8 km with warm-up and cool-down) in a
     * recovery week. At a low volume 75% would not hold it, so that week has
     * room for the test and two to three easy runs of 3 km.
     */
    testWeekKm: { low: 14, high: 17 },
    longRunRatio: 0.7,
    maxQualityRuns: 1
  },
  strength: {
    hardSetRatio: 0.6,
    maxHardSessions: 1,
    maxGoalSetsPerExercise: 3
  }
} as const;

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
const HARD_LABELS = new Set(["hard", "very_hard", "max_output"]);
const EXECUTED_STATUSES = new Set(["completed", "partial", "deload"]);
const UNLOADING: ReadonlySet<BlockWeekClassification> = new Set([
  "recovery",
  "reactive_offload",
  "taper_or_race",
  "low_volume",
  "no_training"
]);

type WeekData = {
  index: number;
  start: number;
  end: number;
  runningCovered: boolean;
  strengthCovered: boolean;
  runningKm: number;
  /** Running in days 2-7: the part of a recovery week the recovery plan controls. */
  runningKmAfterDayOne: number;
  longestRunKm: number;
  plannedHardSets: number;
  executedHardSets: number;
  executedStrengthSessions: number;
  /** A timed 5K was run in this week. */
  tested: boolean;
  /** Pain >= 4 or very weak feedback: a reactive offload for every athlete. */
  wholeBodyReason: string | null;
  /** A deloaded session or three off-plan RPE 9+ sessions: a reactive offload for a strength-only athlete. */
  strengthReason: string | null;
  raceReason: string | null;
};

export type PeriodizationInput = {
  request: CoachRequest;
  readinessState: ContextState;
  now: Date;
  /** This week has a timed 5K, still to come or already run (speed-goal.ts). */
  holdsTest?: boolean;
};

export function computePeriodization({ request, readinessState, holdsTest = false }: PeriodizationInput): PeriodizationContext {
  const blockStart = typeof request.planBlockStartedAt === "string" ? Date.parse(request.planBlockStartedAt) : Number.NaN;
  const weekStart = Date.parse(request.weekStart);
  const base = { cycle: "3:1" as const, recoveryWeek: null };
  if (!Number.isFinite(blockStart) || !Number.isFinite(weekStart)) {
    return {
      ...base,
      blockWeek: null,
      loadingWeeksSinceRecovery: 0,
      lastUnloadingWeek: null,
      recoveryWeekDue: false,
      recoveryWeekReason: "No plan block start was sent, so planned recovery weeks are off; reactive offloads still apply.",
      lastLoadingWeekHardSets: null,
      recentWeeks: []
    };
  }

  const currentWeek = blockWeekIndex(blockStart, weekStart);
  const runs = (request.running?.recentRuns ?? []).filter((run) => Number.isFinite(Date.parse(run.completedAt)));
  const hybrid = Boolean(request.running);
  const runCoverage = Math.max(
    weekStart - RECOVERY_CYCLE.runHistoryDays * DAY_MS,
    runs.length >= 30 ? Math.min(...runs.map((run) => Date.parse(run.completedAt))) : Number.NEGATIVE_INFINITY
  );
  const sessionCoverage = weekStart - RECOVERY_CYCLE.sessionHistoryDays * DAY_MS;
  const raceDate = request.running ? Date.parse(request.running.raceGoal.raceDate) : Number.NaN;
  const postRaceDays = request.running ? postRaceDaysFor(request.running.raceGoal.distanceKm) : 0;

  const firstWeek = Math.max(1, currentWeek - RECOVERY_CYCLE.maxScanWeeks);
  const weekData = new Map<number, WeekData>();
  const dataFor = (index: number): WeekData => {
    let data = weekData.get(index);
    if (!data) {
      data = collectWeek(index, blockStart, runs, request.plannedSessions, request.trainingLogs, runCoverage, sessionCoverage, raceDate, postRaceDays);
      weekData.set(index, data);
    }
    return data;
  };

  const summaries: BlockWeekSummary[] = [];
  const statusOf = new Map<number, "recovery" | "loading">();
  for (let index = firstWeek; index < currentWeek; index += 1) {
    const data = dataFor(index);
    if (hybrid ? !data.runningCovered : !data.strengthCovered) continue;
    const plannedRecovery = statusOf.get(index) === "recovery";
    const summary = classifyWeek(data, dataFor, hybrid, plannedRecovery);
    summaries.push(summary);
    // Decide the next week from the weeks so far (planned recovery weeks are
    // recomputed this way, so past decisions are reproducible).
    const streak = loadingStreak(summaries);
    statusOf.set(index + 1, streak >= RECOVERY_CYCLE.loadingWeeksBeforeRecovery && !inRaceWindow(raceDate, postRaceDays, index + 1, blockStart) ? "recovery" : "loading");
  }

  const loadingWeeks = loadingStreak(summaries);
  const lastUnloading = [...summaries].reverse().find((summary) => UNLOADING.has(summary.classification)) ?? null;
  const since = lastUnloading
    ? `since the last unloading week (block week ${lastUnloading.blockWeek}: ${lastUnloading.note})`
    : "since the block start";
  const reference = referenceWeeks(currentWeek, dataFor, hybrid);
  const dueByCount = loadingWeeks >= RECOVERY_CYCLE.loadingWeeksBeforeRecovery;

  let due = false;
  let reason: string;
  const daysToRace = Number.isFinite(raceDate) ? daysBetween(weekStart, raceDate) : null;
  if (daysToRace !== null && daysToRace >= 0 && daysToRace <= RECOVERY_CYCLE.taperDays) {
    reason = `The race is ${plural(daysToRace, "day")} away: the taper takes the place of planned recovery weeks.`;
  } else if (daysToRace !== null && daysToRace < 0 && daysToRace >= -postRaceDays) {
    reason = `The race was ${plural(-daysToRace, "day")} ago: running recovers first while ${POST_RACE_STRENGTH_TEXT}; the post-race window replaces the planned recovery week.`;
  } else if (!dueByCount) {
    reason = `${plural(loadingWeeks, "loading week")} ${since}; a planned recovery week follows ${RECOVERY_CYCLE.loadingWeeksBeforeRecovery} loading weeks (3:1).`;
  } else if (readinessState === "recovery_needed") {
    // Overreaching is computed from strength logs and eases only the strength
    // week, so the planned recovery week still goes ahead for both.
    reason = `${loadingWeeks} loading weeks ${since}, but a computed recovery need (logged pain of 4 or more, or very weak feedback) already backs off this week.`;
  } else {
    due = true;
    reason = `${loadingWeeks} loading weeks ${since}: block week ${currentWeek} is a planned recovery week (3:1). ${hybrid ? "Running and strength both back off together this week." : "Strength backs off this week."}`;
  }

  const weekStartIso = new Date(blockStart + (currentWeek - 1) * WEEK_MS).toISOString();
  const weekEndIso = new Date(blockStart + currentWeek * WEEK_MS).toISOString();
  const lastLoadingWeekHardSets = lastLoadingHardSets(dataFor, summaries);
  return {
    ...base,
    blockWeek: currentWeek,
    loadingWeeksSinceRecovery: loadingWeeks,
    lastUnloadingWeek: lastUnloading
      ? { blockWeek: lastUnloading.blockWeek, startsAt: lastUnloading.startsAt, classification: lastUnloading.classification, note: lastUnloading.note }
      : null,
    recoveryWeekDue: due,
    recoveryWeekReason: reason,
    lastLoadingWeekHardSets,
    recoveryWeek: due ? recoveryLimits(weekStartIso, weekEndIso, reference, dataFor, lastLoadingWeekHardSets, holdsTest) : null,
    recentWeeks: summaries.slice(-6)
  };
}

function blockWeekIndex(blockStart: number, at: number): number {
  const days = Math.max(0, Math.round((at - blockStart) / DAY_MS));
  return Math.floor(days / 7) + 1;
}

function weekRange(index: number, blockStart: number): { start: number; end: number } {
  return { start: blockStart + (index - 1) * WEEK_MS, end: blockStart + index * WEEK_MS };
}

/** The week starts inside the taper (21 days out) or the race's post-race window. */
function inRaceWindow(raceDate: number, postRaceDays: number, index: number, blockStart: number): boolean {
  if (!Number.isFinite(raceDate)) return false;
  const daysToRace = daysBetween(weekRange(index, blockStart).start, raceDate);
  return daysToRace <= RECOVERY_CYCLE.taperDays && daysToRace >= -postRaceDays;
}

function collectWeek(
  index: number,
  blockStart: number,
  runs: RunSummary[],
  sessions: PlannedSession[],
  logs: TrainingLog[],
  runCoverage: number,
  sessionCoverage: number,
  raceDate: number,
  postRaceDays: number
): WeekData {
  const { start, end } = weekRange(index, blockStart);
  const raceDateIso = Number.isFinite(raceDate) ? new Date(raceDate).toISOString() : undefined;
  const within = (iso: string, from = start) => {
    const at = Date.parse(iso);
    return Number.isFinite(at) && at >= from && at < end;
  };
  const weekRuns = runs.filter((run) => within(run.completedAt));
  // Planned at the athlete's midnight, which moves an hour when the clocks change: counted in whole days.
  const weekSessions = sessions.filter((session) => Math.floor(Math.round((Date.parse(session.scheduledDate) - start) / DAY_MS) / 7) === 0);
  const strengthSessions = weekSessions.filter((session) => session.discipline !== "running" && (session.exercises ?? []).length > 0);
  const hardSets = (list: PlannedSession[]) =>
    list.reduce(
      (total, session) =>
        total + (session.exercises ?? []).filter((exercise) => HARD_LABELS.has(exercise.plannedEffortLabel ?? "")).reduce((sum, exercise) => sum + Math.max(0, exercise.sets), 0),
      0
    );
  const executed = strengthSessions.filter((session) => EXECUTED_STATUSES.has(session.status));

  const weekLogs = logs.filter((log) => within(log.completedAt));
  const deloads = weekSessions.filter((session) => session.status === "deload").length;
  const pain = weekLogs.find((log) => log.painLevel >= 4);
  const veryWeak = weekLogs.find((log) => log.fatigueLevel >= 9);
  const sessionsById = new Map(sessions.map((session) => [session.id, session]));
  const veryHard = weekLogs.filter((log) => highEffortOffPlan(log, sessionsById.get(log.sessionId)?.exercises)).length;
  const wholeBodyReason = pain ? `pain ${pain.painLevel}/10 logged` : veryWeak ? "very weak session feedback" : null;
  const strengthReason = deloads > 0
    ? `${plural(deloads, "session")} deloaded`
    : veryHard >= 3
      ? `${veryHard} sessions at RPE 9 or higher`
      : null;

  // By where the week starts: the race inside it, a start 21 days or less
  // before the race (taper), or a start inside the race's post-race window.
  let raceReason: string | null = null;
  if (Number.isFinite(raceDate)) {
    const daysFromStart = daysBetween(start, raceDate);
    if (daysFromStart >= 0 && daysFromStart < 7) raceReason = "race week";
    else if (daysFromStart >= 7 && daysFromStart <= RECOVERY_CYCLE.taperDays) raceReason = "taper";
    else if (daysFromStart < 0 && daysFromStart >= -postRaceDays) raceReason = "post-race";
  }

  return {
    index,
    start,
    end,
    runningCovered: start >= runCoverage,
    strengthCovered: start >= sessionCoverage,
    runningKm: round1(weekRuns.reduce((total, run) => total + Math.max(0, run.distanceKm), 0)),
    runningKmAfterDayOne: round1(
      weekRuns.filter((run) => within(run.completedAt, start + DAY_MS)).reduce((total, run) => total + Math.max(0, run.distanceKm), 0)
    ),
    // A race is demonstrated capacity, never the recovery week's long-run reference.
    longestRunKm: Math.max(0, ...weekRuns.filter((run) => !isRaceRun(run, raceDateIso)).map((run) => run.distanceKm)),
    plannedHardSets: hardSets(strengthSessions),
    executedHardSets: hardSets(executed),
    executedStrengthSessions: executed.length,
    tested: weekSessions.some((session) => isTimedRun(session) && (session.status === "completed" || session.status === "partial")),
    wholeBodyReason,
    strengthReason,
    raceReason
  };
}

type Reference = { runningKm: number | null; hardSets: number | null; weeks: number[] };

/** The average of the (up to) four covered weeks before `index`, pre-block weeks included. */
function referenceWeeks(index: number, dataFor: (index: number) => WeekData, hybrid: boolean): Reference {
  const weeks: WeekData[] = [];
  for (let offset = 1; offset <= RECOVERY_CYCLE.referenceWeeks; offset += 1) {
    const data = dataFor(index - offset);
    if (hybrid ? data.runningCovered : data.strengthCovered) weeks.push(data);
  }
  if (weeks.length < 2) return { runningKm: null, hardSets: null, weeks: weeks.map((week) => week.index) };
  return {
    runningKm: round1(weeks.reduce((total, week) => total + week.runningKm, 0) / weeks.length),
    hardSets: round1(weeks.reduce((total, week) => total + week.executedHardSets, 0) / weeks.length),
    weeks: weeks.map((week) => week.index)
  };
}

function classifyWeek(
  data: WeekData,
  dataFor: (index: number) => WeekData,
  hybrid: boolean,
  plannedRecovery: boolean
): BlockWeekSummary {
  const reference = referenceWeeks(data.index, dataFor, hybrid);
  const summary = (classification: BlockWeekClassification, note: string): BlockWeekSummary => ({
    blockWeek: data.index,
    startsAt: new Date(data.start).toISOString(),
    runningKm: hybrid ? data.runningKm : null,
    hardStrengthSets: data.executedHardSets,
    classification,
    note,
    ...(plannedRecovery ? { plannedRecovery: true as const } : {})
  });

  // A hybrid athlete's week unloads on whole-body signals only; strength
  // effort ratings and deloads alone leave the running load counted.
  const reactiveReason = hybrid ? data.wholeBodyReason : (data.strengthReason ?? data.wholeBodyReason);
  if (reactiveReason) return summary("reactive_offload", `reactive offload: ${reactiveReason}`);
  if (data.raceReason) return summary("taper_or_race", data.raceReason);

  const runningRef = hybrid && reference.runningKm !== null && reference.runningKm >= RECOVERY_CYCLE.minReferenceKm ? reference.runningKm : null;
  const strengthRef = reference.hardSets !== null && reference.hardSets >= RECOVERY_CYCLE.minReferenceHardSets ? reference.hardSets : null;

  if (plannedRecovery) {
    const { executedRecoveryRatio, running } = RECOVERY_CYCLE;
    const done = runningRef !== null
      ? data.runningKmAfterDayOne <= (executedRecoveryRatio / running.weeklyKmCapRatio) * (6 / 7) * recoveryKm(runningRef, data.tested)
      : strengthRef !== null
        ? data.executedHardSets <= 0.8 * strengthRef
        : true;
    if (done) return summary("recovery", "planned recovery week, done lighter");
  }

  if (runningRef !== null) {
    if (data.runningKm <= RECOVERY_CYCLE.lowVolumeRatio * runningRef) {
      return summary("low_volume", `${data.runningKm} km, at or below 80% of the ${runningRef} km average before it`);
    }
    return summary("loading", plannedRecovery ? `planned recovery week trained through (${data.runningKm} km)` : `${data.runningKm} km`);
  }
  if (!hybrid && strengthRef !== null) {
    if (data.executedHardSets <= RECOVERY_CYCLE.strengthLowVolumeRatio * strengthRef) {
      return summary("low_volume", `${data.executedHardSets} hard sets, at or below 60% of the ${strengthRef} average before it`);
    }
    return summary("loading", `${data.executedHardSets} hard sets`);
  }
  const trained = data.runningKm > 0 || data.executedStrengthSessions > 0;
  return trained
    ? summary("loading", hybrid ? `${data.runningKm} km (no steady base to compare yet)` : plural(data.executedStrengthSessions, "strength session"))
    : summary("no_training", "no training logged");
}

function loadingStreak(summaries: BlockWeekSummary[]): number {
  let streak = 0;
  for (let index = summaries.length - 1; index >= 0; index -= 1) {
    if (summaries[index].classification !== "loading") break;
    streak += 1;
  }
  return streak;
}

/**
 * Hard strength sets prescribed in the last loading week, when 3 or more:
 * the reference for the hard-set cap of a planned recovery week (60%) and of
 * an overreaching week (70%, strength-phase.ts).
 */
function lastLoadingHardSets(dataFor: (index: number) => WeekData, summaries: BlockWeekSummary[]): number | null {
  const lastLoading = [...summaries].reverse().find((summary) => summary.classification === "loading");
  const hardSets = lastLoading ? dataFor(lastLoading.blockWeek).plannedHardSets : null;
  return hardSets !== null && hardSets >= RECOVERY_CYCLE.minReferenceHardSets ? hardSets : null;
}

/** The most km of a recovery week: 75% of the reference, or the room a timed 5K needs. */
function recoveryKm(referenceKm: number, holdsTest: boolean): number {
  const { weeklyKmCapRatio, testWeekKm } = RECOVERY_CYCLE.running;
  return Math.max(referenceKm * weeklyKmCapRatio, holdsTest ? testWeekKm.high : 0);
}

function recoveryLimits(
  startsAt: string,
  endsAt: string,
  reference: Reference,
  dataFor: (index: number) => WeekData,
  referenceHardSets: number | null,
  holdsTest: boolean
): NonNullable<PeriodizationContext["recoveryWeek"]> {
  const { running, strength } = RECOVERY_CYCLE;
  const referenceKm = reference.runningKm !== null && reference.runningKm > 0 ? reference.runningKm : null;
  const roomForTest = referenceKm !== null && recoveryKm(referenceKm, holdsTest) > recoveryKm(referenceKm, false);
  const longest = Math.max(0, ...reference.weeks.map((index) => dataFor(index).longestRunKm));
  return {
    startsAt,
    endsAt,
    referenceWeeklyKm: referenceKm,
    weeklyKmCap: referenceKm === null ? null : round1(recoveryKm(referenceKm, holdsTest)),
    targetWeeklyKm:
      referenceKm === null
        ? null
        : roomForTest
          ? { ...running.testWeekKm }
          : { low: round1(referenceKm * running.weeklyKmTargetRatio.low), high: round1(referenceKm * running.weeklyKmTargetRatio.high) },
    ...(roomForTest ? { roomForTest: true as const } : {}),
    longRunCapKm: longest > 0 ? round1(longest * running.longRunRatio) : null,
    maxQualityRuns: running.maxQualityRuns,
    referenceHardStrengthSets: referenceHardSets,
    hardStrengthSetCap: referenceHardSets !== null ? Math.floor(referenceHardSets * strength.hardSetRatio + 1e-9) : null,
    maxHardStrengthSessions: strength.maxHardSessions,
    maxGoalSetsPerExercise: strength.maxGoalSetsPerExercise
  };
}
