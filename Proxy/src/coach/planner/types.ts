import type { HeldBackBy } from "./season-distance";

export type ExerciseKind =
  | "pullUp"
  | "negativePullUp"
  | "bandAssistedPullUp"
  | "invertedRow"
  | "scapularPull"
  | "deadHang"
  | "archerPullUp"
  | "lSitPullUp"
  | "weightedPullUp"
  | "pushUp"
  | "inclinePushUp"
  | "kneePushUp"
  | "pikePushUp"
  | "diamondPushUp"
  | "declinePushUp"
  | "deficitPushUp"
  | "archerPushUp"
  | "weightedPushUp"
  | "plank"
  | "sidePlank"
  | "longLeverPlank"
  | "rkcPlank"
  | "splitSquat"
  | "calfRaise"
  | "dumbbellHinge"
  | "weightedPlank"
  | "hollowHold"
  | "shoulderMobility";

export type SessionFocus = "pull" | "push" | "core" | "mixed" | "recovery";
export type ContextState = "building" | "plateau" | "overreaching" | "recovery_needed" | "insufficient_history";
export type EffortLabel = "light" | "medium" | "hard" | "very_hard" | "max_output";
export type EffortStimulus = "recovery" | "technique" | "volume" | "strength" | "test";

export type PlannedEffort = {
  label: EffortLabel;
  targetRPE: number;
  targetRIR: number;
  stimulus: EffortStimulus;
  reason: string;
};

export type CoachRequest = {
  userId?: string;
  model: string;
  /** The athlete's IANA time zone (e.g. "Europe/Amsterdam"); optional for old clients. */
  timeZone?: string;
  baseline: { pullUps: number; pushUps: number; plankSeconds: number };
  goals: { pullUps: number; pushUps: number; plankSeconds: number };
  profileNotes: string;
  weekStart: string;
  weeklySessions: number;
  trainingDays?: string[];
  trainingDayOffsets?: number[];
  equipment: string[];
  /** Exercise names the app can show and log (newer apps); older apps get the legacy nine. */
  supportedExercises?: string[];
  targetDate: string;
  trainingLogs: TrainingLog[];
  plannedSessions: PlannedSession[];
  /**
   * Runs of the last days that were still planned when the app last spoke, kept
   * by the nightly plan (auto-plan.ts): whether they were run is not known, but
   * what was planned for those days is.
   */
  unreportedSessions?: PlannedSession[];
  /**
   * Every finished strength test, and per goal exercise the best set since the
   * last one (newer apps). The logs and sessions above only reach back a few
   * months; these results count until a newer test (strength-level.ts).
   */
  strengthResults?: StrengthResult[];
  /** Local midnight the current plan block began (ISO-8601); optional for old clients. */
  planBlockStartedAt?: string;
  /**
   * Which plan block this is, in the app's own words (newer apps). The plan
   * that is made carries it back, so the app never takes in one that was made
   * for the block before.
   */
  planBlockId?: string;
  /** When the plan whose future sessions are in plannedSessions was generated (newer apps). */
  currentPlanGeneratedAt?: string;
  running?: RunningRequest;
};

export type TrainingLog = {
  id?: string;
  sessionId: string;
  completedAt: string;
  pullUps: number;
  pushUps: number;
  plankSeconds: number;
  loggedPullUps: boolean;
  loggedPushUps: boolean;
  loggedPlankSeconds: boolean;
  rpe: number;
  painLevel: number;
  fatigueLevel: number;
  perceivedEffort?: number;
  plannedRPE?: number;
  actualRPE?: number;
  rpeDelta?: number;
  rpeSummary?: string;
  plannedEffortLabel?: EffortLabel;
  plannedEffortReason?: string;
  howYouFeltScore?: number;
  howYouFelt?: "very_weak" | "weak" | "normal" | "strong" | "very_strong";
  /** Context only: the athlete did clearly more than the session planned (delivered-work.ts). */
  didMoreThanPlanned?: boolean;
  /** Context only: "more than planned: 38 push-ups against 10 planned", or the shortfall. */
  deliveredVsPlan?: string;
  notes: string;
};

export type StrengthResult = {
  metric: "pullUps" | "pushUps" | "plankSeconds";
  /** The day it was trained, as its local midnight (ISO-8601). */
  date: string;
  /** Reps, or seconds for the plank. */
  value: number;
  kind: "test" | "set";
};

export type PlannedSession = {
  id: string;
  scheduledDate: string;
  title: string;
  focus: SessionFocus;
  status: string;
  exercises?: PlannedExercisePrescription[];
  /** "running" for planned runs; older apps send nothing (strength assumed when exercises exist). */
  discipline?: "strength" | "running";
  /** Planned runs only (newer apps): what the planner prescribed. */
  runKind?: string;
  distanceKm?: number;
  elevationMeters?: number;
  durationMinutes?: number;
  target?: RunTarget;
  zone?: string;
  steps?: RunStep[];
};

export type PlannedExercisePrescription = {
  exercise: ExerciseKind;
  sets: number;
  targetReps: number;
  targetSeconds: number;
  /** Rest between the sets (newer apps). */
  restSeconds?: number;
  plannedEffortLabel?: EffortLabel;
  plannedEffortStimulus?: EffortStimulus;
};

export type MetricSummary = {
  count: number;
  best: number | null;
  latest: number | null;
};

export type MonthSummary = {
  month: string;
  isPartial: boolean;
  logCount: number;
  pullUps: MetricSummary;
  pushUps: MetricSummary;
  plankSeconds: MetricSummary;
  averageRPE: number | null;
  averagePerceivedEffort?: number | null;
  maxPain: number;
  maxFatigue: number;
  worstHowYouFelt?: "very_weak" | "weak" | "normal" | "strong" | "very_strong" | null;
};

export type TrendSummary = {
  pullUpsDelta: number | null;
  pushUpsDelta: number | null;
  plankSecondsDelta: number | null;
  logCountDelta: number;
  label: "improving" | "flat" | "declining" | "insufficient_history";
};

/** Best of the last N days against the best of the N days before (see summarizeRollingTrend). */
export type RollingTrendSummary = TrendSummary & {
  windowDays: number;
  recent: RollingWindowSummary;
  previous: RollingWindowSummary;
  /**
   * Metrics whose lower recent numbers only followed a lighter plan (every
   * recent log met or beat its planned target): not a decline, so not counted.
   */
  lowerNumbersFollowLighterPlan?: Array<"pullUps" | "pushUps" | "plankSeconds">;
  /**
   * Metrics whose lower recent numbers came with fewer than two results
   * below their plan (one off day, or logs without a plan): not a decline.
   */
  lowerNumbersWithoutRepeatedShortfall?: Array<"pullUps" | "pushUps" | "plankSeconds">;
};

export type RollingWindowSummary = {
  from: string;
  to: string;
  logCount: number;
  pullUps: number | null;
  pushUps: number | null;
  plankSeconds: number | null;
};

export type RPECalibrationSummary = {
  recentPlannedLogCount: number;
  averageDeltaLast5: number | null;
  abovePlanBy2Count: number;
  belowPlanBy2Count: number;
  latestSummary: string | null;
};

export type CoachContext = {
  profile: {
    baseline: CoachRequest["baseline"];
    goals: CoachRequest["goals"];
    profileNotes: string;
    weekStart: string;
    weeklySessions: number;
    trainingDays: string[];
    trainingDayOffsets: number[];
    equipment: string[];
    targetDate: string;
    /** Exercises the app supports; absent in hand-built contexts (then the full catalog). */
    supportedExercises?: ExerciseKind[];
  };
  history: {
    last5Logs: TrainingLog[];
    rpeCalibration: RPECalibrationSummary;
    currentPartialMonth: MonthSummary;
    lastFullMonth: MonthSummary;
    previousFullMonth: MonthSummary;
    twoFullMonthTrend: TrendSummary;
    /** Plateau and decline evidence: the last 21 days against the 21 before (logs since the block start). */
    rollingTrend?: RollingTrendSummary;
    /** The current level: the last test, or the baseline without one, and any better set since (strength-level.ts). */
    bestRecentTests: {
      pullUps: number | null;
      pushUps: number | null;
      plankSeconds: number | null;
    };
    /** Every finished test, the oldest first; absent before the first one. */
    strengthTests?: Partial<Record<"pullUps" | "pushUps" | "plankSeconds", Array<{ day: string; result: number }>>>;
    /** Higher bests logged before the current block (context only). */
    bestBeforeBlock?: {
      blockStartedAt: string;
      pullUps: number | null;
      pushUps: number | null;
      plankSeconds: number | null;
      note: string;
    };
  };
  adherence: {
    /** All planned sessions in the request window, including future sessions. */
    planned: number;
    /** Sessions scheduled up to now; future work is excluded from adherence judgement. */
    due?: number;
    future?: number;
    completed: number;
    partial?: number;
    missed: number;
    missedLast14Days?: number;
    deload: number;
    /** Sessions from before today still marked planned (overdue). */
    pending?: number;
    /** Today's sessions not done yet: open all day, outside the score. */
    pendingToday?: number;
    adherenceScorePct?: number | null;
  };
  plannedWork: {
    todaySessions: Array<{
      id: string;
      title: string;
      status: string;
      focus: SessionFocus;
      scheduledDate: string;
      /** The hardest planned effort of a strength session today (absent when none is planned). */
      hardestEffort?: EffortLabel;
    }>;
    recentGoalTargets: {
      pullUps: PlannedGoalTrend;
      pushUps: PlannedGoalTrend;
      plankSeconds: PlannedGoalTrend;
    };
    recentGoalPerformance?: {
      pullUps: RecentGoalPerformance;
      pushUps: RecentGoalPerformance;
      plankSeconds: RecentGoalPerformance;
    };
  };
  readiness: {
    state: ContextState;
    riskFlags: string[];
    /** Why readiness is overreaching, in one plain sentence (effort-flags.ts, or a decline below plan). */
    reason?: string;
    /**
     * Effort above plan without a second marker (calibrate): these goal
     * metrics hold, with no progression and no extra set; readiness stays normal.
     */
    calibration?: { metrics: Array<"pullUps" | "pushUps" | "plankSeconds">; reason: string };
  };
  running?: RunningContext;
  garmin?: { wellness: CoachWellnessDay[] };
  /** Present when the app sent planBlockStartedAt. */
  block?: PlanBlockContext;
  /** Planned recovery weeks (computed from the request; absent in hand-built contexts). */
  periodization?: PeriodizationContext;
  /** The plan made earlier for the coming days, and what changed since (plan continuity). */
  currentPlan?: CurrentPlanContext;
  /**
   * Runs the current plan has for today (offset 0, locked), when not done
   * yet; today's done runs are in running.recentRuns. They count toward the
   * week's running floors (running-guardrails.ts).
   */
  todayPlannedRuns?: CurrentPlanRun[];
  /**
   * Race state, phase and emphasis (computed from the request; absent in
   * hand-built contexts). Read it with `contextSeason(context)` (season.ts),
   * which computes it when it is absent.
   */
  season?: Season;
};

/** The race's time goal as paces, computed so no prompt has to do arithmetic. */
export type TimeGoal = {
  goalTime: string;
  goalPacePerKm: string;
  /** Null when the athlete gave no time. */
  currentTime: string | null;
  currentPacePerKm: string | null;
  /** The current time was run as a timed effort in the last 12 weeks: only then does it set interval pace. */
  currentIsMeasured: boolean;
  secondsToGain: number | null;
  /** Every timed 5K so far, the oldest first; absent before the first one. */
  timed5Ks?: Array<{ day: string; time: string }>;
};

export type SpeedFocus = "aerobic_base" | "threshold" | "speed" | "test";

/** Where a speed goal's 12-week training block stands (speed-goal.ts). */
export type SpeedBlock = {
  focus: SpeedFocus;
  /** Which 12-week block of this plan, 1-based. */
  block: number;
  weekOfBlock: number;
  weeksInBlock: number;
  /** A timed 5K belongs in the coming days and has not been run yet. */
  testDue: boolean;
  /** With testDue: the first running day inside the test's week. */
  testFromDayOffset?: number;
  /** The timed 5K of this training week was run, or is set for today. */
  testedThisWeek: boolean;
  reason: string;
};

export type RaceState = "upcoming" | "recent" | "none";
export type SeasonPhase = "general_preparation" | "base" | "build" | "peak" | "taper" | "transition";
export type SeasonEmphasis = "transition" | "strength_led" | "balanced" | "run_led" | "taper";

/** Where the athlete stands in the running season (season.ts). */
export type Season = {
  /** "recent": inside the post-race window of the stored race. */
  raceState: RaceState;
  /** The stored race's name; null without a race or with a blank name (printed as "your race"). */
  raceName: string | null;
  /** Upcoming races only; 0 on race day. */
  daysToRace: number | null;
  /** After the race: inside the window and after it. */
  daysSinceRace: number | null;
  /** The post-race window of the stored race in days (0 without a race). */
  postRaceDays: number;
  phase: SeasonPhase;
  emphasis: SeasonEmphasis;
  /** One plain sentence for the prompts. */
  reason: string;
  /** A race of 10 km or shorter: speed decides it, so the 5K reference applies. */
  speedGoal?: true;
  /** The current 12-week block of a speed goal while the race is more than 16 weeks away. */
  speedBlock?: SpeedBlock;
};

export type CurrentPlanRun = {
  dayOffset: number;
  title: string;
  kind: string | null;
  distanceKm: number | null;
  elevationMeters: number | null;
  target: RunTarget | null;
  /** The run's legs in words (run-steps.ts); null from an app that does not send them. */
  workout: string | null;
};

export type CurrentPlanStrengthSession = {
  dayOffset: number;
  title: string;
  focus: SessionFocus;
  hardestEffort: EffortLabel | null;
  goalWork: Array<{ exercise: string; sets: number; target: number; restSeconds?: number; effort: string | null; stimulus: string | null }>;
};

export type CurrentPlanContext = {
  /** When that plan was generated; null when unknown (then the last day counts). */
  generatedAt: string | null;
  /** "app": the planned sessions the app sent; "auto_plan": a newer plan from the auto-plan store. */
  source: "app" | "auto_plan";
  runs: CurrentPlanRun[];
  strengthSessions: CurrentPlanStrengthSession[];
  /** Computed reasons the plan may change; empty means keep it. */
  changeSignals: string[];
  keepUnlessChanged: boolean;
  rule: string;
};

export type BlockWeekClassification = "loading" | "recovery" | "reactive_offload" | "taper_or_race" | "low_volume" | "no_training";

/** One complete plan-block week as the recovery-week rule read it. */
export type BlockWeekSummary = {
  blockWeek: number;
  startsAt: string;
  runningKm: number | null;
  hardStrengthSets: number;
  classification: BlockWeekClassification;
  note: string;
  /** The week was a planned recovery week (3:1), whatever it turned out to be. */
  plannedRecovery?: true;
};

/** Planned recovery weeks (3:1) on the plan-block calendar; see periodization.ts. */
export type PeriodizationContext = {
  cycle: "3:1";
  /** Block week of weekStart (1-based); null without a block start. */
  blockWeek: number | null;
  /** Loading weeks in a row since the block start or the last unloading week. */
  loadingWeeksSinceRecovery: number;
  lastUnloadingWeek: { blockWeek: number; startsAt: string; classification: BlockWeekClassification; note: string } | null;
  recoveryWeekDue: boolean;
  recoveryWeekReason: string;
  /**
   * Hard strength sets prescribed in the last loading week (when 3 or more):
   * the reference for the recovery week's and an overreaching week's hard-set
   * cap. Absent in hand-built contexts (no reference).
   */
  lastLoadingWeekHardSets?: number | null;
  /**
   * The recovery weeks that today or the planned days are in, the earliest
   * first: none or one, and two when this one was trained through and the next
   * one is light as well. The limits of each hold on its own days only.
   */
  recoveryWeeks: RecoveryWeek[];
  recentWeeks: BlockWeekSummary[];
};

/** One planned recovery week with its limits. */
export type RecoveryWeek = {
  startsAt: string;
  endsAt: string;
  /** Why it is one, for the planners (recoveryWeekReason when it is this week). */
  reason?: string;
  /** The planned offsets (1-6) inside it; none on its last day. Absent in hand-built contexts: all of them. */
  dayOffsets?: number[];
  /** What it already holds, when it is this week. */
  done?: RecoveryWeekDone;
  /** Average weekly km of the four block weeks before this one. */
  referenceWeeklyKm: number | null;
  weeklyKmCap: number | null;
  targetWeeklyKm: { low: number; high: number } | null;
  /** The km were raised above 75% so that the timed 5K of this week fits. */
  roomForTest?: true;
  /** Its timed 5K lies after the planned days, which leave room for it. */
  testBeyondPlan?: true;
  longRunCapKm: number | null;
  maxQualityRuns: number;
  /** Hard strength sets prescribed in the last loading week. */
  referenceHardStrengthSets: number | null;
  hardStrengthSetCap: number | null;
  maxHardStrengthSessions: number;
  maxGoalSetsPerExercise: number;
};

/** What a recovery week that is under way already holds: running and quality runs before today, hard strength with today's session. */
export type RecoveryWeekDone = { runningKm: number; qualityRuns: number; hardStrengthSets: number; hardStrengthSessions: number };

/** Where the planned week sits in the athlete's current plan block. */
export type PlanBlockContext = {
  startedAt: string;
  /** Whole weeks from the block start to weekStart, 1-based. */
  weekInBlock: number;
};

export type PlannedGoalTrend = {
  latestTarget: number | null;
  latestVolume: number | null;
  flatCount: number;
  latestDate: string | null;
  /** Top working prescription of the latest past week (tests excluded). */
  latestWorkingTarget?: number | null;
  latestWorkingSets?: number | null;
  latestWorkingDate?: string | null;
  /** Absent when the app did not send it. */
  latestWorkingRestSeconds?: number;
};

export type RecentGoalPerformance = {
  latestLoggedBest: number | null;
  prescribedTarget: number | null;
  prescribedSets: number | null;
  delta: number | null;
  clean: boolean | null;
  /**
   * The latest result was clearly more than planned (delivered-work.ts): the
   * athlete chose to do more, so the next week plans from the level shown.
   */
  overDelivered?: boolean | null;
  consecutiveCleanCompletionsAtStandard: number;
  completedAt: string | null;
  latestTestDate: string | null;
  /** The plan block start: the baseline set there counts as a fresh test for test spacing. */
  baselineSetAt?: string | null;
};

export type WeeklyPlan = {
  summary: string;
  contextState: ContextState;
  safetyFlags: string[];
  sessions: Array<{
    title: string;
    dayOffset: number;
    focus: SessionFocus;
    plannedEffort: PlannedEffort;
    purpose: string;
    estimatedDurationMinutes: number;
    progressionRationale: string;
    safetyNotes: string[];
    loggingFieldsRequired: Array<"pullUps" | "pushUps" | "plankSeconds">;
    exercises: Array<{
      exercise: ExerciseKind;
      sets: number;
      reps: number;
      seconds: number;
      restSeconds: number;
      intensity: string;
      plannedEffort: PlannedEffort;
    }>;
  }>;
};

export type CoachVerdict = {
  headline: string;
  summary: string;
  latestChange: string;
  recommendation: string;
  runningRead: string;
  strengthRead: string;
  nextStep: string;
  watchItems: string[];
  shouldUpdatePlan: boolean;
  contextState: ContextState;
  safetyFlags: string[];
  evaluation?: CoachEvaluation;
  snapshot?: CoachSnapshot;
};

export type CoachEvaluationStatus = "ahead" | "on_track" | "watch" | "behind" | "needs_recovery";
export type CoachAdherenceBand = "excellent" | "on_track" | "watch" | "behind" | "not_enough_due_sessions";
export type CoachProgressState = "improving" | "holding" | "declining" | "not_enough_data";
export type CoachPlanDecisionAction = "keep_plan" | "gate_intensity" | "update_plan" | "recovery_first";

export type CoachEvaluation = {
  status: CoachEvaluationStatus;
  statusLabel: string;
  adherence: {
    standardPct: 80;
    band: CoachAdherenceBand;
    completedPct: number | null;
    dueSessions: number;
    completedSessions: number;
    partialSessions: number;
    deloadSessions: number;
    missedSessions: number;
    futureSessionsExcluded: number;
    rationale: string;
  };
  readiness: {
    state: ContextState;
    painOrFatigueFlag: boolean;
    hrvGate: "ok-for-hard" | "favor-easy" | null;
    trainingReadiness: number | null;
    riskFlags: string[];
    rationale: string;
  };
  progress: {
    state: CoachProgressState;
    trendLabel: TrendSummary["label"];
    flatGoalMetrics: string[];
    rationale: string;
  };
  planDecision: {
    action: CoachPlanDecisionAction;
    shouldUpdatePlan: boolean;
    rationale: string;
  };
  nextAction: string;
};

export type CoachSnapshot = {
  version: 1;
  generatedAt: string;
  status: CoachEvaluationStatus;
  statusLabel: string;
  adherencePct: number | null;
  readinessState: ContextState;
  planDecision: CoachPlanDecisionAction;
  shouldUpdatePlan: boolean;
  nextAction: string;
  facts: string[];
};

export type RunKind = "easy" | "long" | "recovery" | "hills" | "tempo" | "intervals";

/**
 * Watch target for a run. The model only writes "pace" or "hr"; the proxy
 * writes "none" (low 0, high 0) when it drops an implausible target, which
 * the app and the Garmin sidecar treat as an effort-based run.
 */
export type RunTarget = { type: "pace" | "hr" | "none"; low: number; high: number };

/**
 * One line of a run as the planner writes it, by distance or by time (the
 * other is 0). "run" is at the run's target. The jog is the easy running
 * after a repetition.
 */
export type RunWorkoutLine = {
  part: "warmup" | "run" | "strides" | "cooldown";
  repeats: number;
  meters: number;
  seconds: number;
  jogMeters: number;
  jogSeconds: number;
};

/**
 * One leg of a run, the same in the app and on the watch. "run" (easy
 * running) and "work" (a quality run's repetitions or main block) are at the
 * run's target. With `seconds` it ends on time and `meters` is an estimate.
 */
export type RunStep = { kind: "warmup" | "run" | "work" | "stride" | "recover" | "cooldown"; meters: number; seconds?: number };

/** One leg of a structured run, or one kilometre ("run") of a steady one, as the watch recorded it; averageHr is 0 when it had none. */
export type RunLap = { kind: "warmup" | "run" | "work" | "recover" | "cooldown"; meters: number; seconds: number; averageHr: number };

/** What the athlete ran in the work legs, computed from the laps (run-repetitions.ts). */
export type RunRepetitions = {
  /** One value per repetition, in order. */
  meters: number[];
  seconds: number[];
  paceSecPerKm: number[];
  /** Over all repetitions together. */
  averagePaceSecPerKm: number;
  averageHr: number | null;
  averageRecovery: { meters: number; seconds: number } | null;
  /** What the plan asked of the repetitions. */
  plannedTarget: RunTarget | null;
};

export type RunningWeek = {
  summary: string;
  safetyFlags: string[];
  /** The coach's reason to stay under the half year, when it has one (season-distance.ts says when it counts). */
  heldBackBy?: HeldBackBy;
  sessions: Array<{
    title: string;
    dayOffset: number;
    kind: RunKind;
    purpose: string;
    distanceKm: number;
    durationMinutes: number;
    elevationMeters: number;
    target: RunTarget;
    zone: string;
    notes: string[];
    /** What to run, as the planner wrote it. */
    workout?: RunWorkoutLine[];
    /** Computed from `workout` after the caps (run-steps.ts); they add up to distanceKm. */
    steps?: RunStep[];
  }>;
};

export type RunSummary = {
  completedAt: string;
  distanceKm: number;
  movingSeconds: number;
  elevationGainM: number;
  // Descent in meters; drives downhill-conditioning planning (repeated-bout effect).
  elevationLossM?: number;
  averageHr?: number;
  rpe?: number;
  // 1 very weak ... 5 very strong; omitted when the athlete never set it.
  // Carries catastrophic-run signals that RPE alone can miss (run-feel.ts).
  feelScore?: number;
  /** What the athlete wrote with the run, in their own words (newer apps). */
  notes?: string;
  kind?: string;
  /**
   * The legs of a structured run and the target its plan gave them, from the
   * app. The coach context has `repetitions` instead.
   */
  laps?: RunLap[];
  plannedTarget?: RunTarget;
  repetitions?: RunRepetitions;
};

export type RunningRequest = {
  raceGoal: {
    name: string;
    // ISO-8601 instant, normalized to local start-of-day by the app (same encoder as weekStart, so UTC day-diff math is timezone-stable)
    raceDate: string;
    distanceKm: number;
    elevationGainM: number;
    /** The finish time the athlete wants, in seconds (newer apps; absent without one). */
    goalSeconds?: number;
    /** The athlete's time over this distance now, in seconds: an estimate until currentMeasuredAt is set. */
    currentSeconds?: number;
    /** When currentSeconds was run as a timed effort (ISO-8601). */
    currentMeasuredAt?: string;
    /** Every timed 5K the athlete ran (newer apps); currentSeconds only holds the last one. */
    timed5Ks?: Array<{ date: string; seconds: number }>;
  };
  baselineWeeklyKm: number;
  longestRecentRunKm: number;
  runningDays: string[];
  runningDayOffsets: number[];
  longRunDay?: string;
  // Offset of the long-run day relative to weekStart, computed app-side with the
  // same machinery as runningDayOffsets; omitted when the long-run day is today or past.
  longRunDayOffset?: number;
  recentRuns: RunSummary[];
};

/** One wellness day as the Garmin sidecar sends it (and /garmin/snapshot passes on). */
export type GarminWellnessDay = {
  date: string;
  sleepScore: number;
  sleepSeconds: number;
  hrvStatus: string;
  hrvMs: number;
  bodyBattery: number;
  trainingReadiness: number;
  restingHr: number;
  /** Garmin's 7-day HRV average and the lower bound of the athlete's balanced baseline range (hrvSummary weeklyAvg and baseline.balancedLow); newer sidecars only. */
  hrvWeeklyAvgMs?: number;
  hrvBaselineLowMs?: number;
  /** Fields whose Garmin call failed; their 0/"" values are placeholders, not data. */
  unavailableMetrics?: string[];
};

/** A wellness day inside the coach context: missing or failed metrics are null. */
export type CoachWellnessDay = {
  date: string;
  sleepScore: number | null;
  sleepSeconds: number | null;
  hrvStatus: string | null;
  hrvMs: number | null;
  bodyBattery: number | null;
  trainingReadiness: number | null;
  restingHr: number | null;
  /** 7-day HRV average and the lower bound of the baseline range, when the sidecar sends them (wellness-gate.ts). */
  hrvWeeklyAvgMs?: number | null;
  hrvBaselineLowMs?: number | null;
};

export type RunningContext = RunningRequest & {
  weeksToRace: number;
  /** The time goal in paces, when the athlete set one (speed-goal.ts). */
  timeGoal?: TimeGoal;
  /**
   * In the first weeks after the post-race transition: the average training
   * week before the stored race's taper, read from the whole run history the
   * app sent (recentRuns keeps the last 30 runs); null otherwise. The
   * weekly-km floor reads it (running-floors.ts); a hand-built context
   * without it gets it computed from recentRuns.
   */
  preTaperTrainingWeekKm?: number | null;
};
