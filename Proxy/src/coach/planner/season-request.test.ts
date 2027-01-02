import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { writeSeason } from "./season-answer";
import { diaryRequest, localTime, RESEARCH, runWeek, seasonAnswer, seasonContext, seasonRequest } from "./season-outline.fixtures";
import { schemaForBlocks, seasonRequestPayload } from "./season-request";
import { seasonReview, type SeasonReason } from "./season-review";
import type { CoachRequest, RunSummary } from "./types";

type Payload = {
  why: string[];
  today: string;
  calendar: { blocks: Array<Record<string, unknown>>; aroundTheRace?: unknown[] };
  limits: Record<string, unknown> & { firstBlockAtMost: Record<string, number>; runsPerWeek: Record<string, unknown>; hardRuns: Record<string, unknown> };
  usualWeekKm?: Record<string, number>;
  runs: { lastSixWeeks: Array<Record<string, unknown>>; easyRunning?: Record<string, unknown> };
  research?: Record<string, unknown>;
  start: { running: Record<string, unknown>; pullUps: Record<string, unknown> };
  history: Array<Record<string, unknown>>;
  athlete: Record<string, unknown> & { race: Record<string, unknown> };
  previousOutline?: Record<string, unknown> & { blocks: Array<Record<string, unknown>>; weeksSoFar: unknown[] };
  repairRequest?: { messages: string[] };
};

const FIRST: SeasonReason[] = [{ kind: "first", text: "This is the first outline.", opens: ["running", "pullUps", "pushUps", "plankSeconds"] }];
const payloadOf = (request: CoachRequest = seasonRequest(), extra: Partial<Parameters<typeof seasonRequestPayload>[0]> = {}) =>
  seasonRequestPayload({ request, context: seasonContext(request), previous: null, reasons: FIRST, ...extra }) as Payload;

test("the season coach reads the blocks with their dates, focus, tests, hard-run weeks, how far each may rise and the least it holds", () => {
  const { calendar, why, today } = payloadOf();
  assert.deepEqual([why, today], [["This is the first outline."], "2026-12-30"]);
  assert.equal(calendar.blocks.length, 7);
  assert.deepEqual(calendar.blocks[0], {
    block: 1, from: "2026-12-28", until: "2027-01-17", loadingWeeks: 2, easierWeekFrom: "2027-01-11", runningFocus: ["aerobic_base"],
    tests: ["timed 5K on 2027-01-16"], hardRunWeeks: ["2026-12-28", "2027-01-04"], mayTake: "half of mostAboveBlockBefore", leastWeekKm: 18
  });
  assert.deepEqual(calendar.blocks[2].tests, ["pull-ups, push-ups and plank in the week of 2027-02-15", "timed 5K on 2027-03-13"]);
  assert.equal(calendar.blocks[2].mayTake, "all of mostAboveBlockBefore");
  assert.deepEqual(calendar.blocks.map((block) => block.leastWeekKm), [18, 19, 21, 23, 25, 26, 28], "halfway to the usual distance, or to what three days hold");
  assert.equal("easierWeekFrom" in calendar.blocks[6], false, "the half year ends before it");
  assert.equal(calendar.aroundTheRace, undefined);
});

test("a block of one building week repeats the one before it, with a harder hard run", () => {
  const base = seasonRequest();
  const { calendar } = payloadOf(seasonRequest({}, { raceGoal: { ...base.running!.raceGoal, raceDate: localTime("2027-05-08"), distanceKm: 21.1 } }));
  const short = calendar.blocks.filter((block) => block.loadingWeeks === 1);
  assert.deepEqual(short.map((block) => block.mayTake), ["nothing: it repeats the block before, and only the hard run grows"]);
});

test("the request says what an amount of a block stands for, and leaves the word step to the skill", () => {
  const payload = payloadOf(seasonRequest({ profileNotes: "" }));
  const weeks = String((payload.calendar as unknown as { weeks: string }).weeks);
  assert.match(weeks, /its last building week: the first one repeats the block before, and the weeks between climb evenly\. Its runs a week count from its first week on\.$/);
  // In the skill a step is what a normal athlete adds; here it would read as the edge of what is allowed.
  assert.doesNotMatch(JSON.stringify(payload), /\bsteps?\b/i);
});

test("a normal readiness says normal, and too few logged sessions is no warning", () => {
  const request = seasonRequest();
  const context = seasonContext(request);
  const athlete = (state: typeof context.readiness.state, riskFlags: string[]) =>
    payloadOf(request, { context: { ...context, readiness: { ...context.readiness, state, riskFlags } } }).athlete;
  const normal = athlete("insufficient_history", ["insufficient_training_history", "low_last_full_month_training_count"]);
  assert.deepEqual([normal.readiness, "warningSigns" in normal], ["normal", false]);
  const sore = athlete("recovery_needed", ["recent_pain_level_4_or_higher", "insufficient_training_history"]);
  assert.deepEqual([sore.readiness, sore.warningSigns], ["recovery_needed", ["recent_pain_level_4_or_higher"]]);
});

test("the limits say what the first block and a week can hold", () => {
  const { limits } = payloadOf();
  assert.deepEqual(limits.firstBlockAtMost, { biggestWeekKm: 19, longestRunKm: 8.5, pullUps: 31, pushUps: 185, plankSeconds: 310 });
  assert.deepEqual(limits.strengthWeek, {
    pullUps: { least: 18, most: 45 }, pushUps: { least: 85, most: 315 }, plankSeconds: { least: 170, most: 630 }
  });
  assert.deepEqual([limits.runsPerWeek.atMost, limits.runsPerWeek.timesLongestRun], [3, { 1: 1, 2: 1.75, 3: 2.5 }]);
  assert.match(String(limits.runsPerWeek.rule), /^At most 1 more than in the block before\. biggestWeekKm fits when it is at most longestRunKm times the number for its runs/);
  assert.deepEqual(limits.hardRuns.atMostAWeek, { "1 runs": 0, "2 runs": 1, "3 runs": 1 });
  assert.match(String(limits.hardRuns.rule), /at or below 20% of its km; work in seconds counts at 5:45 per km\.$/);
  const everyDay = payloadOf(seasonRequest({}, { runningDays: ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] })).limits;
  assert.deepEqual([everyDay.runsPerWeek.atMost, everyDay.hardRuns.atMostAWeek], [5, { "1 runs": 0, "2 runs": 1, "3 runs": 1, "4 runs": 1, "5 runs": 2 }]);
});

test("the goal's usual distance is there when its time says something about it", () => {
  assert.deepEqual(payloadOf().usualWeekKm, { low: 45, high: 70 });
  const { goalSeconds: _, ...raceGoal } = seasonRequest().running!.raceGoal;
  const finish = payloadOf(seasonRequest({}, { raceGoal }));
  assert.equal(finish.usualWeekKm, undefined);
  assert.equal(finish.calendar.blocks.at(-1)!.leastWeekKm, 23, "without a time the line goes halfway to 30 km");
});

test("the season coach sees every run of the last six weeks: how far, how fast, how it felt", () => {
  const hard: RunSummary = {
    completedAt: localTime("2026-12-29", 18), distanceKm: 6.04, movingSeconds: 2340, elevationGainM: 10, kind: "intervals", averageHr: 158.4, rpe: 7, feelScore: 2,
    repetitions: {
      meters: [402, 398, 405, 401], seconds: [111, 109, 111, 110], paceSecPerKm: [276, 274, 274, 274], averagePaceSecPerKm: 275, averageHr: 168, averageRecovery: null, plannedTarget: null
    }
  };
  const { runs } = payloadOf(seasonRequest({}, { recentRuns: [...runWeek("2026-11-16", 12), ...runWeek("2026-12-21", 19), hard] }));
  assert.deepEqual(runs.lastSixWeeks.map((run) => run.day), ["2026-11-19", "2026-11-21", "2026-12-22", "2026-12-24", "2026-12-26", "2026-12-29"], "six weeks back from today");
  assert.deepEqual(runs.lastSixWeeks.at(-1), {
    day: "2026-12-29", km: 6, kind: "intervals", time: "39:00", pacePerKm: "6:27", heartRate: 158, effortOf10: 7, felt: "weak", repetitions: "4 x 400 m at 4:35 per km"
  });
  assert.equal(runs.easyRunning!.pacePerKm, "6:30");
  assert.deepEqual(payloadOf(seasonRequest({}, { recentRuns: [] })).runs, { lastSixWeeks: [] });
});

test("what was found about the goals comes with its ids, its day and the sites it is from", () => {
  assert.deepEqual(payloadOf(seasonRequest(), { research: RESEARCH }).research, {
    foundOn: "2026-12-29",
    findings: [
      { id: 1, text: "Runners at 17:30 usually run 45 to 70 km a week.", from: ["example.org"] },
      { id: 2, text: "Most of them do two hard runs a week.", from: ["plans.example"] }
    ]
  });
  assert.equal("research" in payloadOf(), false);
});

test("the start, the last weeks and the athlete are there without a user id or a time to the second", () => {
  const request = seasonRequest({ profileNotes: "Sore elbow in autumn." });
  const payload = payloadOf(request);
  assert.deepEqual(payload.start.running, { weeklyKm: 17, longestRunKm: 7.5, runsPerWeek: 3 }, "in the same round numbers as the limits: a block that repeats the start fits");
  assert.deepEqual(payload.start.pullUps, { best: 5, bestFrom: "the athlete's own number at the start of the plan, 2026-12-24", strictRepsAWeek: 27 });
  assert.equal(payload.history.length, 10);
  assert.deepEqual(payload.history.at(-1), { week: "2026-12-28", soFar: true, km: 5.4, runs: 1, hardRuns: 0, longestRunKm: 5.4, strengthSessions: 1, pullUps: 9, pushUps: 54, plankSeconds: 90 });
  assert.equal(payload.athlete.notes, "Sore elbow in autumn.");
  assert.deepEqual(payload.athlete.race, {
    name: "Fast 5K", date: "2028-12-24", distanceKm: 5, climbM: 0, goalTime: "17:30", goalPacePerKm: "3:30", currentTime: "28:45", currentPacePerKm: "5:45", currentIsMeasured: false, secondsToGain: 675
  });
  assert.ok(!JSON.stringify(payload).includes("synthetic"), "the user id stays on the server");
  assert.equal("equipment" in payloadOf(seasonRequest({ equipment: [] })).athlete, false, "an empty list means that nobody asked");
});

test("the season coach sees how the tests went so far", () => {
  const request = seasonRequest({ strengthResults: [
    { metric: "pushUps", date: localTime("2027-02-16"), value: 34, kind: "test" },
    { metric: "pushUps", date: localTime("2026-12-28"), value: 31, kind: "test" },
    { metric: "pushUps", date: localTime("2027-02-20"), value: 35, kind: "set" }
  ], weekStart: localTime("2027-03-01") });
  request.running!.raceGoal.timed5Ks = [{ date: localTime("2027-01-16", 9), seconds: 1500 }];
  const payload = payloadOf(request) as Payload & { start: { pushUps: Record<string, unknown> } };
  const { start, athlete } = payload;
  assert.equal(start.pushUps.best, 35);
  assert.equal(start.pushUps.bestFrom, "a better set after the test on 2027-02-16");
  assert.deepEqual(start.pushUps.tests, [{ day: "2026-12-28", result: 31 }, { day: "2027-02-16", result: 34 }]);
  assert.equal("tests" in start.pullUps, false, "not tested yet");
  assert.deepEqual(athlete.race.timed5Ks, [{ day: "2027-01-16", time: "25:00" }]);
  const onTheFirstDay = payloadOf(seasonRequest({ strengthResults: [{ metric: "pushUps", date: localTime("2026-12-24"), value: 60, kind: "test" }] })) as typeof payload;
  assert.equal(onTheFirstDay.start.pushUps.bestFrom, "the athlete's own number at the start of the plan, 2026-12-24", "tested before the plan was made");
});

test("on a rewrite the coach sees the outline of before, how it went and which amounts stay", () => {
  const before = { "2026-11-23": 12, "2026-11-30": 15, "2026-12-07": 17, "2026-12-14": 17, "2026-12-21": 18 };
  const at = diaryRequest("2026-12-28", before);
  const written = writeSeason({ request: at, context: seasonContext(at), answer: seasonAnswer(), previous: null, reasons: FIRST }).outline;
  const outline = { ...written, heldBackBy: "Your calf hurts." };
  const later = diaryRequest("2027-01-18", { ...before, "2026-12-28": 17, "2027-01-04": 19, "2027-01-11": 15, "2027-01-18": 18 }, {}, {}, ["2027-01-16"]);
  const payload = payloadOf(later, { previous: outline, reasons: [{ kind: "test", text: "The timed 5K took 25:00.", opens: ["running"] }] });
  assert.deepEqual(payload.calendar.blocks[0].stays, { pullUps: 28, pushUps: 165, plankSeconds: 270 }, "a timed 5K touches the running only");
  assert.deepEqual(payload.calendar.blocks[0].hardRunWeeks, ["2027-01-18", "2027-01-25", "2027-02-01"]);
  assert.deepEqual(Object.keys(payload.limits.firstBlockAtMost), ["biggestWeekKm", "longestRunKm"], "what stays needs no limit, and one below it would contradict it");
  const hardRun = (meters: number) => [`3 x ${meters} m at threshold effort`];
  assert.deepEqual(payload.previousOutline!.weeksSoFar, [
    { week: "2026-12-28", kind: "loading", plannedKm: "16-18", doneKm: 17, plannedHardRuns: hardRun(600), doneHardRuns: 0 },
    { week: "2027-01-04", kind: "loading", plannedKm: "18-20", doneKm: 19, plannedHardRuns: hardRun(610), doneHardRuns: 0 },
    { week: "2027-01-11", kind: "easier", plannedKm: "14-17", doneKm: 15, plannedHardRuns: [], doneHardRuns: 1 }
  ]);
  assert.equal(payload.previousOutline!.blocks.length, 6, "the block that is over is gone");
  const [block] = payload.previousOutline!.blocks;
  assert.deepEqual([block.biggestWeekKm, block.runsPerWeek, block.hardRuns], [21, 3, { "2027-01-18": hardRun(630), "2027-01-25": hardRun(640), "2027-02-01": hardRun(650) }]);
  assert.equal(payload.previousOutline!.heldBackBy, "Your calf hurts.");
  assert.equal(payload.repairRequest, undefined);

  const pullUps = payloadOf(later, { previous: outline, reasons: [{ kind: "test", text: "Pull-ups tested.", opens: ["pullUps"] }] }).calendar.blocks[0];
  assert.deepEqual(pullUps.stays, { biggestWeekKm: 21, longestRunKm: 8.5, runsPerWeek: 3, pushUps: 165, plankSeconds: 270 });
  assert.deepEqual([pullUps.hardRunWeeks, "leastWeekKm" in pullUps], [[], false], "the running stays as it is, so nothing of it is asked");
  const lessInEasierWeeks = { ...outline, weeks: outline.weeks.map((week) => (week.kind === "easier" ? { ...week, runs: 2 } : week)) };
  const { stays } = payloadOf(later, { previous: lessInEasierWeeks, reasons: [{ kind: "test", text: "Pull-ups tested.", opens: ["pullUps"] }] }).calendar.blocks[0];
  assert.deepEqual(stays, pullUps.stays, "the number of runs is that of the building weeks");
});

test("an outline made by older rules is no example: the coach writes it afresh", () => {
  const request = seasonRequest();
  const context = seasonContext(request);
  const { outline } = writeSeason({ request, context, answer: seasonAnswer(), previous: null, reasons: FIRST });
  const older = { ...outline, version: outline.version - 1 };
  const reasons = seasonReview(older, request, context);
  const payload = payloadOf(request, { previous: older, reasons });
  assert.deepEqual(payload.why, ["The way the outline is made changed. Write it as a first outline."]);
  assert.equal(payload.previousOutline, undefined);
  assert.ok(payload.calendar.blocks.every((block) => !("stays" in block)));
  const answer = seasonAnswer(undefined, { whatChanged: "Your distance grows a little faster." });
  assert.equal(writeSeason({ request, context, answer, previous: older, reasons }).outline.whatChanged, "", "it never saw the old one, so it cannot say what is different");
  assert.equal(writeSeason({ request, context, answer, previous: outline, reasons: [{ kind: "goal", text: "Another goal.", opens: ["running"] }] }).outline.whatChanged, "Your distance grows a little faster.");
});

test("a repair names what to fix and holds the answer before it", () => {
  const { repairRequest } = payloadOf(seasonRequest(), { repair: { messages: ["summary is empty."], previousAnswer: seasonAnswer() } });
  assert.deepEqual(repairRequest!.messages, ["summary is empty."]);
});

test("a race inside the half year is named with the weeks around it", () => {
  const base = seasonRequest();
  const { calendar, limits } = payloadOf(seasonRequest({}, { raceGoal: { ...base.running!.raceGoal, raceDate: localTime("2027-05-01"), distanceKm: 10 } }));
  assert.deepEqual(calendar.aroundTheRace, [
    { from: "2027-04-12", until: "2027-05-02", what: "taper and race on 2027-05-01" },
    { from: "2027-05-03", until: "2027-05-09", what: "easy weeks after the race" }
  ]);
  assert.match(JSON.stringify(limits.mostAboveBlockBefore), /down to 70%, and after the race as little as you judge right/);
  assert.match(String((calendar as unknown as { weeks: string }).weeks), /After the race they start low, and climb as fast as the weekly limits allow\.$/);
  assert.match(JSON.stringify(payloadOf().limits.mostAboveBlockBefore), /down to 70%\."/);
});

test("the answer format asks for exactly the blocks of this half year", () => {
  const schema = JSON.parse(readFileSync(join(process.cwd(), "src/coach/skills/season-coach-planner/references/season-outline.schema.json"), "utf8"));
  const forSeven = schemaForBlocks(schema, 7) as { properties: { blocks: Record<string, unknown> } };
  assert.deepEqual([forSeven.properties.blocks.minItems, forSeven.properties.blocks.maxItems], [7, 7]);
  assert.deepEqual(forSeven.properties.blocks.items, schema.properties.blocks.items);
  assert.equal(schema.properties.blocks.maxItems, 26, "the file itself stays as it is");
});
