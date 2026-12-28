import assert from "node:assert/strict";
import test from "node:test";
import { feltWorseThanUsual } from "./run-feel";
import type { RunSummary } from "./types";

function run(day: number, feelScore?: number): RunSummary {
  return { completedAt: new Date(Date.UTC(2026, 5, day, 7)).toISOString(), distanceKm: 8, movingSeconds: 2900, elevationGainM: 20, feelScore };
}

/** Earlier runs with these ratings, then the run to judge. */
function judged(earlier: Array<number | undefined>, feelScore?: number): boolean {
  const runs = [...earlier.map((score, index) => run(index + 1, score)), run(20, feelScore)];
  return feltWorseThanUsual(runs[runs.length - 1], runs);
}

test("weak stands out for someone who usually feels normal", () => {
  assert.equal(judged([3, 3, 4, 3, 2], 2), true);
  assert.equal(judged([3, 3, 4, 3, 2], 1), true);
});

test("weak is an ordinary run for someone who rates most runs weak; very weak is not", () => {
  assert.equal(judged([2, 2, 3, 2, 1], 2), false);
  assert.equal(judged([2, 2, 3, 2, 1], 1), true);
});

test("normal and better never stand out, nor does a run without a rating", () => {
  assert.equal(judged([4, 4, 4, 5, 4], 3), false);
  assert.equal(judged([3, 3, 3, 3, 3], undefined), false);
});

test("with fewer than five other rated runs there is no usual yet, so weak counts", () => {
  assert.equal(judged([2, 2, 2, 2], 2), true);
  assert.equal(judged([2, 2, 2, 2, undefined, undefined], 2), true, "runs without a rating are no usual");
});
