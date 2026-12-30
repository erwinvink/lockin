import { assessmentChangeSignals } from "./planner/assessment";
import { computeTrainingSignals, type TrainingSignals } from "./planner/compute-training-signals";
import { floorChangeSignals } from "./planner/continuity-floors";
import { CONTINUITY_RULE, continuityState, keepRunningContinuity, strengthContinuityNotes, type ContinuityState } from "./planner/current-plan";
import { clampRunningWeek, runningGuardrails, runningGuardrailsForPrompt, type RunningGuardrails } from "./planner/running-guardrails";
import { clampWeeklyPlan, maxStrengthSessions, strengthGuardrailsForPrompt, strengthWeek, type StrengthWeek } from "./planner/strength-guardrails";
import { withRunSteps } from "./planner/run-steps";
import { withoutAmounts, withSummaryThatHolds } from "./planner/run-text";
import { isTimedRun } from "./planner/speed-goal";
import { validateCombinedWeek, withoutLegsBeforeHardRuns } from "./planner/validate-combined-week";
import { validateRunningWeek } from "./planner/validate-running-week";
import { validateWeeklyPlan } from "./planner/validate-week-plan";
import type { CoachContext, RunningWeek, WeeklyPlan } from "./planner/types";

/**
 * generate -> clamp -> validate -> (one repair -> clamp -> validate) for the
 * weekly planners. Both planners get the computed training signals and the
 * exact guardrails the validators enforce. Model calls are injected so the
 * flow is testable without OpenAI.
 */

export type Generated<T> = { ok: true; value: T } | { ok: false; status: number; body: string };

/** Stops a plan when a newer one was asked for while it was being made: the newest one has the last word. */
export class PlanOvertakenError extends Error {
  constructor() {
    super("A newer plan was asked for while this one was being made.");
  }
}
export type RepairInput<T> = { messages: string[]; previousPlan: T };
export type PlannedRunSummary = Pick<RunningWeek["sessions"][number], "dayOffset" | "kind" | "distanceKm" | "elevationMeters"> & {
  /** A timed 5K or time trial: an interval run by kind, and it needs fresh legs like a race. */
  timedRun?: true;
};

export type RunningPlannerGuidance = {
  trainingSignals: TrainingSignals | null;
  guardrails: Record<string, unknown>;
  continuity?: ContinuityGuidance | null;
};

export type StrengthPlannerGuidance = {
  trainingSignals: TrainingSignals | null;
  guardrails: Record<string, unknown>;
  /** The most strength sessions this week (guardrails.maxSessionsThisWeek), typed for the payload builder. */
  maxSessionsThisWeek: number;
  plannedRuns?: PlannedRunSummary[];
  continuity?: ContinuityGuidance | null;
};

/** What the planners are told about keeping coachContext.currentPlan. */
export type ContinuityGuidance = { keepUnlessChanged: boolean; changeSignals: string[]; rule: string };

export type PipelineFailure =
  | { ok: false; reason: "upstream"; status: number; body: string }
  | { ok: false; reason: "validation"; stage: "running" | "strength"; messages: string[]; firstAttemptMessages: string[] };

export type CombinedPipelineResult =
  | {
      ok: true;
      runningWeek: RunningWeek;
      strengthWeek: WeeklyPlan;
      adjustments: string[];
      repairs: number;
    }
  | PipelineFailure;

export type StrengthPipelineResult =
  | { ok: true; strengthWeek: WeeklyPlan; adjustments: string[]; repairs: number }
  | PipelineFailure;

type ValidationRecorder = (phase: string, messages: string[], repairAttempt: boolean) => Promise<void>;

export type CombinedPipelineDeps = {
  context: CoachContext;
  now?: Date;
  /** Runs before every model call. It throws when the plan is no longer wanted (PlanOvertakenError). */
  beforeCall?: () => Promise<void>;
  generateRunning: (guidance: RunningPlannerGuidance, repair?: RepairInput<RunningWeek>) => Promise<Generated<RunningWeek>>;
  generateStrength: (guidance: StrengthPlannerGuidance, repair?: RepairInput<WeeklyPlan>) => Promise<Generated<WeeklyPlan>>;
  recordValidationFailure: ValidationRecorder;
};

export type StrengthPipelineDeps = Omit<CombinedPipelineDeps, "generateRunning">;

export async function runCombinedWeekPipeline(deps: CombinedPipelineDeps): Promise<CombinedPipelineResult> {
  const { context } = deps;
  const now = deps.now ?? new Date();
  const signals = computeTrainingSignals(context, now);
  const guardrails = runningGuardrails(context, { now, signals });
  const continuity = continuityState(context, [...wellnessChangeSignals(guardrails), ...floorChangeSignals(context, guardrails)]);
  const continuityGuidance = toContinuityGuidance(continuity);
  const runningGuidance: RunningPlannerGuidance = {
    trainingSignals: signals,
    guardrails: runningGuardrailsForPrompt(guardrails),
    continuity: continuityGuidance
  };

  const running = await generateValidated<RunningWeek>({
    stage: "running",
    beforeCall: deps.beforeCall,
    generate: (repair) => deps.generateRunning(runningGuidance, repair),
    prepare: (week) => {
      // The planner's own words first, so the notes the caps add stay whole.
      const own = withoutAmounts(week, guardrails.raceDayOffset);
      // Continuity next, so the caps still win over a kept distance.
      const kept = continuity?.keep && context.currentPlan
        ? keepRunningContinuity(own, context.currentPlan)
        : { week: own, adjustments: [] };
      const clamped = clampRunningWeek(kept.week, context, guardrails);
      const value = withSummaryThatHolds(own, withRunSteps(clamped.week, guardrails.raceDayOffset));
      return { value, adjustments: [...kept.adjustments, ...clamped.adjustments] };
    },
    validate: (week) => validateRunningWeek(week, context, guardrails).messages,
    record: deps.recordValidationFailure
  });
  if (!running.ok) return running;

  const runningWeek = running.value;
  const plannedRuns: PlannedRunSummary[] = runningWeek.sessions.map((session) => ({
    dayOffset: session.dayOffset,
    kind: session.kind,
    distanceKm: session.distanceKm,
    elevationMeters: session.elevationMeters,
    ...(isTimedRun(session) ? { timedRun: true } : {})
  }));
  // The week's strength facts, once: the fixed runs decide how many sessions
  // fit around a full rest day and which days can take a due test, and the
  // prompt, the clamp, the validator and continuity all read these. Running
  // load never holds upper-body progression (no maintenance week).
  const week = strengthWeek(context, { plannedRuns });
  const strengthContinuity = withDueTests(continuity, context, week);
  const strengthGuidance: StrengthPlannerGuidance = {
    trainingSignals: signals,
    guardrails: strengthGuardrailsForPrompt(context, week),
    maxSessionsThisWeek: maxStrengthSessions(context, { runOffsets: week.runOffsets }),
    plannedRuns,
    continuity: toContinuityGuidance(strengthContinuity)
  };

  const strength = await generateValidated<WeeklyPlan>({
    stage: "strength",
    beforeCall: deps.beforeCall,
    generate: (repair) => deps.generateStrength(strengthGuidance, repair),
    prepare: (plan) => {
      const legs = withoutLegsBeforeHardRuns(plan, plannedRuns, context);
      const clamped = clampWeeklyPlan(legs.plan, context, week);
      const notes = strengthContinuity?.keep && context.currentPlan ? strengthContinuityNotes(clamped.plan, context.currentPlan) : [];
      return { value: clamped.plan, adjustments: [...legs.adjustments, ...clamped.adjustments, ...notes] };
    },
    validate: (plan) => [
      ...validateWeeklyPlan(plan, context, week).messages,
      ...validateCombinedWeek(runningWeek, plan, context)
    ],
    record: deps.recordValidationFailure
  });
  if (!strength.ok) return strength;

  return {
    ok: true,
    runningWeek,
    strengthWeek: strength.value,
    adjustments: [...running.adjustments, ...strength.adjustments],
    repairs: running.repairs + strength.repairs
  };
}

export async function runStrengthWeekPipeline(deps: StrengthPipelineDeps): Promise<StrengthPipelineResult> {
  const { context } = deps;
  const signals = computeTrainingSignals(context, deps.now ?? new Date());
  const week = strengthWeek(context);
  const continuity = withDueTests(continuityState(context), context, week);
  const guidance: StrengthPlannerGuidance = {
    trainingSignals: signals,
    guardrails: strengthGuardrailsForPrompt(context, week),
    maxSessionsThisWeek: maxStrengthSessions(context, { runOffsets: week.runOffsets }),
    continuity: toContinuityGuidance(continuity)
  };
  const strength = await generateValidated<WeeklyPlan>({
    stage: "strength",
    beforeCall: deps.beforeCall,
    generate: (repair) => deps.generateStrength(guidance, repair),
    prepare: (plan) => {
      const clamped = clampWeeklyPlan(plan, context, week);
      const notes = continuity?.keep && context.currentPlan ? strengthContinuityNotes(clamped.plan, context.currentPlan) : [];
      return { value: clamped.plan, adjustments: [...clamped.adjustments, ...notes] };
    },
    validate: (plan) => validateWeeklyPlan(plan, context, week).messages,
    record: deps.recordValidationFailure
  });
  if (!strength.ok) return strength;
  return { ok: true, strengthWeek: strength.value, adjustments: strength.adjustments, repairs: strength.repairs };
}

/** A due test the plan made earlier lacks is a change signal for the strength planner (assessment.ts). */
function withDueTests(continuity: ContinuityState | null, context: CoachContext, week: StrengthWeek): ContinuityState | null {
  if (!continuity) return null;
  const extra = assessmentChangeSignals(context, week.assessment);
  return extra.length === 0 ? continuity : { keep: false, signals: [...continuity.signals, ...extra] };
}

/** Recent-run warnings and a tripped Garmin wellness gate count as change signals for continuity. */
function wellnessChangeSignals(guardrails: RunningGuardrails): string[] {
  return [
    ...guardrails.relaxations.filter((relaxation) => relaxation.code === "recent_run_distress").map((relaxation) => relaxation.detail),
    ...(guardrails.wellnessGate ? [guardrails.wellnessGate.detail] : [])
  ];
}

function toContinuityGuidance(continuity: ContinuityState | null): ContinuityGuidance | null {
  return continuity ? { keepUnlessChanged: continuity.keep, changeSignals: continuity.signals, rule: CONTINUITY_RULE } : null;
}

async function generateValidated<T>(input: {
  stage: "running" | "strength";
  beforeCall?: () => Promise<void>;
  generate: (repair?: RepairInput<T>) => Promise<Generated<T>>;
  prepare: (value: T) => { value: T; adjustments: string[] };
  validate: (value: T) => string[];
  record: ValidationRecorder;
}): Promise<{ ok: true; value: T; adjustments: string[]; repairs: number } | PipelineFailure> {
  await input.beforeCall?.();
  const first = await input.generate();
  if (!first.ok) return { ok: false, reason: "upstream", status: first.status, body: first.body };
  const firstPrepared = input.prepare(first.value);
  const firstMessages = input.validate(firstPrepared.value);
  if (firstMessages.length === 0) {
    return { ok: true, value: firstPrepared.value, adjustments: firstPrepared.adjustments, repairs: 0 };
  }

  await input.record(`${input.stage}_initial_validation`, firstMessages, false);
  await input.beforeCall?.();
  // The repair sees the clamped plan, so it only has to fix what clamping could not.
  const repaired = await input.generate({ messages: firstMessages, previousPlan: firstPrepared.value });
  if (!repaired.ok) return { ok: false, reason: "upstream", status: repaired.status, body: repaired.body };
  const prepared = input.prepare(repaired.value);
  const messages = input.validate(prepared.value);
  if (messages.length > 0) {
    await input.record(`${input.stage}_repair_validation`, messages, true);
    return { ok: false, reason: "validation", stage: input.stage, messages, firstAttemptMessages: firstMessages };
  }
  return { ok: true, value: prepared.value, adjustments: prepared.adjustments, repairs: 1 };
}
