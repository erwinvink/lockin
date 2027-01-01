import assert from "node:assert/strict";
import test from "node:test";
import { assessmentFor, lastTestOf } from "./assessment";
import { buildCoachContext } from "./build-coach-context";
import { strengthProgressionPlan } from "./strength-guardrails";
import type { CoachRequest, PlannedSession, StrengthResult, TrainingLog } from "./types";

// The plan started on 1 January 2026 with 30 push-ups. The app sends the logs of
// three months and the sessions of two; the results it sends reach back to the first one.
const PLAN_START = "2026-01-01";
const midnight = (day: string) => `${day}T00:00:00.000Z`;
const evening = (day: string) => `${day}T18:00:00.000Z`;

const tested = (day: string, value: number): StrengthResult => ({ metric: "pushUps", date: midnight(day), value, kind: "test" });
const betterSet = (day: string, value: number): StrengthResult => ({ ...tested(day, value), kind: "set" });

function logged(day: string, pushUps: number): TrainingLog {
  return {
    sessionId: `on-${day}`, completedAt: evening(day), pullUps: 0, pushUps, plankSeconds: 0,
    loggedPullUps: false, loggedPushUps: true, loggedPlankSeconds: false, rpe: 7, painLevel: 0, fatigueLevel: 5, notes: ""
  };
}

function session(day: string, pushUps: number, kind: "test" | "work", status = "completed"): PlannedSession {
  return {
    id: `on-${day}`, scheduledDate: midnight(day), title: "Push", focus: "push", status,
    exercises: [{
      exercise: "pushUp", sets: kind === "test" ? 1 : 4, targetReps: pushUps, targetSeconds: 0,
      plannedEffortLabel: kind === "test" ? "max_output" : "medium", plannedEffortStimulus: kind === "test" ? "test" : "volume"
    }]
  };
}

function contextOn(day: string, change: Partial<CoachRequest>) {
  return buildCoachContext({
    model: "mock", timeZone: "UTC", baseline: { pullUps: 5, pushUps: 30, plankSeconds: 60 }, goals: { pullUps: 50, pushUps: 100, plankSeconds: 300 },
    profileNotes: "", weekStart: midnight(day), weeklySessions: 3, equipment: ["pullUpBar"], targetDate: midnight("2027-01-01"),
    planBlockStartedAt: midnight(PLAN_START), trainingLogs: [], plannedSessions: [], ...change
  }, new Date(evening(day)));
}

const bestOn = (day: string, change: Partial<CoachRequest>) => contextOn(day, change).history.bestRecentTests.pushUps;

test("a test sets the level until the next one, however long ago it was", () => {
  const context = contextOn("2026-07-20", {
    strengthResults: [tested("2026-02-10", 45)],
    trainingLogs: [logged("2026-07-10", 30), logged("2026-07-17", 32)]
  });
  assert.equal(context.history.bestRecentTests.pushUps, 45);
  assert.equal(strengthProgressionPlan(context).pushUps.cap, 33, "75% of 45");
  assert.deepEqual(lastTestOf(context, "pushUps"), { date: midnight("2026-02-10"), days: 160, source: "test" });
  assert.equal(assessmentFor(context, strengthProgressionPlan(context)).metrics.pushUps.reason, "the last test was 160 days ago");
});

test("a lower test counts at once, also while the older result is still in the logs", () => {
  assert.equal(bestOn("2026-04-10", {
    strengthResults: [tested("2026-02-10", 45), tested("2026-04-07", 40)],
    trainingLogs: [logged("2026-02-10", 45), logged("2026-04-07", 40), logged("2026-04-09", 28)]
  }), 40);
});

test("a better set after the test counts as well, also when it is older than the logs", () => {
  const strengthResults = [tested("2026-02-10", 45)];
  const inTheLogs = { plannedSessions: [session("2026-03-20", 48, "work")], trainingLogs: [logged("2026-02-10", 45), logged("2026-03-20", 48)] };
  assert.equal(bestOn("2026-04-10", { strengthResults, ...inTheLogs }), 48);
  assert.equal(bestOn("2026-07-20", { strengthResults: [...strengthResults, betterSet("2026-03-20", 48)] }), 48);
  assert.equal(bestOn("2026-07-20", { strengthResults: [...strengthResults, betterSet("2026-03-20", 48), tested("2026-05-01", 44)] }), 44, "until the next test");
});

// Yesterday's session can still be logged today.
test("a set counts on the day it was trained, not the day it was logged", () => {
  const set = { ...logged("2026-04-07", 48), sessionId: "on-2026-04-06" };
  const plannedSessions = [session("2026-04-06", 30, "work")];
  assert.equal(bestOn("2026-04-10", { strengthResults: [tested("2026-04-07", 40)], plannedSessions, trainingLogs: [set] }), 40, "trained the day before the test");
  assert.equal(bestOn("2026-04-10", { strengthResults: [tested("2026-04-06", 40)], plannedSessions, trainingLogs: [set] }), 48, "trained after the test that day");
  assert.equal(bestOn("2026-06-20", { strengthResults: [tested("2026-04-07", 40)], trainingLogs: [set] }), 40, "its session is too old to be sent, so the app's list decides");
});

test("results of one day count in any order", () => {
  const results = [tested("2026-02-10", 45), betterSet("2026-02-10", 48)];
  assert.equal(bestOn("2026-04-10", { strengthResults: results }), 48);
  assert.equal(bestOn("2026-04-10", { strengthResults: [...results].reverse() }), 48);
});

test("the plan's own number counts as a test on the day it started", () => {
  const strengthResults = [tested("2025-11-20", 60)];
  const context = contextOn("2026-02-01", { strengthResults, trainingLogs: [logged("2026-01-20", 24)] });
  assert.equal(context.history.bestRecentTests.pushUps, 30);
  assert.equal(context.history.bestBeforeBlock?.pushUps, 60, "an older best is shown, not planned from");
  assert.equal(lastTestOf(context, "pushUps")?.source, "baseline");
  assert.equal(bestOn("2026-02-01", { strengthResults, plannedSessions: [session("2026-01-20", 34, "work")], trainingLogs: [logged("2026-01-20", 34)] }), 34);
});

// The first session of a new plan is the day after: what was trained that day came before it.
test("a new plan on the day of a test starts at its own number", () => {
  const context = contextOn("2026-01-02", { strengthResults: [tested(PLAN_START, 45)], plannedSessions: [session(PLAN_START, 45, "test")], trainingLogs: [logged(PLAN_START, 45)] });
  assert.equal(context.history.bestRecentTests.pushUps, 30);
  assert.equal(context.history.bestBeforeBlock?.pushUps, 45);
  assert.deepEqual(context.history.strengthTests, { pushUps: [{ day: PLAN_START, result: 45 }] }, "and the test is kept");
});

test("every goal exercise has its own last test", () => {
  const { bestRecentTests } = contextOn("2026-07-20", {
    strengthResults: [tested("2026-02-10", 45), { ...tested("2026-05-01", 9), metric: "pullUps" }]
  }).history;
  assert.deepEqual(bestRecentTests, { pullUps: 9, pushUps: 45, plankSeconds: 60 });
});

test("the coach sees every test, the oldest first", () => {
  const { strengthTests } = contextOn("2026-07-20", {
    strengthResults: [tested("2026-05-01", 44), betterSet("2026-06-02", 47), tested("2026-02-10", 45), { ...tested("2026-05-01", 9), metric: "pullUps" }]
  }).history;
  assert.deepEqual(strengthTests, {
    pushUps: [{ day: "2026-02-10", result: 45 }, { day: "2026-05-01", result: 44 }],
    pullUps: [{ day: "2026-05-01", result: 9 }]
  });
  assert.equal("strengthTests" in contextOn("2026-02-01", {}).history, false, "nothing to show before the first test");
});

test("a test that is done but has no result is still due", () => {
  const context = contextOn("2026-02-20", { strengthResults: [], plannedSessions: [session("2026-02-10", 30, "test")] });
  assert.equal(lastTestOf(context, "pushUps")?.source, "baseline");
});

// The log sheet asks for a number, so an exercise that was skipped is saved as 0.
test("a test that was skipped is no result, unless the athlete cannot do one yet", () => {
  const skipped = contextOn("2026-04-10", { strengthResults: [tested("2026-02-10", 45), tested("2026-04-07", 0)] });
  assert.equal(skipped.history.bestRecentTests.pushUps, 45);
  assert.deepEqual(skipped.history.strengthTests, { pushUps: [{ day: "2026-02-10", result: 45 }] });
  assert.equal(lastTestOf(skipped, "pushUps")?.date, midnight("2026-02-10"), "still due");
  assert.equal(bestOn("2026-02-20", { strengthResults: [tested("2026-02-10", 0)] }), 30, "the number the plan started with");

  const none = contextOn("2026-02-20", { baseline: { pullUps: 5, pushUps: 0, plankSeconds: 60 }, strengthResults: [tested("2026-02-10", 0)] });
  assert.equal(none.history.bestRecentTests.pushUps, 0);
  assert.equal(lastTestOf(none, "pushUps")?.date, midnight("2026-02-10"), "tested: not again next week");
});

test("a test set for today is no second test in the coming days", () => {
  const context = contextOn("2026-02-20", { strengthResults: [], plannedSessions: [session("2026-02-20", 30, "test", "planned")] });
  assert.deepEqual(lastTestOf(context, "pushUps"), { date: midnight("2026-02-20"), days: 0, source: "test" });
});

// The app of before only sends sessions and logs.
test("without the list, the tests in the sessions count the same way", () => {
  const plannedSessions = [session("2026-02-10", 45, "test"), session("2026-03-20", 40, "test"), session("2026-03-24", 28, "work")];
  const trainingLogs = [logged("2026-02-10", 45), logged("2026-03-20", 40), logged("2026-03-24", 28)];
  assert.equal(bestOn("2026-03-30", { plannedSessions, trainingLogs }), 40);
  assert.equal(bestOn("2026-03-30", { plannedSessions: plannedSessions.slice(0, 1), trainingLogs }), 45);
  const deloaded = [plannedSessions[0], session("2026-03-20", 40, "test", "deload")];
  assert.equal(bestOn("2026-03-30", { plannedSessions: deloaded, trainingLogs: trainingLogs.slice(0, 2) }), 45, "a test with pain is no test");
  const skipped = contextOn("2026-03-30", { plannedSessions: plannedSessions.slice(0, 2), trainingLogs: [trainingLogs[0], logged("2026-03-20", 0)] });
  assert.equal(lastTestOf(skipped, "pushUps")?.date, midnight("2026-02-10"), "a skipped one is still due");
});

test("an entry that cannot be read is left out", () => {
  const wrong = [{ date: "yesterday" }, { date: 2026 }, { date: midnight("2026-07-21") }, { metric: "squats" }, { value: "90" }, { kind: "guess" }];
  const broken = [...wrong.map((change) => ({ ...tested("2026-03-10", 90), ...change })), null] as unknown as StrengthResult[];
  const context = contextOn("2026-07-20", { strengthResults: [...broken, tested("2026-02-10", 45)] });
  assert.equal(context.history.bestRecentTests.pushUps, 45);
  assert.equal(lastTestOf(context, "pushUps")?.date, midnight("2026-02-10"));
  assert.deepEqual(context.history.strengthTests, { pushUps: [{ day: "2026-02-10", result: 45 }] });
});
