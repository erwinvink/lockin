import assert from "node:assert/strict";
import test from "node:test";
import { maxHardRunsFor } from "./running-guardrails";
import { easierHardRuns, fitHardRuns, hardKm, hardRunText, isReadableHardRun, mostHardRuns, workPaceSecPerKm, type HardRun } from "./season-hard-runs";
import { seasonContext, seasonRequest } from "./season-outline.fixtures";

const run = (effort: HardRun["effort"], repeats: number, meters: number, seconds = 0): HardRun => ({ effort, repeats, meters, seconds });
const PACE = 345;

test("beside the long run a week of three or four runs has room for one hard run, a week of five for two", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(mostHardRuns), [0, 0, 1, 1, 1, 2]);
  for (const runs of [3, 4, 5]) assert.equal(mostHardRuns(runs) + 1, maxHardRunsFor(runs), "the limit of the weekly plan, which counts the long run");
});

test("only the repetitions count, and timed ones at the pace of now", () => {
  assert.equal(hardKm([run("threshold", 4, 1000), run("fast", 8, 200)], PACE), 5.6);
  assert.equal(hardKm([run("hills", 10, 0, 30)], PACE), 0.9, "ten times 30 seconds at 5:45 per km");
  assert.equal(hardKm([], PACE), 0);
});

test("a week keeps no more hard running than it can carry", () => {
  const fit = (runs: HardRun[], weekKm: number, runsPerWeek = 4) => fitHardRuns(runs, { weekKm, runsPerWeek, pace: PACE });
  assert.deepEqual(fit([run("threshold", 4, 1000)], 24), [run("threshold", 4, 1000)], "a sixth of the week stays as it is");
  assert.deepEqual(fit([run("five_k", 8, 1000)], 24), [run("five_k", 4, 1000)], "a fifth of 24 km is 4.8 km");
  assert.deepEqual(fit([run("steady", 1, 8000)], 30), [run("steady", 1, 6000)], "one long block gets shorter");
  assert.deepEqual(fit([run("steady", 1, 0, 3000)], 30), [run("steady", 1, 0, 2040)], "and so does a timed one: 34 minutes");
  assert.deepEqual(fit([run("threshold", 4, 1000), run("fast", 6, 200)], 30), [run("threshold", 4, 1000)], "the second hard run needs a fifth run");
  assert.deepEqual(fit([run("threshold", 5, 1000), run("five_k", 6, 800)], 40, 5), [run("threshold", 5, 1000), run("five_k", 3, 800)], "the smaller, second one gives way first");
  assert.deepEqual(fit([run("threshold", 2, 4400)], 20), [run("threshold", 1, 4000)], "where no whole repetition fits, a shorter one stays");
  assert.deepEqual(fit([run("five_k", 5, 1000)], 4), [run("five_k", 1, 500)]);
  assert.deepEqual(fit([run("threshold", 5, 1000), run("five_k", 6, 800)], 27, 5), [run("threshold", 5, 1000)], "but a second hard run goes");
  assert.deepEqual(fit([run("fast", 6, 200)], 30, 1), []);
});

test("an easier week keeps the first hard run with about half the work", () => {
  assert.deepEqual(easierHardRuns([run("threshold", 5, 1000), run("fast", 8, 200)]), [run("threshold", 3, 1000)]);
  assert.deepEqual(easierHardRuns([run("steady", 1, 6000)]), [run("steady", 1, 3000)]);
  assert.deepEqual(easierHardRuns([run("steady", 1, 0, 1500)]), [run("steady", 1, 0, 720)], "whole minutes");
  assert.deepEqual(easierHardRuns([]), []);
});

test("a hard run needs whole repetitions and one length", () => {
  const readable = [run("fast", 6, 200), run("hills", 8, 0, 30), run("steady", 1, 6000)];
  const broken = [run("fast", 0, 200), run("fast", 2.5, 200), run("fast", 6, 0), run("fast", 6, 200, 60), run("fast", 6, -200), run("fast", 6, 199.5), run("hills", 8, 0, 30.5), run("sprint" as HardRun["effort"], 6, 200), null, { effort: "fast" }];
  assert.ok(readable.every(isReadableHardRun));
  assert.ok(broken.every((entry) => !isReadableHardRun(entry)));
});

test("timed work is counted at the pace the athlete races now, or at an ordinary one", () => {
  assert.equal(workPaceSecPerKm(seasonRequest()), 345, "28:45 over 5 km");
  const { raceGoal } = seasonRequest().running!;
  assert.equal(workPaceSecPerKm(seasonRequest({}, { raceGoal: { ...raceGoal, currentSeconds: undefined } })), 330);
  assert.equal(workPaceSecPerKm(seasonRequest({}, { raceGoal: { ...raceGoal, distanceKm: 42.2, currentSeconds: 4 * 3600 } })), 330);
  assert.ok(seasonContext(seasonRequest()).running, "the fixture runs");
});

test("a hard run reads as a runner writes it", () => {
  assert.equal(hardRunText(run("threshold", 4, 1000)), "4 x 1000 m at threshold effort");
  assert.equal(hardRunText(run("hills", 8, 0, 30)), "8 x 30 s uphill");
  assert.equal(hardRunText(run("steady", 1, 0, 1500)), "25 min at a steady effort");
  assert.equal(hardRunText(run("fast", 6, 0, 90)), "6 x 90 s fast");
  assert.equal(hardRunText(run("five_k", 1, 3000)), "3000 m at 5K effort");
});
