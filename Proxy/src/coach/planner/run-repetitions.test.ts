import assert from "node:assert/strict";
import test from "node:test";
import { runRepetitions } from "./run-repetitions";
import type { RunLap, RunSummary } from "./types";

function lap(kind: RunLap["kind"], meters: number, seconds: number, averageHr = 0): RunLap {
  return { kind, meters, seconds, averageHr };
}

function repetitionRun(laps: RunLap[] | undefined, overrides: Partial<RunSummary> = {}): RunSummary {
  return { completedAt: "2026-06-10T07:00:00Z", distanceKm: 3.4, movingSeconds: 1300, elevationGainM: 5, kind: "intervals", laps, ...overrides };
}

const LAPS = [
  lap("warmup", 1500, 600, 130),
  lap("work", 200, 48, 150),
  lap("recover", 190, 90, 145),
  lap("work", 200, 50, 156),
  lap("recover", 210, 100, 146),
  lap("work", 200, 46, 162),
  lap("cooldown", 900, 380, 140)
];

test("the repetitions are read on their own, without the easy legs around them", () => {
  assert.deepEqual(runRepetitions(repetitionRun(LAPS, { plannedTarget: { type: "pace", low: 250, high: 270 } })), {
    meters: [200, 200, 200],
    seconds: [48, 50, 46],
    paceSecPerKm: [240, 250, 230],
    averagePaceSecPerKm: 240,
    averageHr: 156,
    averageRecovery: { meters: 200, seconds: 95 },
    plannedTarget: { type: "pace", low: 250, high: 270 }
  });
});

test("the average pace counts the metres that were run, not the repetitions", () => {
  // 400 m at 240 s/km and 100 m at 200 s/km: 116 s over 500 m, not (240 + 200) / 2.
  const repetitions = runRepetitions(repetitionRun([lap("warmup", 1000, 400), lap("work", 400, 96), lap("recover", 200, 90), lap("work", 100, 20)]));

  assert.equal(repetitions?.averagePaceSecPerKm, 232);
});

test("one block between the easy legs counts as one repetition", () => {
  const tempo = runRepetitions(repetitionRun([lap("warmup", 1500, 600), lap("work", 4000, 1200, 160), lap("cooldown", 800, 330)], { kind: "tempo" }));

  assert.deepEqual([tempo?.meters, tempo?.paceSecPerKm, tempo?.averageRecovery, tempo?.plannedTarget], [[4000], [300], null, null]);
});

test("a run without separate work legs has no repetitions", () => {
  // Running on after the last step does not turn the steps before it into repetitions.
  const ranOn = [lap("work", 2000, 720), lap("work", 2000, 730), lap("run", 1000, 420)];
  for (const laps of [undefined, [], [lap("work", 5000, 1800)], [lap("warmup", 1000, 400), lap("cooldown", 1000, 400)], ranOn]) {
    assert.equal(runRepetitions(repetitionRun(laps)), null);
  }
});

test("a planned run without a target asked nothing of the repetitions", () => {
  assert.equal(runRepetitions(repetitionRun(LAPS, { plannedTarget: { type: "none", low: 0, high: 0 } }))?.plannedTarget, null);
});

test("an unknown heart rate stays unknown", () => {
  const repetitions = runRepetitions(repetitionRun([lap("warmup", 1000, 400), lap("work", 200, 48), lap("work", 200, 48)]));

  assert.equal(repetitions?.averageHr, null);
});
