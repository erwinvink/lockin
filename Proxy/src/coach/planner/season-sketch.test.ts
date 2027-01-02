import assert from "node:assert/strict";
import test from "node:test";
import { writeSeason } from "./season-answer";
import type { HardRun } from "./season-hard-runs";
import { blockAnswer, diaryRequest, everyWeek, localTime, seasonAnswer, seasonContext, seasonRequest, STEADY, strengthSession, THREE_600 } from "./season-outline.fixtures";
import { seasonSketch, type SketchDay } from "./season-sketch";
import { addDays, weekdayOf, type DayKey } from "./training-weeks";
import type { CoachRequest, PlannedSession, RunKind, RunningRequest, RunningWeek, WeeklyPlan } from "./types";

const weeks: Record<DayKey, number> = { "2026-12-07": 17, "2026-12-14": 17, "2026-12-21": 18, "2026-12-28": 18 };
const TODAY: DayKey = "2026-12-30";

function week(runs: Array<[offset: number, kind: RunKind]>, strength: number[]): { runningWeek: RunningWeek; strengthWeek: WeeklyPlan } {
  return {
    runningWeek: { summary: "", safetyFlags: [], sessions: runs.map(([dayOffset, kind]) => ({
      title: kind, dayOffset, kind, purpose: "", distanceKm: 5, durationMinutes: 30, elevationMeters: 0, target: { type: "hr", low: 130, high: 145 }, zone: "Zone 2", notes: []
    })) },
    strengthWeek: { summary: "", contextState: "building", safetyFlags: [], sessions: strength.map((dayOffset) => ({ dayOffset })) } as unknown as WeeklyPlan
  };
}
/** Wednesday 30 December: easy on Thursday, long on Saturday, quality on Tuesday; strength on Friday and Monday, and today. */
const usual = week([[1, "easy"], [3, "long"], [6, "intervals"]], [2, 5]);

function sketch(request: CoachRequest = diaryRequest(TODAY, weeks), plan = usual): SketchDay[] {
  return seasonSketch({ request, context: seasonContext(request), ...plan });
}
const NAMES = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
/** The days of one calendar week as "Tu quality, We strength". */
const text = (days: SketchDay[], monday: DayKey) => days.filter(({ date }) => date >= monday && date <= addDays(monday, 6))
  .map((day) => `${NAMES[weekdayOf(day.date)]} ${[day.run, day.strength && "strength"].filter(Boolean).join("+")}`).join(", ");

test("the sketch starts after the six exact days and ends on a Sunday, four weeks or more from today", () => {
  const days = sketch();
  assert.equal(days[0].date, "2027-01-06");
  assert.ok(days.every((day) => day.run || day.strength), "a rest day is no entry");
  assert.equal(days.at(-1)!.date, "2027-01-30");
  assert.deepEqual([...days].sort((a, b) => a.date.localeCompare(b.date)), days);
});

test("every week keeps the usual weekdays, with one faster run, the long run on its day and a free day", () => {
  const days = sketch();
  assert.equal(text(days, "2027-01-04"), "We strength, Th easy, Fr strength, Sa long");
  assert.equal(text(days, "2027-01-18"), "Mo strength, Tu quality, We strength, Th easy, Fr strength, Sa long");
});

test("in the week of the timed 5K it takes the long run's place and there is no other fast run", () => {
  assert.equal(text(sketch(), "2027-01-11"), "Mo strength, Tu easy, We strength, Th easy, Fr strength, Sa timed_5k");
});

test("with an outline the sketch has its number of runs, and the hard runs on their days", () => {
  const free = ["monday", "tuesday", "thursday", "friday", "saturday"];
  const request = diaryRequest(TODAY, weeks, { trainingDays: ["monday", "wednesday"] }, { runningDays: free });
  const context = seasonContext(request);
  const second: HardRun = { effort: "fast", repeats: 6, meters: 100, seconds: 0 };
  const blocks = STEADY.map((top, index) => {
    const answer = blockAnswer(index + 1, top);
    return { ...answer, running: { ...answer.running, runsPerWeek: index === 0 ? 4 : 5, hardRuns: everyWeek(THREE_600, second) } };
  });
  const { outline } = writeSeason({ request, context, previous: null, reasons: [], answer: { ...seasonAnswer(), blocks } });
  const days = seasonSketch({ request, context, outline, ...usual });
  assert.equal(text(days, "2027-01-18"), "Mo easy+strength, Tu quality, We strength, Th quality, Fr easy, Sa long", "five runs, two of them hard");
  const hard = days.filter((day) => day.hardRun).map((day) => [day.date, day.hardRun!.effort, day.hardRun!.repeats]);
  assert.deepEqual(hard.slice(0, 2), [["2027-01-19", "threshold", 3], ["2027-01-21", "fast", 6]]);
  assert.ok(days.every((day) => (day.run === "quality") === (day.hardRun !== undefined)));
  assert.equal(text(days, "2027-01-11").includes("quality"), false, "the week of the timed 5K has no other hard run");

  const none = { ...outline, weeks: outline.weeks.map((week) => ({ ...week, hardRuns: [] })) };
  assert.equal(text(seasonSketch({ request, context, outline: none, ...usual }), "2027-01-18"), "Mo easy+strength, Tu easy, We strength, Th easy, Fr easy, Sa long");
  const older = { ...outline, weeks: outline.weeks.map(({ runs: _, hardRuns: __, ...rest }) => rest) };
  assert.deepEqual(seasonSketch({ request, context, outline: older, ...usual }), seasonSketch({ request, context, ...usual }), "an outline of before says nothing about them");
});

test("the hard runs of the outline keep their distance from the long run, and give way with the rest day", () => {
  const second: HardRun = { effort: "fast", repeats: 6, meters: 100, seconds: 0 };
  const days = (runningDays: string[], trainingDays: string[], runsPerWeek: number, plan: typeof usual) => {
    const request = diaryRequest(TODAY, weeks, { trainingDays }, { runningDays });
    const context = seasonContext(request);
    const blocks = STEADY.map((top, index) => {
      const answer = blockAnswer(index + 1, top);
      return { ...answer, running: { ...answer.running, runsPerWeek: Math.min(runsPerWeek, index + 4), hardRuns: everyWeek(THREE_600, second) } };
    });
    const { outline } = writeSeason({ request, context, previous: null, reasons: [], answer: { ...seasonAnswer(), blocks } });
    return text(seasonSketch({ request, context, outline, ...plan }), "2027-01-18");
  };
  const full = ["monday", "tuesday", "thursday", "saturday", "sunday"];
  assert.equal(days(full, ["wednesday", "friday"], 5, usual), "Mo easy, Tu quality, We strength, Th easy, Fr strength, Sa long", "a free day leaves four runs, so one of them is hard");
  assert.equal(days(["tuesday", "friday", "saturday"], ["monday", "wednesday"], 3, week([[2, "intervals"], [3, "long"], [6, "easy"]], [5])), "Mo strength, Tu quality, We strength, Fr easy, Sa long", "not on the day before the long run");
  assert.equal(days(["tuesday", "saturday"], ["monday", "wednesday"], 2, week([[3, "long"], [6, "easy"]], [5])), "Mo strength, Tu quality, We strength, Sa long", "two runs a week have room for it as well");
});

test("one unusual week does not change the sketch, a day that is used more does", () => {
  // Only one run is planned this week. The three usual days stay.
  assert.equal(text(sketch(undefined, week([[3, "long"]], [2])), "2027-01-18"), "Mo strength, Tu quality, We strength, Th easy, Fr strength, Sa long");
  // A fourth run joins the plan.
  const four = week([[1, "easy"], [3, "long"], [4, "easy"], [6, "intervals"]], [2, 5]);
  const request = diaryRequest(TODAY, weeks, {}, { runningDays: ["tuesday", "thursday", "saturday", "sunday"] });
  assert.equal(text(sketch(request, four), "2027-01-18"), "Mo strength, Tu quality, We strength, Th easy, Fr strength, Sa long");
  const without = diaryRequest(TODAY, weeks, { trainingDays: ["monday", "wednesday"] }, { runningDays: ["tuesday", "thursday", "saturday", "sunday"] });
  assert.equal(text(sketch(without, week([[1, "easy"], [3, "long"], [4, "easy"], [6, "intervals"]], [5])), "2027-01-18"), "Mo strength, Tu quality, We strength, Th easy, Sa long, Su easy");
});

test("without chosen running days the sketch reads the days that were run", () => {
  const request = diaryRequest(TODAY, weeks);
  delete (request.running as Partial<RunningRequest>).runningDays;
  assert.equal(text(sketch(request), "2027-01-18"), text(sketch(), "2027-01-18"));
});

test("only days that are free are used, also when the athlete changed them", () => {
  const request = diaryRequest(TODAY, weeks, { trainingDays: ["tuesday", "thursday"] }, { runningDays: ["monday", "wednesday", "friday"], longRunDay: "friday" });
  const days = sketch(request, week([[2, "long"], [5, "easy"]], [1, 6]));
  assert.equal(text(days, "2027-01-18"), "Mo quality, Tu strength, We easy, Th strength, Fr long");
});

test("around a race the days follow the race", () => {
  const base = seasonRequest().running!.raceGoal;
  const request = diaryRequest(TODAY, weeks, {}, { raceGoal: { ...base, name: "Spring 10K", raceDate: localTime("2027-01-23"), distanceKm: 10 } });
  const days = sketch(request);
  assert.equal(text(days, "2027-01-18"), "Mo strength, Tu easy, Th easy, Sa race");
  assert.ok(days.filter((day) => day.date > "2027-01-23").every((day) => !day.run || day.run === "easy"));
});

test("the last week before a race on a Monday holds no fast and no long run", () => {
  const base = seasonRequest().running!.raceGoal;
  const request = diaryRequest(TODAY, weeks, {}, { raceGoal: { ...base, name: "Winter 10K", raceDate: localTime("2027-02-01"), distanceKm: 10 } });
  assert.equal(text(sketch(request), "2027-01-25"), "Mo strength, Tu easy, We strength, Th easy, Sa easy");
});

test("someone without any history gets the days of the plan", () => {
  const planned: PlannedSession[] = [strengthSession(TODAY, undefined, "planned")];
  const request = seasonRequest({ plannedSessions: planned }, { recentRuns: [] });
  assert.equal(text(sketch(request), "2027-01-18"), "Mo strength, Tu quality, We strength, Th easy, Fr strength, Sa long");
});

test("without a running goal there is no sketch", () => {
  const request = { ...diaryRequest(TODAY, weeks), running: undefined };
  assert.deepEqual(seasonSketch({ request, context: seasonContext(request), strengthWeek: usual.strengthWeek }), []);
});
