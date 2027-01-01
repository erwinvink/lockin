import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { writeSeason } from "./season-answer";
import { diaryRequest, localTime, seasonAnswer, seasonContext, seasonRequest } from "./season-outline.fixtures";
import { schemaForBlocks, seasonRequestPayload } from "./season-request";
import type { SeasonReason } from "./season-review";
import type { CoachRequest } from "./types";

type Payload = {
  why: string[];
  today: string;
  calendar: { blocks: Array<Record<string, unknown>>; aroundTheRace?: unknown[] };
  limits: Record<string, unknown> & { firstBlockAtMost: Record<string, number> };
  start: { running: Record<string, unknown>; pullUps: Record<string, unknown> };
  history: Array<Record<string, unknown>>;
  athlete: Record<string, unknown> & { race: Record<string, unknown> };
  previousOutline?: { blocks: Array<Record<string, unknown>>; weeksSoFar: unknown[] };
  repairRequest?: { messages: string[] };
};

const FIRST: SeasonReason[] = [{ kind: "first", text: "This is the first outline.", opens: ["running", "pullUps", "pushUps", "plankSeconds"] }];
const payloadOf = (request: CoachRequest = seasonRequest(), extra: Partial<Parameters<typeof seasonRequestPayload>[0]> = {}) =>
  seasonRequestPayload({ request, context: seasonContext(request), previous: null, reasons: FIRST, ...extra }) as Payload;

test("the season coach reads the blocks with their dates, focus, tests and how far each may rise", () => {
  const { calendar, why, today } = payloadOf();
  assert.deepEqual([why, today], [["This is the first outline."], "2026-12-30"]);
  assert.equal(calendar.blocks.length, 7);
  assert.deepEqual(calendar.blocks[0], {
    block: 1, from: "2026-12-28", until: "2027-01-17", loadingWeeks: 2, easierWeekFrom: "2027-01-11", runningFocus: ["aerobic_base"],
    tests: ["timed 5K on 2027-01-16"], mayRise: "half a step"
  });
  assert.deepEqual(calendar.blocks[2].tests, ["pull-ups, push-ups and plank in the week of 2027-02-15", "timed 5K on 2027-03-13"]);
  assert.equal(calendar.blocks[2].mayRise, "a full step");
  assert.equal("easierWeekFrom" in calendar.blocks[6], false, "the half year ends before it");
  assert.equal(calendar.aroundTheRace, undefined);
});

test("the limits say what the first block and a week can hold", () => {
  const { limits } = payloadOf();
  assert.deepEqual(limits.firstBlockAtMost, { biggestWeekKm: 19, longestRunKm: 8.5, pullUps: 31, pushUps: 185, plankSeconds: 310 });
  assert.deepEqual(limits.strengthWeek, {
    pullUps: { least: 18, most: 45 }, pushUps: { least: 85, most: 315 }, plankSeconds: { least: 170, most: 630 }
  });
  assert.match(String(limits.runsInAWeek), /at most 3 runs/);
  assert.match(String(limits.runsInAWeek), /biggestWeekKm stays at or below 2\.5 × longestRunKm/);
});

test("the start, the last weeks and the athlete are there without a user id or a time to the second", () => {
  const request = seasonRequest({ profileNotes: "Sore elbow in autumn." });
  const payload = payloadOf(request);
  assert.deepEqual(payload.start.running, { weeklyKm: 17, longestRunKm: 7.5, runsPerWeek: 3 }, "in the same round numbers as the limits: a block that repeats the start fits");
  assert.deepEqual(payload.start.pullUps, { best: 5, bestFrom: "the athlete's own number at the start of the plan, 2026-12-24", strictRepsAWeek: 27 });
  assert.equal(payload.history.length, 10);
  assert.deepEqual(payload.history.at(-1), { week: "2026-12-28", soFar: true, km: 5.4, runs: 1, longestRunKm: 5.4, strengthSessions: 1, pullUps: 9, pushUps: 54, plankSeconds: 90 });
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
  const { outline } = writeSeason({ request: at, context: seasonContext(at), answer: seasonAnswer(), previous: null, reasons: FIRST });
  const later = diaryRequest("2027-01-18", { ...before, "2026-12-28": 17, "2027-01-04": 19, "2027-01-11": 15, "2027-01-18": 18 }, {}, {}, ["2027-01-16"]);
  const payload = payloadOf(later, { previous: outline, reasons: [{ kind: "test", text: "The timed 5K took 25:00.", opens: ["running"] }] });
  assert.deepEqual(payload.calendar.blocks[0].stays, { pullUps: 28, pushUps: 165, plankSeconds: 270 }, "a timed 5K touches the running only");
  assert.deepEqual(payload.previousOutline!.weeksSoFar, [
    { week: "2026-12-28", kind: "loading", plannedKm: "16-18", doneKm: 17 }, { week: "2027-01-04", kind: "loading", plannedKm: "18-20", doneKm: 19 }, { week: "2027-01-11", kind: "easier", plannedKm: "14-17", doneKm: 15 }
  ]);
  assert.equal(payload.previousOutline!.blocks.length, 6, "the block that is over is gone");
  assert.equal(payload.previousOutline!.blocks[0].biggestWeekKm, 21);
  assert.equal(payload.repairRequest, undefined);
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
  assert.match(JSON.stringify(limits.aFullStep), /down to 70%, and after the race as little as you judge right/);
  assert.match(JSON.stringify(payloadOf().limits.aFullStep), /down to 70%\."/);
});

test("the answer format asks for exactly the blocks of this half year", () => {
  const schema = JSON.parse(readFileSync(join(process.cwd(), "src/coach/skills/season-coach-planner/references/season-outline.schema.json"), "utf8"));
  const forSeven = schemaForBlocks(schema, 7) as { properties: { blocks: Record<string, unknown> } };
  assert.deepEqual([forSeven.properties.blocks.minItems, forSeven.properties.blocks.maxItems], [7, 7]);
  assert.deepEqual(forSeven.properties.blocks.items, schema.properties.blocks.items);
  assert.equal(schema.properties.blocks.maxItems, 26, "the file itself stays as it is");
});
