import { assessmentChangeSignals } from "./planner/assessment";
import { computeTrainingSignals, type TrainingSignals } from "./planner/compute-training-signals";
import { floorChangeSignals } from "./planner/continuity-floors";
import { CONTINUITY_RULE, continuityState, keepRunningContinuity, strengthContinuityNotes, type ContinuityState } from "./planner/current-plan";
import { clampRunningWeek, runningGuardrails, runningGuardrailsForPrompt, type RunningGuardrails } from "./planner/running-guardrails";
import { clampWeeklyPlan, maxStrengthSessions, strengthGuardrailsForPrompt, strengthWeek, type StrengthWeek } from "./planner/strength-guardrails";
import { withRunSteps } from "./planner/run-steps";
import { withoutAmounts, withSummaryThatHolds } from "./planner/run-text";
import type { SeasonOutline } from "./planner/season-outline";
import { seasonRuns, seasonWeekAsks } from "./planner/season-week";
import { withSeasonRunCount, type SeasonWeekAsk } from "./planner/season-week-runs";
import { heldBackTonight, lengthenRuns, seasonChangeSignals, seasonNotes, seasonShortBy, seasonWishes } from "./planner/season-week-plan";
import { isTimedRun } from "./planner/speed-goal";
import { validateCombinedWeek, withoutLegsBeforeHardRuns } from "./planner/validate-combined-week";
import { validateRunningWeek } from "./planner/validate-running-week";
import { validateWeeklyPlan } from "./planner/validate-week-plan";
import type { CoachContext, CoachRequest, RunningWeek, WeeklyPlan } from "./planner/types";

/**
 * generate -> clamp -> validate -> (one repair -> clamp -> validate) for the
 * weekly planners. Both planners get the computed training signals and the
 * exact guardrails the validators enforce. The runs also add up to the half
 * year (season-week-plan.ts): what code can't add is asked for in that same repair.
 * Model calls are injected so the flow is testable without OpenAI.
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
  /** What the half year has on these days, when there is one: the coach reads the same numbers its plan is held to. */
  season?: SeasonWeekAsk[];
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
  /** The half year above these days, and the request it is read with. */
  season?: { outline: SeasonOutline; request: CoachRequest } | null;
  /** An earlier try for this plan failed. That one asked its extra question already, so this one only asks for what breaks a rule. */
  isRetry?: boolean;
  generateRunning: (guidance: RunningPlannerGuidance, repair?: RepairInput<RunningWeek>) => Promise<Generated<RunningWeek>>;
  generateStrength: (guidance: StrengthPlannerGuidance, repair?: RepairInput<WeeklyPlan>) => Promise<Generated<WeeklyPlan>>;
  recordValidationFailure: ValidationRecorder;
};

export type StrengthPipelineDeps = Omit<CombinedPipelineDeps, "generateRunning" | "season" | "isRetry">;

export async function runCombinedWeekPipeline(deps: CombinedPipelineDeps): Promise<CombinedPipelineResult> {
  const { context } = deps;
  const now = deps.now ?? new Date();
  const signals = computeTrainingSignals(context, now);
  const limits = runningGuardrails(context, { now, signals, seasonRuns: deps.season ? seasonRuns({ ...deps.season, context }) : undefined });
  const season = deps.season && { ...deps.season, context, guardrails: limits };
  const asks = season ? seasonWeekAsks(season) : [];
  const guardrails = withSeasonRunCount(limits, asks);
  const continuity = continuityState(context, [
    ...wellnessChangeSignals(guardrails), ...floorChangeSignals(context, guardrails), ...(season ? seasonChangeSignals(season) : [])
  ]);
  const continuityGuidance = toContinuityGuidance(continuity);
  const runningGuidance: RunningPlannerGuidance = {
    trainingSignals: signals,
    guardrails: runningGuardrailsForPrompt(guardrails),
    continuity: continuityGuidance,
    ...(season ? { season: asks } : {})
  };

  const running = await generateValidated<RunningWeek>({
    stage: "running",
    beforeCall: deps.beforeCall,
    generate: (repair) => deps.generateRunning(runningGuidance, repair),
    prepare: (week) => {
      // The planner's own words first, so the notes the caps add stay whole.
      const own = withoutAmounts(week, guardrails.raceDayOffset);
      // Continuity next, so the caps still win over a kept distance. A complaint is a change too, also when no signal knows it.
      const kept = continuity?.keep && context.currentPlan && !heldBackTonight(own, context, guardrails)
        ? keepRunningContinuity(own, context.currentPlan)
        : { week: own, adjustments: [] };
      const clamped = clampRunningWeek(kept.week, context, guardrails);
      // The half year after the caps: it only adds what they still hold.
      const longer = lengthenRuns(clamped.week, asks, context, guardrails);
      const value = withSummaryThatHolds(own, withRunSteps(longer.week, guardrails.raceDayOffset));
      return { value, adjustments: [...kept.adjustments, ...clamped.adjustments, ...longer.adjustments] };
    },
    validate: (week) => validateRunningWeek(week, context, guardrails).messages,
    wishes: (week) => ({ messages: seasonWishes(week, asks, context, guardrails), shortBy: seasonShortBy(week, asks, context, guardrails) }),
    wishesAreAsked: !deps.isRetry,
    record: deps.recordValidationFailure
  });
  if (!running.ok) return running;
  // The coach's reason to stay under the half year is for this check alone.
  const { heldBackBy: _, ...runningWeek } = running.value;

  const strength = await planStrengthWeek(deps, signals, continuity, runningWeek);
  if (!strength.ok) return strength;
  return {
    ok: true,
    runningWeek,
    strengthWeek: strength.strengthWeek,
    adjustments: [...running.adjustments, ...seasonNotes(running.value, asks, context, guardrails), ...strength.adjustments],
    repairs: running.repairs + strength.repairs
  };
}

export async function runStrengthWeekPipeline(deps: StrengthPipelineDeps): Promise<StrengthPipelineResult> {
  return planStrengthWeek(deps, computeTrainingSignals(deps.context, deps.now ?? new Date()), continuityState(deps.context));
}

/** The strength week: around the runs that are fixed by now, or on its own without a running goal. */
async function planStrengthWeek(
  deps: StrengthPipelineDeps,
  signals: TrainingSignals | null,
  changes: ContinuityState | null,
  runningWeek?: RunningWeek
): Promise<StrengthPipelineResult> {
  const { context } = deps;
  const plannedRuns: PlannedRunSummary[] | undefined = runningWeek?.sessions.map((session) => ({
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
  const continuity = withDueTests(changes, context, week);
  const guidance: StrengthPlannerGuidance = {
    trainingSignals: signals,
    guardrails: strengthGuardrailsForPrompt(context, week),
    maxSessionsThisWeek: maxStrengthSessions(context, { runOffsets: week.runOffsets }),
    ...(plannedRuns ? { plannedRuns } : {}),
    continuity: toContinuityGuidance(continuity)
  };
  const strength = await generateValidated<WeeklyPlan>({
    stage: "strength",
    beforeCall: deps.beforeCall,
    generate: (repair) => deps.generateStrength(guidance, repair),
    prepare: (plan) => {
      const legs = withoutLegsBeforeHardRuns(plan, plannedRuns ?? [], context);
      const clamped = clampWeeklyPlan(legs.plan, context, week);
      const notes = continuity?.keep && context.currentPlan ? strengthContinuityNotes(clamped.plan, context.currentPlan) : [];
      return { value: clamped.plan, adjustments: [...legs.adjustments, ...clamped.adjustments, ...notes] };
    },
    validate: (plan) => [
      ...validateWeeklyPlan(plan, context, week).messages,
      ...(runningWeek ? validateCombinedWeek(runningWeek, plan, context) : [])
    ],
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
  /** What a plan that breaks no rule can still do better, and by how much it is short of that: asked for in the same one repair, and never a reason to lose the plan. */
  wishes?: (value: T) => { messages: string[]; shortBy: number };
  /** Whether wishes alone are worth a call. They always go along with a repair. */
  wishesAreAsked?: boolean;
  record: ValidationRecorder;
}): Promise<{ ok: true; value: T; adjustments: string[]; repairs: number } | PipelineFailure> {
  await input.beforeCall?.();
  const first = await input.generate();
  if (!first.ok) return { ok: false, reason: "upstream", status: first.status, body: first.body };
  const firstPrepared = input.prepare(first.value);
  const firstMessages = input.validate(firstPrepared.value);
  const wishes = input.wishes?.(firstPrepared.value) ?? { messages: [], shortBy: 0 };
  const firstIsGood = firstMessages.length === 0;
  if (firstIsGood && (wishes.messages.length === 0 || !input.wishesAreAsked)) return { ok: true, ...firstPrepared, repairs: 0 };

  const asked = [...firstMessages, ...wishes.messages];
  await input.record(`${input.stage}_${firstIsGood ? "half_year" : "initial_validation"}`, asked, false);
  await input.beforeCall?.();
  // The repair sees the clamped plan, so it only has to fix what clamping could not.
  const again = input.generate({ messages: asked, previousPlan: firstPrepared.value });
  const repaired = await (firstIsGood ? again.catch((error): Generated<T> => ({ ok: false, status: 502, body: String(error) })) : again);
  if (!repaired.ok) return firstIsGood ? { ok: true, ...firstPrepared, repairs: 1 } : { ok: false, reason: "upstream", status: repaired.status, body: repaired.body };
  const prepared = input.prepare(repaired.value);
  const messages = input.validate(prepared.value);
  if (messages.length > 0) {
    await input.record(`${input.stage}_repair_validation`, messages, true);
    return firstIsGood ? { ok: true, ...firstPrepared, repairs: 1 } : { ok: false, reason: "validation", stage: input.stage, messages, firstAttemptMessages: firstMessages };
  }
  // A plan that was only asked to come closer to the half year, and didn't, leaves the first one in place.
  const left = input.wishes?.(prepared.value);
  if (firstIsGood && left && left.shortBy >= wishes.shortBy) {
    await input.record(`${input.stage}_half_year_no_closer`, left.messages, true);
    return { ok: true, ...firstPrepared, repairs: 1 };
  }
  return { ok: true, ...prepared, repairs: 1 };
}
