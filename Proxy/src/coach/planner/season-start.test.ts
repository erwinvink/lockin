import assert from "node:assert/strict";
import test from "node:test";
import { seasonHistory, seasonStart } from "./season-start";
import { localTime, runWeek, seasonContext, seasonRequest, strengthSession } from "./season-outline.fixtures";
import type { CoachRequest, RunSummary } from "./types";

const startOf = (request: CoachRequest) => seasonStart(request, seasonContext(request));
const historyOf = (request: CoachRequest) => seasonHistory(request, seasonContext(request));
const run = (day: string, distanceKm: number, kind = "easy", hour = 18): RunSummary =>
  ({ completedAt: localTime(day, hour), distanceKm, movingSeconds: distanceKm * 390, elevationGainM: 0, kind });

test("the history is by calendar week in the athlete's own time, oldest first", () => {
  const history = historyOf(seasonRequest({}, { recentRuns: [run("2026-12-20", 5, "easy", 23), run("2026-12-21", 6, "easy", 1), run("2026-12-26", 7.4, "long"), run("2026-12-29", 4)] }));
  assert.deepEqual(history.slice(-3).map((week) => [week.monday, week.km, week.runs, week.longestRunKm]), [
    ["2026-12-14", 5, 1, 5],
    ["2026-12-21", 13.4, 2, 7.4],
    ["2026-12-28", 4, 1, 4]
  ]);
  assert.equal(history.length, 10);
  assert.equal(history.at(-1)?.soFar, true, "this week is not over");
  assert.equal(history.at(-2)?.soFar, undefined);
});

test("a week counts its hard runs: tempo, intervals, hills and a race", () => {
  const recentRuns = [
    run("2026-12-14", 5, "tempo"), run("2026-12-15", 4), run("2026-12-17", 5, "intervals"), run("2026-12-20", 8, "long"),
    run("2026-12-22", 5, "hills"), run("2026-12-27", 10, "race"), run("2026-12-29", 4, "easy")
  ];
  assert.deepEqual(historyOf(seasonRequest({}, { recentRuns })).slice(-3).map((week) => week.hardRuns), [2, 2, 0]);
});

test("a week adds up its runs as they were run and rounds once, like the app", () => {
  const week = historyOf(seasonRequest({}, { recentRuns: [run("2026-12-21", 5.44), run("2026-12-23", 5.44), run("2026-12-25", 5.44)] })).at(-2)!;
  assert.equal(week.km, 16.3);
});

test("strength counts what was done: sets times reps of the goal exercises", () => {
  const plannedSessions = [
    strengthSession("2026-12-21"),
    strengthSession("2026-12-23", undefined, "missed"),
    strengthSession("2026-12-25", { pullUps: 4, pushUps: 20, plankSeconds: 40 }, "partial"),
    { ...strengthSession("2026-12-26"), exercises: [{ exercise: "negativePullUp" as const, sets: 3, targetReps: 3, targetSeconds: 0 }] }
  ];
  const week = historyOf(seasonRequest({ plannedSessions })).at(-2)!;
  assert.deepEqual([week.strengthSessions, week.pullUps, week.pushUps, week.plankSeconds], [3, 9 + 6, 54 + 30, 90 + 60], "half of a session that was cut short");
});

test("running starts at the middle one of the last three normal weeks", () => {
  const steady = startOf(seasonRequest());
  assert.equal(steady.running.weeklyKm, 17, "15, 17 and 19 km");
  assert.equal(steady.running.longestRunKm, 7.6);
  assert.equal(steady.running.runsPerWeek, 3);
});

test("a last week well above the others lifts the start only as far as the athlete has shown before", () => {
  const start = (...weeks: Array<[string, number]>) =>
    startOf(seasonRequest({}, { recentRuns: [...weeks.flatMap(([monday, km]) => runWeek(monday, km)), run("2026-12-29", 5)] })).running.weeklyKm;
  const comingBack: Array<[string, number]> = [["2026-12-07", 5], ["2026-12-14", 8], ["2026-12-21", 21]];
  assert.equal(start(...comingBack), 12, "one big week proves 4 km above the usual 8 km");
  assert.equal(start(["2026-10-26", 24], ["2026-11-02", 23], ...comingBack), 17.9, "85% of last week, because it is known ground");
  assert.equal(start(["2026-12-07", 18], ["2026-12-14", 18], ["2026-12-21", 30]), 22);
});

test("the longest run at the start is at most half of the week", () => {
  const oneLongRun = [...runWeek("2026-12-14", 15), run("2026-12-21", 3), run("2026-12-23", 3), run("2026-12-26", 11, "long")];
  const { running } = startOf(seasonRequest({}, { recentRuns: [...runWeek("2026-12-07", 15), ...oneLongRun] }));
  assert.deepEqual([running.weeklyKm, running.longestRunKm], [15, 7.5]);
});

test("an easier, sick or race week is not the level", () => {
  const weeks: Array<[string, number]> = [["2026-12-14", 18], ["2026-12-21", 19], ["2026-12-28", 20], ["2027-01-04", 21]];
  const recentRuns = weeks.flatMap(([monday, km]) => runWeek(monday, km));
  const afterEasierWeek = startOf(seasonRequest({ weekStart: localTime("2027-01-18") }, { recentRuns: [...recentRuns, ...runWeek("2027-01-11", 13)] }));
  assert.equal(afterEasierWeek.running.weeklyKm, 20, "19, 20 and 21 km, not the easier 13 km");
  const afterSickWeek = startOf(seasonRequest({ weekStart: localTime("2027-01-11") }, { recentRuns: [...recentRuns.slice(0, -3), ...runWeek("2027-01-04", 3)] }));
  assert.equal(afterSickWeek.running.weeklyKm, 18, "18, 19 and 20 km before it, and this week may hold 18 at most");
  const { raceGoal } = seasonRequest().running!;
  const raced = startOf(seasonRequest({}, { recentRuns: [...recentRuns.slice(0, 6), run("2026-12-27", 42, "race")], raceGoal: { ...raceGoal, raceDate: localTime("2026-12-27"), distanceKm: 42 } }));
  assert.equal(raced.running.longestRunKm, 7.6, "a race is no training run");
});

test("two or three quiet weeks bring the start down, one does not", () => {
  const before = [...runWeek("2026-11-23", 30), ...runWeek("2026-11-30", 30), ...runWeek("2026-12-07", 30)];
  const level = (recentRuns: RunSummary[]) => startOf(seasonRequest({}, { recentRuns })).running;
  assert.equal(level([...before, ...runWeek("2026-12-14", 30), run("2026-12-22", 4)]).weeklyKm, 24.5, "one: only the limit of this week holds it back");
  // 70% would be 21 km, but after two weeks without a run this week may hold no more than 15.8 km.
  assert.equal(level(before).weeklyKm, 15.8);
  assert.ok(level(before).longestRunKm <= 7.9, "and the long run comes down with it");
});

test("the history says why a week was not a normal one", () => {
  const weeks: Array<[string, number]> = [["2026-12-14", 18], ["2026-12-21", 19], ["2026-12-28", 20], ["2027-01-04", 21], ["2027-01-11", 13]];
  const notes = historyOf(seasonRequest({ weekStart: localTime("2027-01-18") }, { recentRuns: weeks.flatMap(([monday, km]) => runWeek(monday, km)) })).map((week) => week.note);
  assert.deepEqual(notes.slice(-4), [undefined, undefined, "planned recovery week, done lighter", undefined]);
});

test("after a month without running the start is low, whatever the athlete once ran", () => {
  const { running } = startOf(seasonRequest({}, { recentRuns: runWeek("2026-11-02", 40), baselineWeeklyKm: 40, longestRecentRunKm: 18 }));
  assert.equal(running.weeklyKm, 16, "40% of the old week");
  assert.ok(running.longestRunKm <= 8);
  const nothingKnown = startOf(seasonRequest({}, { recentRuns: [], baselineWeeklyKm: 0, longestRecentRunKm: 0 })).running;
  assert.ok(nothingKnown.weeklyKm >= 6 && nothingKnown.longestRunKm >= 3, "someone who starts gets short runs, not nothing");
});

test("strength starts at the usual week, or at the least a normal week holds", () => {
  const start = startOf(seasonRequest());
  assert.deepEqual(start.pullUps, { best: 5, weekly: 27 });
  assert.deepEqual([start.pushUps.weekly, start.plankSeconds.weekly], [162, 270]);
  const none = startOf(seasonRequest({ plannedSessions: [] }));
  // Two sessions of three sets at 45% of the best: 3 pull-ups, 14 push-ups and 27 seconds.
  assert.deepEqual([none.pullUps.weekly, none.pushUps.weekly, none.plankSeconds.weekly], [18, 84, 162]);
});

test("someone with one strength session a week starts at the work of one session", () => {
  for (const once of [{ trainingDays: ["monday"] }, { weeklySessions: 1 }]) {
    const start = startOf(seasonRequest({ plannedSessions: [], ...once }));
    assert.deepEqual([start.pullUps.weekly, start.pushUps.weekly, start.plankSeconds.weekly], [9, 42, 81], JSON.stringify(once));
  }
});

test("an older app that sends no running days still gets a start", () => {
  const request = seasonRequest({}, { recentRuns: [] });
  delete (request.running as { runningDays?: string[] }).runningDays;
  assert.equal(startOf(request).running.runsPerWeek, 3);
});

test("strict reps are no measure without a bar, or with a best of one", () => {
  const pullUps = (overrides: Partial<CoachRequest>) => startOf(seasonRequest({ plannedSessions: [], ...overrides })).pullUps.weekly;
  assert.equal(pullUps({ baseline: { pullUps: 0, pushUps: 30, plankSeconds: 60 } }), 0);
  assert.equal(pullUps({ baseline: { pullUps: 1, pushUps: 30, plankSeconds: 60 } }), 0, "every single one would be a test");
  assert.equal(pullUps({ equipment: ["dumbbells"] }), 0, "no bar");
  assert.equal(pullUps({ baseline: { pullUps: 2, pushUps: 30, plankSeconds: 60 } }), 6);
});
