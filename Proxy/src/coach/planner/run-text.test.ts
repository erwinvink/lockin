import assert from "node:assert/strict";
import test from "node:test";
import { run, runningWeek } from "./running.fixtures";
import { withoutAmounts } from "./run-text";
import type { RunKind } from "./types";

const cleaned = (title: string, notes: string[] = [], kind: RunKind = "easy", raceDayOffset: number | null = null) =>
  withoutAmounts(runningWeek([{ ...run(title, 2, kind, 7), notes }]), raceDayOffset).sessions[0];

test("notes keep how to run it and lose what to run, which is in the steps", () => {
  assert.deepEqual(cleaned("Easy run", [
    "Run the first 2 km at an easy, conversational effort.",
    "Include 4 × 20 seconds relaxed-fast on flat ground, with 75–90 seconds of easy jogging between strides.",
    "Finish easy within the 3.6 km total. Skip the strides if your legs still feel heavy."
  ]).notes, ["Skip the strides if your legs still feel heavy."]);
  assert.deepEqual(cleaned("Long run", [
    "Start around 7:05–7:15/km and settle into a comfortable rhythm.",
    "Keep the effort even over gentle rises rather than forcing the pace.",
    "Finish at the same easy effort. No fast final kilometre."
  ]).notes, [
    "Keep the effort even over gentle rises rather than forcing the pace.",
    "Finish at the same easy effort. No fast final kilometre."
  ]);
  for (const amount of ["6x400m", "400 metres", "10-minute", "150 bpm", "8 min", "1.5 km", "four times 90 s", "3 repetitions", "6 strides"]) {
    assert.deepEqual(cleaned("Run", [`Do ${amount} now.`]).notes, [], amount);
  }
});

test("a note about effort at a race distance or in words stays", () => {
  for (const note of ["Run the repetitions at 5K effort, with two more possible.", "Use what is left in the last kilometre.", "Breathe out for 3 steps."]) {
    assert.deepEqual(cleaned("Run", [note]).notes, [note]);
  }
});

test("titles name the run without its amounts", () => {
  const titles: Array<[string, string, RunKind?]> = [
    ["Saturday 7 km easy long run", "Saturday easy long run"],
    ["Wednesday easy run with strides", "Wednesday easy run with strides"],
    ["Easy run with 4 × 20 s strides", "Easy run with strides"],
    ["6 × 400 m at 5K effort", "5K effort"],
    ["40-minute easy run", "Easy run"],
    ["Threshold: 3 x 10 min", "Threshold"],
    ["6 × 400 m", "Intervals", "intervals"],
    ["8 km", "Tempo run", "tempo"],
    ["5K test", "5K test", "intervals"],
    ["3K time trial", "3K time trial", "intervals"]
  ];
  for (const [title, expected, kind] of titles) assert.equal(cleaned(title, [], kind).title, expected);
});

test("the race keeps its own name", () => {
  assert.equal(cleaned("Ten Miles 16 km", [], "long", 2).title, "Ten Miles 16 km");
  assert.equal(cleaned("Ten Miles 16 km", [], "long", 5).title, "Ten Miles");
});
