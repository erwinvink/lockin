import assert from "node:assert/strict";
import test from "node:test";
import { seasonFacts } from "./season-facts";
import { seasonContext, seasonRequest } from "./season-outline.fixtures";
import { mostAfter, OUTLINE_LIMITS, stepShare, weekHolds } from "./season-outline";
import { seasonRequestPayload } from "./season-request";
import type { CoachRequest } from "./types";

const factsOf = (request: CoachRequest) => seasonFacts(request, seasonContext(request))!;
/** Someone who starts from nothing and is free to run on these days. */
const beginner = (runningDays: string[]) => seasonRequest({}, { recentRuns: [], baselineWeeklyKm: 0, longestRecentRunKm: 0, runningDays, longRunDay: undefined, longRunDayOffset: undefined });

test("the least distance of a block is never more than its longest run and its running days can hold", () => {
  for (const days of [["saturday"], ["tuesday", "saturday"], ["tuesday", "thursday", "saturday"], ["monday", "tuesday", "thursday", "saturday", "sunday"]]) {
    for (const request of [beginner(days), seasonRequest({}, { runningDays: days })]) {
      const { blocks, start, limits, leastWeekKm } = factsOf(request);
      let [km, longest, runs] = [start.running.weeklyKm, start.running.longestRunKm, start.running.runsPerWeek];
      leastWeekKm.forEach((least, index) => {
        const up = stepShare(blocks[index]);
        [km, longest, runs] = [mostAfter("weekKm", km, up), Math.min(limits.longestRunKm, mostAfter("longestRunKm", longest, up)), Math.min(limits.runsPerWeek, runs + OUTLINE_LIMITS.moreRunsPerBlock)];
        assert.ok(least === null || least <= Math.min(km, weekHolds(longest, runs)), `${days.length} days, block ${index + 1}: at least ${least} km, where ${runs} runs with a longest one of ${longest} km hold ${weekHolds(longest, runs)}`);
      });
    }
  }
});

test("the least distance fits the round numbers that the coach reads and answers in", () => {
  // 17 km over two days: a longest run of 8.75 km would hold 15 km, but the coach can only answer 8.5 km, which holds 14.
  const request = seasonRequest({}, { runningDays: ["tuesday", "saturday"], longestRecentRunKm: 6.75 });
  const facts = factsOf(request);
  const { firstBlockAtMost } = (seasonRequestPayload({ request, context: seasonContext(request), previous: null, reasons: [] }) as { limits: { firstBlockAtMost: { biggestWeekKm: number; longestRunKm: number } } }).limits;
  assert.ok(facts.leastWeekKm[0]! <= Math.min(firstBlockAtMost.biggestWeekKm, weekHolds(firstBlockAtMost.longestRunKm, 2)), `at least ${facts.leastWeekKm[0]} km, with at most ${JSON.stringify(firstBlockAtMost)}`);
});

test("who already runs what the goal takes keeps at least that", () => {
  const request = seasonRequest({}, { raceGoal: { ...seasonRequest().running!.raceGoal, goalSeconds: 30 * 60 } });
  const { start, usualWeekKm, leastWeekKm } = factsOf(request);
  assert.ok(start.running.weeklyKm > usualWeekKm!.low);
  assert.deepEqual(leastWeekKm, Array(7).fill(usualWeekKm!.low));
});

test("a beginner with one running day is asked for the one run that can grow", () => {
  const { start, leastWeekKm } = factsOf(beginner(["saturday"]));
  assert.deepEqual(start.running, { weeklyKm: 6, longestRunKm: 3, runsPerWeek: 1 });
  assert.equal(leastWeekKm[0], 4, "3 km, and half a step of 2 km");
  assert.ok(leastWeekKm.every((km, index) => index === 0 || km! >= leastWeekKm[index - 1]!));
});
