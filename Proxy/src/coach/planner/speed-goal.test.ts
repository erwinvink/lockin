import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { coachReferencePointsFor } from "./compute-training-signals";
import { clampRunningWeek, runningGuardrails } from "./running-guardrails";
import { contextWith, recoveryContext, run, runningWeek, runSummary } from "./running.fixtures";
import { fitRunSteps, withRunSteps } from "./run-steps";
import { computeSeason, hybridCoachReadLens } from "./season";
import { computeSpeedBlock, SPEED_GOAL, speedFocusAt, TEST_TITLE, timeGoalOf } from "./speed-goal";
import type { PlannedSession, RunningWeek, WeeklyPlan, CoachContext } from "./types";
import { withoutLegsBeforeHardRuns } from "./validate-combined-week";
import { validateRunningWeek } from "./validate-running-week";

const START = "2026-12-24T00:00:00Z";
const day = (days: number) => new Date(Date.parse(START) + days * 86_400_000).toISOString();
const race = { name: "Fit at forty", raceDate: day(730), distanceKm: 5, elevationGainM: 0 };

test("running leads a two-year 5K goal, while an ultra that far out stays strength led", () => {
  const fast = computeSeason(race, START);
  assert.equal(fast.emphasis, "run_led");
  assert.equal(fast.speedGoal, true);
  const ultra = computeSeason({ ...race, distanceKm: 50 }, START);
  assert.equal(ultra.emphasis, "strength_led");
  assert.equal(ultra.speedGoal, undefined);
  assert.equal(computeSeason(race, day(725)).emphasis, "taper");
});

test("the 12-week block runs base, threshold, speed, test and then starts again", () => {
  const focus = (week: number) => speedFocusAt(START, day((week - 1) * 7))?.focus;
  assert.deepEqual([1, 4, 5, 8, 9, 11, 12, 13].map(focus), [
    "aerobic_base", "aerobic_base", "threshold", "threshold", "speed", "speed", "test", "aerobic_base"
  ]);
  assert.equal(speedFocusAt(START, day(12 * 7))?.block, 2);
  assert.equal(speedFocusAt(undefined, START), null);
});

test("a finished 5K test is not planned twice in its test week", () => {
  const weekStart = day(11 * 7 + 3);
  const session = (offset: number, status: string): PlannedSession => ({ id: "t", scheduledDate: day(11 * 7 + 3 + offset), title: TEST_TITLE, focus: "mixed", status });
  const due = (plannedSessions: PlannedSession[]) => computeSpeedBlock({ planBlockStartedAt: START, weekStart, plannedSessions })?.testDue;
  assert.equal(due([]), true);
  assert.equal(due([session(-1, "completed")]), false);
  assert.equal(due([session(0, "planned")]), false);
  assert.equal(due([session(-1, "missed")]), true);
  assert.equal(due([session(-40, "completed")]), true);
  assert.equal(due([session(2, "planned")]), true, "a test planned for later this week is still due");
});

test("the time goal is given in paces, and an estimate never reads as measured", () => {
  assert.deepEqual(timeGoalOf({ ...race, goalSeconds: 1050, currentSeconds: 1725 }, START), {
    goalTime: "17:30", goalPacePerKm: "3:30", currentTime: "28:45", currentPacePerKm: "5:45", currentIsMeasured: false, secondsToGain: 675
  });
  const measured = (daysAgo: number) => timeGoalOf({ ...race, goalSeconds: 1050, currentSeconds: 1500, currentMeasuredAt: day(-daysAgo) }, START)?.currentIsMeasured;
  assert.equal(measured(10), true);
  assert.equal(measured(SPEED_GOAL.measuredForDays + 1), false);
  assert.equal(timeGoalOf(race, START), undefined);
  assert.equal(timeGoalOf({ ...race, goalSeconds: "fast" as unknown as number }, START), undefined);
});

test("repetitions always add up to the run's distance, also after the caps shortened it", () => {
  const intervals = { warmupMeters: 2000, repeats: 6, workMeters: 400, recoverMeters: 200, cooldownMeters: 1000 };
  for (const km of [6.4, 7, 5.5, 4, 3]) {
    const steps = fitRunSteps(intervals, km)!;
    assert.equal(steps.reduce((sum, step) => sum + step.meters, 0), Math.round(km * 1000));
    assert.ok(steps[0].meters >= 1000 && steps.at(-1)!.meters >= 500);
  }
  assert.equal(fitRunSteps(intervals, 6.4)!.filter((step) => step.kind === "work").length, 6);
  assert.equal(fitRunSteps(intervals, 3)!.filter((step) => step.kind === "work").length, 2);
  assert.equal(fitRunSteps(intervals, 1.5), null);
  assert.equal(fitRunSteps({ ...intervals, repeats: 0 }, 6), null);
  assert.deepEqual(fitRunSteps({ warmupMeters: 2000, repeats: 1, workMeters: 5000, recoverMeters: 0, cooldownMeters: 1000 }, 8), [
    { kind: "warmup", meters: 2000 }, { kind: "work", meters: 5000 }, { kind: "cooldown", meters: 1000 }
  ]);
  const easy = { kind: "easy", distanceKm: 6.4, intervals, steps: [{ kind: "work", meters: 1 }] } as unknown as RunningWeek["sessions"][number];
  assert.equal(withRunSteps({ summary: "", safetyFlags: [], sessions: [easy] }).sessions[0].steps, undefined);
});

test("leg work comes off the day before a hard run and stays elsewhere", () => {
  const session = (dayOffset: number) => ({ title: `Day ${dayOffset}`, dayOffset, exercises: [{ exercise: "pushUp" }, { exercise: "splitSquat" }] });
  const plan = { sessions: [session(1), session(3)] } as unknown as WeeklyPlan;
  const context = { season: computeSeason(race, START) } as unknown as CoachContext;
  const result = withoutLegsBeforeHardRuns(plan, [{ dayOffset: 2, kind: "intervals" }, { dayOffset: 4, kind: "easy" }], context);
  assert.deepEqual(result.plan.sessions.map((entry) => entry.exercises.length), [1, 2]);
  assert.equal(result.adjustments.length, 1);
});

test("a 5K goal gets a 5K coach's read, without ultra advice", () => {
  const season = computeSeason(race, START);
  assert.match(hybridCoachReadLens(season), /5K coach/);
  assert.doesNotMatch(hybridCoachReadLens(season), /ultra|descent/i);
  assert.ok(coachReferencePointsFor(season).every((point) => !/downhill|race distance is the key/i.test(point)));
});

test("the 5K reference states the computed block weeks and the exact test title", () => {
  const text = readFileSync(join(process.cwd(), "src", "coach", "skills", "running-coach-planner", "references", "5k-speed.md"), "utf8");
  const until = SPEED_GOAL.focusUntilWeek;
  assert.ok(text.includes(`"${TEST_TITLE}"`));
  assert.ok(text.includes(`| \`aerobic_base\` | 1-${until.aerobic_base} |`));
  assert.ok(text.includes(`| \`threshold\` | ${until.aerobic_base + 1}-${until.threshold} |`));
  assert.ok(text.includes(`| \`speed\` | ${until.threshold + 1}-${until.speed} |`));
  assert.ok(text.includes(`| \`test\` | ${until.test} |`));
});

test("a timed 5K keeps its length in a recovery week and may be the longest run on any day", () => {
  const context = recoveryContext();
  const guardrails = runningGuardrails(context);
  const week = (km: number) => runningWeek([run("Easy", 1, "easy", 5), run(TEST_TITLE, 3, "intervals", km), run("Long run", 5, "long", 14), run("Easy", 6, "easy", 5)]);
  const { sessions } = clampRunningWeek(week(14), context, guardrails).week;
  assert.equal(sessions[1].distanceKm, 14);
  assert.ok(sessions[2].distanceKm < 14, "the long run gives up the kilometres");
  const messages = (km: number) => validateRunningWeek(week(km), context, guardrails).messages.join(" ");
  assert.doesNotMatch(messages(15), /longest run must land/);
  assert.doesNotMatch(messages(8), /warm-up and a cool-down/);
  assert.match(messages(5.4), /warm-up and a cool-down/);
});

test("after a quiet spell the week restarts from the runs the athlete handles, inside the cap", () => {
  const recentRuns = [runSummary(40, 5, "easy"), runSummary(37, 3.6, "easy"), runSummary(34, 5.3, "easy"), runSummary(16, 7, "easy"), runSummary(2, 7.2, "easy")];
  const quiet = runningGuardrails(contextWith({ recentRuns, baselineWeeklyKm: 3.6, longestRecentRunKm: 7.2 }));
  assert.ok(quiet.weeklyVolume.kind === "capped");
  assert.equal(quiet.weeklyVolume.capKm, 10.2);
  assert.equal(quiet.floors.weeklyKm.minKm, 9.5);
  assert.match(quiet.floors.weeklyKm.reason, /quiet spell/);

  const tired = recentRuns.map((summary, index) => (index === 4 ? { ...summary, feelScore: 1 } : summary));
  assert.equal(runningGuardrails(contextWith({ recentRuns: tired, baselineWeeklyKm: 3.6, longestRecentRunKm: 7.2 })).floors.weeklyKm.minKm, null);
});
