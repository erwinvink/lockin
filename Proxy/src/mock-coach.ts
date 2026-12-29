import type { PlannedRunSummary } from "./coach/plan-pipeline";
import { runningGuardrails, weeklyBudgetAfterToday } from "./coach/planner/running-guardrails";
import { maxStrengthSessions, minGoalSets } from "./coach/planner/strength-guardrails";
import type { CoachContext, CoachVerdict, PlannedEffort, RunningWeek, WeeklyPlan } from "./coach/planner/types";

// Substitute only the model output. The real planner still clamps and validates
// these sample sessions. A rejected sample never falls back to paid inference.
const sample = "Offline preview. Sample data only.";
const days = [1, 3, 5, 2, 4, 6];

export function mockStrengthWeek(context: CoachContext, runs?: PlannedRunSummary[]): WeeklyPlan {
  const runOffsets = runs?.map(run => run.dayOffset);
  const limit = Math.min(3, maxStrengthSessions(context, { runOffsets }));
  const offsets = days.filter(day => !context.profile.trainingDays.length || context.profile.trainingDayOffsets.includes(day));
  // Leave a rest day even when the allowed strength days are limited.
  offsets.sort((a, b) => Number(runOffsets?.includes(b) ?? false) - Number(runOffsets?.includes(a) ?? false));
  const sets = Math.max(3, minGoalSets(context));
  const best = context.history.bestRecentTests;
  const amount = (value: number | null) => Math.max(1, Math.floor((value ?? 1) * 0.6));
  const plannedEffort: PlannedEffort = { label: "medium", targetRPE: 6, targetRIR: 3, stimulus: "strength", reason: sample };
  const common = { sets, restSeconds: 90, intensity: "Medium", plannedEffort };
  return {
    summary: "Build: " + sample, contextState: context.readiness.state, safetyFlags: limit ? [] : [sample],
    sessions: offsets.slice(0, limit).sort((a, b) => a - b).map((dayOffset, i) => ({
      title: "Sample strength " + (i + 1), dayOffset, focus: "mixed", plannedEffort, purpose: sample,
      estimatedDurationMinutes: 30, progressionRationale: sample, safetyNotes: [],
      loggingFieldsRequired: ["pullUps", "pushUps", "plankSeconds"],
      exercises: [
        { ...common, exercise: "pullUp", reps: amount(best.pullUps), seconds: 0 },
        { ...common, exercise: "pushUp", reps: amount(best.pushUps), seconds: 0 },
        { ...common, exercise: "plank", reps: 0, seconds: amount(best.plankSeconds) }
      ]
    }))
  };
}

export function mockRunningWeek(context: CoachContext): RunningWeek {
  const limits = runningGuardrails(context);
  const count = Math.min(limits.frequency?.maxRuns ?? 3, Math.max(limits.frequency?.minRuns ?? 0, 3));
  const offsets = days.filter(day => limits.availability.offsets.includes(day)).slice(0, count).sort((a, b) => a - b);
  const tempo = limits.floors.qualityRun.required && offsets.find(day => !limits.wellnessGate?.offsets.includes(day));
  const left = weeklyBudgetAfterToday(limits) ?? 12;
  const floor = (limits.floors.weeklyKm.minKm ?? 0) - (limits.today?.distanceKm ?? 0);
  const target = Math.min(left, Math.max(floor, 4 * offsets.length));
  const distanceKm = Math.min(limits.longRun?.capKm ?? 10, Math.ceil(target * 10 / Math.max(offsets.length, 1)) / 10);
  return {
    summary: sample, safetyFlags: [],
    sessions: distanceKm > 0 ? offsets.map((dayOffset, i) => ({
      title: "Sample run " + (i + 1), dayOffset, kind: dayOffset === tempo ? "tempo" : "easy",
      purpose: sample, distanceKm, durationMinutes: Math.round(distanceKm * 6), elevationMeters: 0,
      target: { type: "hr", low: 132, high: 145 }, zone: "Zone 2", notes: []
    })) : []
  };
}

export function mockVerdict(context: CoachContext): CoachVerdict {
  return {
    headline: "Offline preview", summary: sample, latestChange: sample, recommendation: sample,
    runningRead: sample, strengthRead: sample, nextStep: sample, watchItems: [], shouldUpdatePlan: false,
    contextState: context.readiness.state, safetyFlags: []
  };
}
