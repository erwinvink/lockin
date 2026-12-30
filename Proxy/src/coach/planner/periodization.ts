import { isRaceRun } from "./compute-training-signals";
import { highEffortOffPlan } from "./effort-flags";
import { isGoalTest, prescriptionEffort } from "./goal-metrics";
import { plural, round1 } from "./numbers";
import { QUALITY_RUN_KINDS } from "./running-phase-limits";
import { daysBetween, POST_RACE_STRENGTH_TEXT, postRaceDaysFor, SEASON_LIMITS } from "./season";
import { isTimedRun, type TestWeeks } from "./speed-goal";
import { dayOfMidnight, dayText, PLANNED_OFFSETS, trainingWeekAt, trainingWeekStarts } from "./training-weeks";
import type {
  BlockWeekClassification,
  BlockWeekSummary,
  CoachRequest,
  ContextState,
  PeriodizationContext,
  PlannedSession,
  RecoveryWeek,
  RecoveryWeekDone,
  RunSummary,
  TrainingLog
} from "./types";

/**
 * Planned recovery weeks on the plan-block calendar. A block week is a calendar
 * week, Monday to Sunday (training-weeks.ts). The nightly plan holds the six
 * days after today, so it often reaches into the next week: that week is judged
 * as well, with this week as it is planned, and each planned day follows the
 * rules of its own week (recovery-days.ts). A recovery week that is trained
 * through counts as a loading week, so the next one is a recovery week too.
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
 * the block only serve as a volume reference. A first week that began up to
 * three days before the plan is short by itself, so it never reads as low
 * volume.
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
  /** Which weeks hold a timed 5K (speed-goal.ts). */
  tests?: TestWeeks;
};

/** The local midnight a block week starts on (training-weeks.ts). */
type WeekStart = (week: number) => number;

const NO_TESTS: TestWeeks = { thisWeek: false, nextWeek: false, beyondPlan: false };

export function computePeriodization({ request, readinessState, tests = NO_TESTS }: PeriodizationInput): PeriodizationContext {
  const startOf = trainingWeekStarts(request);
  const weekStart = Date.parse(request.weekStart);
  const current = trainingWeekAt(request, weekStart);
  const base = { cycle: "3:1" as const };
  if (startOf === null || current === null) {
    return {
      ...base,
      blockWeek: null,
      loadingWeeksSinceRecovery: 0,
      lastUnloadingWeek: null,
      recoveryWeekDue: false,
      recoveryWeekReason: "No plan block start was sent, so planned recovery weeks are off; reactive offloads still apply.",
      lastLoadingWeekHardSets: null,
      recoveryWeeks: [],
      recentWeeks: []
    };
  }

  const currentWeek = current.week;
  const shortFirstWeek = Date.parse(request.planBlockStartedAt!) > startOf(1);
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
      data = collectWeek(index, startOf, runs, request.plannedSessions, request.trainingLogs, runCoverage, sessionCoverage, raceDate, postRaceDays);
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
    const summary = classifyWeek(data, dataFor, hybrid, plannedRecovery, shortFirstWeek && index === 1);
    summaries.push(summary);
    // Decide the next week from the weeks so far (planned recovery weeks are
    // recomputed this way, so past decisions are reproducible).
    const streak = loadingStreak(summaries);
    statusOf.set(index + 1, streak >= RECOVERY_CYCLE.loadingWeeksBeforeRecovery && !inRaceWindow(raceDate, postRaceDays, startOf(index + 1)) ? "recovery" : "loading");
  }

  const loadingWeeks = loadingStreak(summaries);
  const lastUnloading = [...summaries].reverse().find((summary) => UNLOADING.has(summary.classification)) ?? null;
  const since = lastUnloading
    ? `since the last unloading week (block week ${lastUnloading.blockWeek}: ${lastUnloading.note})`
    : "since the block start";
  const reference = referenceWeeks(currentWeek, dataFor, hybrid);
  const dueByCount = loadingWeeks >= RECOVERY_CYCLE.loadingWeeksBeforeRecovery;

  const backsOff = hybrid ? "Running and strength both back off together this week." : "Strength backs off this week.";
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
    reason = `${loadingWeeks} loading weeks ${since}: block week ${currentWeek} is a planned recovery week (3:1). ${backsOff}`;
  }

  const lastLoadingWeekHardSets = lastLoadingHardSets(dataFor, summaries);
  const daysOf = (week: number) => PLANNED_OFFSETS.filter((offset) => currentWeek + Math.floor((current.dayOfWeek + offset) / 7) === week);
  const recoveryWeeks: RecoveryWeek[] = due
    ? [{
        ...recoveryLimits(currentWeek, startOf, reference, dataFor, lastLoadingWeekHardSets, tests.thisWeek),
        reason,
        dayOffsets: daysOf(currentWeek),
        done: doneThisWeek(request, startOf(currentWeek), weekStart)
      }]
    : [];

  // The next week, with this one as it is planned: what is done, and what the plan in the app still holds.
  const nextDays = daysOf(currentWeek + 1);
  if (nextDays.length > 0) {
    const planned = thisWeekAsPlanned(request, runs, startOf(currentWeek), weekStart);
    weekData.set(currentWeek, collectWeek(currentWeek, startOf, planned.runs, planned.sessions, request.trainingLogs, runCoverage, sessionCoverage, raceDate, postRaceDays));
    const withThisWeek = [...summaries, classifyWeek(dataFor(currentWeek), dataFor, hybrid, statusOf.get(currentWeek) === "recovery", shortFirstWeek && currentWeek === 1)];
    const streak = loadingStreak(withThisWeek);
    if (streak >= RECOVERY_CYCLE.loadingWeeksBeforeRecovery && !inRaceWindow(raceDate, postRaceDays, startOf(currentWeek + 1))) {
      const monday = dayText(dayOfMidnight(startOf(currentWeek + 1), request.timeZone)!);
      recoveryWeeks.push({
        ...recoveryLimits(currentWeek + 1, startOf, referenceWeeks(currentWeek + 1, dataFor, hybrid), dataFor, lastLoadingHardSets(dataFor, withThisWeek), tests.nextWeek),
        ...(tests.beyondPlan ? { testBeyondPlan: true as const } : {}),
        reason: `${streak} loading weeks ${since}, this one included: block week ${currentWeek + 1}, from Monday ${monday}, is a planned recovery week (3:1). ${backsOff.replace("this week", "that week")}`,
        dayOffsets: nextDays
      });
    }
  }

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
    recoveryWeeks,
    recentWeeks: summaries.slice(-6)
  };
}

/** This week as it is going to be: the plan in the app for today and later counts as done, today's only when no run is done yet. */
function thisWeekAsPlanned(request: CoachRequest, runs: RunSummary[], start: number, today: number): { runs: RunSummary[]; sessions: PlannedSession[] } {
  const dayOf = (iso: string) => Math.round((Date.parse(iso) - today) / DAY_MS);
  const ranToday = runs.some((run) => Date.parse(run.completedAt) >= today);
  const isAhead = (session: PlannedSession) =>
    session.status === "planned" && dayOf(session.scheduledDate) >= 0 && dayOf(session.scheduledDate) < 7 + Math.round((start - today) / DAY_MS);
  const ahead = request.plannedSessions.filter(isAhead);
  return {
    runs: [
      ...runs,
      ...ahead
        .filter((session) => (session.discipline === "running" || session.runKind) && !(ranToday && dayOf(session.scheduledDate) === 0))
        // Read at noon: a clock change moves midnight across the edge of a week.
        .map((session) => ({ completedAt: new Date(Date.parse(session.scheduledDate) + DAY_MS / 2).toISOString(), distanceKm: session.distanceKm ?? 0, movingSeconds: 0, elevationGainM: 0, kind: session.runKind }))
    ],
    sessions: request.plannedSessions.map((session) => (ahead.includes(session) ? { ...session, status: "completed" } : session))
  };
}

/** What this week already holds: the runs before today, and the hard strength up to today (today's session is locked). Tests stand outside the hard limits. */
function doneThisWeek(request: CoachRequest, start: number, today: number): RecoveryWeekDone {
  const ran = (request.running?.recentRuns ?? []).filter((run) => Date.parse(run.completedAt) >= start && Date.parse(run.completedAt) < today);
  const hardSetsOf = (session: PlannedSession) =>
    (session.exercises ?? [])
      .filter((exercise) => HARD_LABELS.has(exercise.plannedEffortLabel ?? "") && !isGoalTest(prescriptionEffort(exercise)))
      .reduce((sum, exercise) => sum + Math.max(0, exercise.sets), 0);
  const hard = request.plannedSessions
    .filter((session) => {
      const at = Date.parse(session.scheduledDate);
      const isToday = Math.round((at - today) / DAY_MS) === 0;
      return at >= start && (isToday ? session.status !== "missed" : at < today && EXECUTED_STATUSES.has(session.status));
    })
    .map(hardSetsOf)
    .filter((sets) => sets > 0);
  return {
    runningKm: round1(ran.reduce((sum, run) => sum + Math.max(0, run.distanceKm), 0)),
    qualityRuns: ran.filter((run) => QUALITY_RUN_KINDS.has(run.kind ?? "") || run.kind === "race").length,
    hardStrengthSets: hard.reduce((sum, sets) => sum + sets, 0),
    hardStrengthSessions: hard.length
  };
}

/** The week starts inside the taper (21 days out) or the race's post-race window. */
function inRaceWindow(raceDate: number, postRaceDays: number, start: number): boolean {
  if (!Number.isFinite(raceDate)) return false;
  const daysToRace = daysBetween(start, raceDate);
  return daysToRace <= RECOVERY_CYCLE.taperDays && daysToRace >= -postRaceDays;
}

function collectWeek(
  index: number,
  startOf: WeekStart,
  runs: RunSummary[],
  sessions: PlannedSession[],
  logs: TrainingLog[],
  runCoverage: number,
  sessionCoverage: number,
  raceDate: number,
  postRaceDays: number
): WeekData {
  const [start, end] = [startOf(index), startOf(index + 1)];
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
  plannedRecovery: boolean,
  short: boolean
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
    if (!short && data.runningKm <= RECOVERY_CYCLE.lowVolumeRatio * runningRef) {
      return summary("low_volume", `${data.runningKm} km, at or below 80% of the ${runningRef} km average before it`);
    }
    return summary("loading", plannedRecovery ? `planned recovery week trained through (${data.runningKm} km)` : `${data.runningKm} km`);
  }
  if (!hybrid && strengthRef !== null) {
    if (!short && data.executedHardSets <= RECOVERY_CYCLE.strengthLowVolumeRatio * strengthRef) {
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
  index: number,
  startOf: WeekStart,
  reference: Reference,
  dataFor: (index: number) => WeekData,
  referenceHardSets: number | null,
  holdsTest: boolean
): RecoveryWeek {
  const { running, strength } = RECOVERY_CYCLE;
  const referenceKm = reference.runningKm !== null && reference.runningKm > 0 ? reference.runningKm : null;
  const roomForTest = referenceKm !== null && recoveryKm(referenceKm, holdsTest) > recoveryKm(referenceKm, false);
  const longest = Math.max(0, ...reference.weeks.map((week) => dataFor(week).longestRunKm));
  return {
    startsAt: new Date(startOf(index)).toISOString(),
    endsAt: new Date(startOf(index + 1)).toISOString(),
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
