import assert from "node:assert/strict";
import test from "node:test";
import { run, runningWeek } from "./running.fixtures";
import { withRunSteps } from "./run-steps";
import { withoutAmounts, withSummaryThatHolds } from "./run-text";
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
  for (const amount of ["6x400m", "400 metres", "10-minute", "150 bpm", "8 min", "1.5 km", "four times 90 s", "3 repetitions", "6 strides", "six strides", "four to six relaxed strides", "ten minutes",
    "10 hill repeats", "8 short accelerations", "five rounds", "two tempo blocks", "6 hills", "3 sets", "12 intervals", "six strong efforts", "4 to 6 strides", "two or three rounds"]) {
    assert.deepEqual(cleaned("Run", [`Do ${amount} now.`]).notes, [], amount);
  }
});

test("a note about effort, form, food or when to stop stays, also with a number in it", () => {
  for (const note of [
    "Run the repetitions at 5K effort, with two more possible.", "Finish with two more repetitions possible.", "Stop with 2 reps in reserve.",
    "Use what is left in the last kilometre.", "Breathe out for 3 steps.", "Eat something every 30-40 minutes.", "Take a gel after ten minutes.",
    "Stop if your calf still hurts after 10 minutes and walk home.", "Walk for 5 minutes when you feel dizzy.", "Keep 3 reps in the tank.",
    "Leave at least six hours between this run and your strength session.", "Have breakfast 2 hours before you start.",
    "Hold Zone 4 effort on the climbs.", "Run the repeats at RPE 8 effort.", "Think of the 5K repeats from last week.",
    "Run the climbs at 7/10 effort.", "Hold RPE 6 to 7 effort.",
    "Stop if your Achilles still feels tight after 10 minutes.", "If a cramp comes back within 2 km, turn back.", "Cut the run short if your chest feels tight in the first 5 minutes.",
    "Skip the last two repetitions if your form goes."
  ]) {
    assert.deepEqual(cleaned("Run", [note]).notes, [note]);
  }
});

test("the purpose says what the run is for, not how long it is", () => {
  const purpose = (text: string) => withoutAmounts(runningWeek([{ ...run("Easy run", 2, "easy", 4), purpose: text }]), null).sessions[0].purpose;
  assert.equal(purpose("Keep the legs moving. An easy 4 km with 4 x 20 s strides."), "Keep the legs moving.");
  assert.equal(purpose("Build aerobic volume without fatigue."), "Build aerobic volume without fatigue.");
});

test("the summary loses its amounts only when a limit changed a run", () => {
  const summary = "A steady week. Saturday goes to 8.5 km, 23 km in all. Wednesday stays easy.";
  const planned = { ...runningWeek([run("Easy run", 2, "easy", 6), run("Long run", 5, "long", 8.5)]), summary };
  const shorter = { ...planned, sessions: [planned.sessions[0], { ...planned.sessions[1], distanceKm: 7 }] };
  const easier = { ...planned, sessions: [{ ...planned.sessions[0], kind: "recovery" as const }, planned.sessions[1]] };
  assert.equal(withSummaryThatHolds(planned, planned).summary, summary);
  assert.equal(withSummaryThatHolds(planned, shorter).summary, "A steady week. Wednesday stays easy.");
  assert.equal(withSummaryThatHolds(planned, easier).summary, "A steady week. Wednesday stays easy.");
  for (const amount of ["This week 39 km, mostly easy.", "The number of 400 m repetitions goes up to 10 × 400 m."]) {
    const own = { ...planned, summary: `A steady week. ${amount}` };
    assert.equal(withSummaryThatHolds(own, { ...shorter, summary: own.summary }).summary, "A steady week.");
  }
});

test("the summary loses its amounts when the steps lost a part of the workout", () => {
  const line = { part: "run" as const, repeats: 1, meters: 0, seconds: 0, jogMeters: 0, jogSeconds: 0 };
  const week = (repeats: number, strides: number) => ({
    ...runningWeek([
      { ...run("400s", 2, "intervals", 7.4), workout: [{ ...line, part: "warmup" as const, meters: 1500 }, { ...line, repeats, meters: 400, jogMeters: 200 }, { ...line, part: "cooldown" as const, meters: 700 }] },
      { ...run("Easy run", 4, "easy", 3), workout: [{ ...line, meters: 2000 }, { ...line, part: "strides" as const, repeats: strides, seconds: 20, jogSeconds: 80 }] }
    ]), summary: `One hard run with ${repeats} × 400 m. Strides on Friday keep your legs quick. Saturday stays easy.`
  });
  const held = (planned: ReturnType<typeof week>) => withSummaryThatHolds(planned, withRunSteps(planned, null)).summary;
  assert.equal(held(week(10, 4)), week(10, 4).summary, "both fit");
  assert.equal(held(week(11, 4)), "Strides on Friday keep your legs quick. Saturday stays easy.", "a repetition less");
  assert.equal(held(week(10, 12)), "Saturday stays easy.", "no room for the strides");
  const fewer = week(10, 4);
  assert.equal(withSummaryThatHolds(fewer, withRunSteps({ ...fewer, sessions: fewer.sessions.slice(0, 1) }, null)).summary, "Saturday stays easy.", "a run less");
});

test("titles name the run without its amounts", () => {
  const titles: Array<[string, string, RunKind?]> = [
    ["Saturday 7 km easy long run", "Saturday easy long run"],
    ["Wednesday easy run with strides", "Wednesday easy run with strides"],
    ["Easy run with 4 × 20 s strides", "Easy run with strides"],
    ["6 × 400 m at 5K effort", "5K effort"],
    ["40-minute easy run", "Easy run"],
    ["Threshold: 3 x 10 min", "Threshold"],
    ["3 x 3K at threshold", "Threshold"],
    ["10 hill repeats", "Hill repeats", "hills"],
    ["Easy run with 6 strides", "Easy run with strides"],
    ["Easy run with six 20-second strides", "Easy run with strides"],
    ["Easy run with 4 to 6 strides", "Easy run with strides"],
    ["Easy run with four to six relaxed strides", "Easy run with relaxed strides"],
    ["4 to 6 × 20 s strides", "Strides"],
    ["400 m repeats", "Repeats", "intervals"],
    ["Week 3 hill repeats", "Week 3 hill repeats", "hills"],
    ["Zone 3 to 4 intervals", "Zone 3 to 4 intervals", "intervals"],
    ["Zone 3-4 intervals", "Zone 3-4 intervals", "intervals"],
    ["5K repeats", "5K repeats", "intervals"],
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
