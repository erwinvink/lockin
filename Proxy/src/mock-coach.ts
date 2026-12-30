import type { PlannedRunSummary } from "./coach/plan-pipeline";
import { runningGuardrails, weeklyBudgetAfterToday } from "./coach/planner/running-guardrails";
import type { SeasonAnswer } from "./coach/planner/season-answer";
import { seasonFrame, type SeasonFocus } from "./coach/planner/season-frame";
import { decidedBlocks, mostAfter, OUTLINE_LIMITS, outlineLimits, roundDown, stepShare, type SeasonLead, type SeasonTrack, type StrengthFocus } from "./coach/planner/season-outline";
import { longRunShare, seasonStart } from "./coach/planner/season-start";
import { maxStrengthSessions, minGoalSets } from "./coach/planner/strength-guardrails";
import type { CoachContext, CoachRequest, CoachVerdict, PlannedEffort, RunningWeek, WeeklyPlan } from "./coach/planner/types";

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

const seasonRunning: Record<SeasonFocus, string> = {
  aerobic_base: "Easy distance, so your legs can carry the faster running that comes next.",
  threshold: "Controlled running just below your limit, so a hard pace lasts longer.",
  speed: "Short fast repetitions, so race pace feels less like a sprint.",
  test: "Easy running that brings you fresh to the timed 5K.",
  general_preparation: "A steady base of easy running before the race work starts.",
  base: "Longer easy runs that build the legs for the race.",
  build: "The quality session and the long run move toward what the race asks.",
  peak: "The most race-like weeks, with easy running around them.",
  taper: "Less distance, so you arrive fresh.",
  transition: "Easy running after the race."
};
type SeasonRole = { leads: SeasonLead; pullUps: StrengthFocus; pushUps: StrengthFocus; strength: string; readyWhen: string };
const seasonRoles: SeasonRole[] = [
  { leads: "running_distance", pullUps: "strength", pushUps: "volume", strength: "Every pull-up from a dead hang with full rests, and steady push-ups.", readyWhen: "Three runs a week feel normal and your calves are quiet the next morning." },
  { leads: "pull_ups", pullUps: "volume", pushUps: "hold", strength: "More clean sets of pull-ups, while push-ups keep their level.", readyWhen: "The same sets and rests, with a last pull-up as clean as the first." },
  { leads: "running_speed", pullUps: "hold", pushUps: "density", strength: "Push-ups with shorter rests, so the faster running gets fresh legs.", readyWhen: "The last repetition is as fast as the first." },
  { leads: "push_ups", pullUps: "strength", pushUps: "long_sets", strength: "One longer set of push-ups each session, and strong single pull-ups.", readyWhen: "A longer set of push-ups that keeps its depth to the end." }
];

/** Half of what each block may add, so the outline has a shape to look at. */
export function mockSeason(request: CoachRequest, context: CoachContext): SeasonAnswer {
  const start = seasonStart(request, context);
  const limits = outlineLimits(request, context);
  const open = (note: string) => ({ low: null, high: null, note });
  let [km, longest, pullUps, pushUps, plank] = [
    start.running.weeklyKm, start.running.longestRunKm, start.pullUps.weekly, start.pushUps.weekly, start.plankSeconds.weekly
  ];
  const blocks = decidedBlocks(seasonFrame(request, context) ?? []).map((weeks, index) => {
    const role = seasonRoles[index % seasonRoles.length];
    const more = (track: SeasonTrack, now: number, most = Number.POSITIVE_INFINITY) => Math.min(mostAfter(track, now, stepShare(weeks) / 2), most);
    const farthest = more("longestRunKm", longest, limits.longestRunKm);
    km = Math.min(more("weekKm", km), farthest * (1 + OUTLINE_LIMITS.otherRunShare * (limits.runsPerWeek - 1)));
    longest = Math.min(farthest, longRunShare(limits.runsPerWeek) * km);
    pullUps = more("pullUps", pullUps, limits.strength.pullUps.most);
    pushUps = more("pushUps", pushUps, limits.strength.pushUps.most);
    plank = more("plankSeconds", plank, limits.strength.plankSeconds.most);
    const focus = weeks.filter((week) => week.kind === "loading").at(-1)!.focus;
    return {
      block: index + 1, leads: role.leads, strengthPurpose: role.strength, readyWhen: role.readyWhen,
      running: { biggestWeekKm: roundDown(km, "weekKm"), longestRunKm: roundDown(longest, "longestRunKm"), purpose: seasonRunning[focus] },
      pullUps: { focus: role.pullUps, weeklyReps: roundDown(pullUps, "pullUps") },
      pushUps: { focus: role.pushUps, weeklyReps: roundDown(pushUps, "pushUps") },
      plank: { focus: "hold" as const, weeklySeconds: roundDown(plank, "plankSeconds") }
    };
  });
  return {
    summary: sample + " Easy distance first, then a longer hard pace, then speed. Pull-ups and push-ups take turns beside it.",
    whatChanged: sample, blocks, later: "The next half year starts from the level of your last timed 5K and tests.",
    assumptions: ["Your free training days stay the same."],
    expectations: {
      raceSeconds: open("Your next timed run will tell."), pullUps: open("Your next test will tell."),
      pushUps: open("Your next test will tell."), plankSeconds: open("Your next test will tell.")
    }
  };
}

export function mockVerdict(context: CoachContext): CoachVerdict {
  return {
    headline: "Offline preview", summary: sample, latestChange: sample, recommendation: sample,
    runningRead: sample, strengthRead: sample, nextStep: sample, watchItems: [], shouldUpdatePlan: false,
    contextState: context.readiness.state, safetyFlags: []
  };
}
