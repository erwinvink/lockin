import assert from "node:assert/strict";
import test from "node:test";
import { seasonProblems, writeSeason, type SeasonAnswer } from "./season-answer";
import { diaryRequest, localTime, seasonAnswer, seasonContext, seasonRequest, STEADY, type Tops } from "./season-outline.fixtures";
import type { SeasonOutline } from "./season-outline";
import type { SeasonReason } from "./season-review";
import type { DayKey } from "./training-weeks";
import type { CoachRequest } from "./types";

const BEFORE: Record<DayKey, number> = { "2026-11-23": 12, "2026-11-30": 15, "2026-12-07": 17, "2026-12-14": 17, "2026-12-21": 18 };
const problems = (answer: unknown, blocks = 7) => seasonProblems(answer as SeasonAnswer, blocks, 5);

function write(request: CoachRequest, answer: SeasonAnswer, previous: SeasonOutline | null = null, reasons: SeasonReason[] = []) {
  return writeSeason({ request, context: seasonContext(request), answer, previous, reasons }).outline;
}

test("a complete answer has no problems; missing, doubled and unreadable blocks have", () => {
  assert.deepEqual(problems(seasonAnswer()), { wrong: [], untidy: [] });
  assert.match(problems(seasonAnswer(STEADY.slice(0, 6))).wrong[0], /blocks must hold block 1 to 7 once each, in order; it holds 1, 2, 3, 4, 5, 6\./);
  const doubled = seasonAnswer();
  doubled.blocks[2].block = 2;
  assert.equal(problems(doubled).wrong.length, 1);
  const noNumber = seasonAnswer();
  noNumber.blocks[1].running.biggestWeekKm = Number.NaN;
  assert.match(problems(noNumber).wrong[0], /^Block 2: biggestWeekKm must be a number\./);
  assert.equal(problems(null).wrong.length, 1);
  assert.equal(problems({ summary: "x" }).wrong.length, 1);
});

test("texts that are empty, far too long or name a weekly amount are untidy", () => {
  const answer = seasonAnswer();
  answer.summary = Array(90).fill("word").join(" ");
  answer.blocks[0].running.purpose = "Build up to 26 km a week.";
  answer.blocks[1].strengthPurpose = "Do 180 push-ups a week.";
  answer.blocks[2].readyWhen = "";
  answer.later = "Go on toward the 5 km race in 2028.";
  const { wrong, untidy } = problems(answer);
  assert.deepEqual(wrong, []);
  assert.deepEqual(untidy, [
    "summary has 90 words: write at most 60.",
    "Block 1, running purpose names a weekly amount. The app shows the amounts; leave them out of the text.",
    "Block 2, strengthPurpose names a weekly amount. The app shows the amounts; leave them out of the text.",
    "Block 3, readyWhen is empty."
  ]);
});

test("the outline holds the texts, the choices per block and what it was written for", () => {
  const request = seasonRequest();
  const outline = write(request, seasonAnswer());
  assert.equal(outline.writtenOn, "2026-12-30");
  assert.equal(outline.reviewedOn, "2026-12-28");
  assert.equal(outline.summary, "Running leads until spring, then pull-ups.");
  assert.equal(outline.weeks.length, 26);
  assert.deepEqual(outline.blocks[1], {
    from: "2027-01-18", to: "2027-02-08", focus: ["threshold"],
    amounts: { weekKm: 21, longestRunKm: 8.5, pullUps: 28, pushUps: 165, plankSeconds: 270 },
    choice: {
      leads: "running_distance", runningPurpose: "Running of block 2.", strengthPurpose: "Strength of block 2.", readyWhen: "Ready after block 2.",
      strengthFocus: { pullUps: "strength", pushUps: "volume", plankSeconds: "hold" }
    }
  });
  assert.deepEqual(outline.basis.best, { pullUps: 5, pushUps: 30, plankSeconds: 60 });
  assert.deepEqual(outline.basis.days, { running: ["tuesday", "thursday", "saturday"], strength: ["monday", "wednesday", "friday"], strengthSessions: 3, longRun: "saturday", bar: true });
});

test("a sentence with a weekly amount never reaches the athlete", () => {
  const answer = seasonAnswer(STEADY, { summary: "Running leads. You go to 26 km a week. Then pull-ups lead.", later: "Reach 40 km a week." });
  const outline = write(seasonRequest(), answer);
  assert.equal(outline.summary, "Running leads. Then pull-ups lead.");
  assert.equal(outline.later, "");
});

test("an expected 5K needs a measured time, and a range that cannot be true is left out", () => {
  const expected = (change: Partial<SeasonAnswer["expectations"]>, request = seasonRequest()) => write(request, seasonAnswer(STEADY, { expectations: { ...seasonAnswer().expectations, ...change } })).expectations;
  const race = { low: 1420, high: 1500, note: "From 25:00 now." };
  assert.deepEqual(expected({ raceSeconds: race }).raceSeconds, { low: null, high: null, note: "Your next timed 5K will tell." });
  const { raceGoal } = seasonRequest().running!;
  const measured = seasonRequest({}, { raceGoal: { ...raceGoal, currentSeconds: 1500, currentMeasuredAt: localTime("2026-12-20", 10) } });
  assert.deepEqual(expected({ raceSeconds: race }, measured).raceSeconds, race);
  assert.equal(expected({ raceSeconds: { low: 900, high: 1000, note: "" } }, measured).raceSeconds.low, null, "from 25:00 to 15:00 in half a year");
  assert.deepEqual(expected({ pullUps: { low: 9, high: 6, note: "" } }).pullUps, { low: null, high: null, note: "Your next test will tell." });
  assert.equal(expected({ pushUps: { low: 34, high: null, note: "" } }).pushUps.low, null, "half a range is none");
  assert.deepEqual(expected({ pullUps: { low: 5, high: 8, note: "From 5 now." } }).pullUps, { low: 5, high: 8, note: "From 5 now." });
});

test("a rewrite leaves the weeks alone that no reason touched, and keeps the weeks that are over", () => {
  const first = write(diaryRequest("2026-12-28", BEFORE), seasonAnswer());
  const later = diaryRequest("2027-01-18", { ...BEFORE, "2026-12-28": 17, "2027-01-04": 19, "2027-01-11": 15, "2027-01-18": 18 }, {}, {}, ["2027-01-16"]);
  const other = STEADY.slice(1).map(([km, longest, pull, push, plank]): Tops => [km + 2, longest + 1, pull + 4, push + 20, plank + 20]);
  const reason = (opens: SeasonReason["opens"], kind: SeasonReason["kind"] = "test"): SeasonReason[] => [{ kind, text: "", opens }];

  const runningOnly = write(later, seasonAnswer(other), first, reason(["running"]));
  assert.deepEqual(runningOnly.weeks.slice(0, 3).map((week) => week.monday), ["2026-12-28", "2027-01-04", "2027-01-11"], "three weeks are over");
  assert.deepEqual(runningOnly.weeks.slice(0, 3), first.weeks.slice(0, 3));
  assert.equal(runningOnly.weeks.length, 29);
  const same = (key: "km" | "pullUps" | "pushUps" | "plankSeconds") => runningOnly.weeks.slice(3, 26).every((week, index) => JSON.stringify(week[key]) === JSON.stringify(first.weeks[index + 3][key]));
  assert.deepEqual([same("km"), same("pullUps"), same("pushUps"), same("plankSeconds")], [false, true, true, true]);
  assert.deepEqual([runningOnly.blocks[0].amounts!.weekKm, runningOnly.blocks[0].amounts!.pullUps], [22, 28], "4 km above the 18 km of the last normal weeks");

  const pullUpsOnly = write(later, seasonAnswer(other), first, reason(["pullUps"]));
  assert.deepEqual(pullUpsOnly.weeks.slice(3, 26).map((week) => [week.km, week.longestRunKm, week.pushUps]), first.weeks.slice(3, 26).map((week) => [week.km, week.longestRunKm, week.pushUps]));
  assert.notDeepEqual(pullUpsOnly.weeks[5].pullUps, first.weeks[5].pullUps);

  const longer = write(later, seasonAnswer(other), first, reason([], "horizon"));
  assert.deepEqual(longer.weeks.slice(3, 26).map(({ monday, km, pullUps }) => [monday, km, pullUps]), first.weeks.slice(3).map(({ monday, km, pullUps }) => [monday, km, pullUps]));
  assert.ok(longer.weeks.slice(26).every((week) => week.km !== null), "and three new weeks at the end");
});
