import assert from "node:assert/strict";
import test from "node:test";
import { diaryRequest, localTime, seasonContext, seasonRequest, strengthSession } from "./season-outline.fixtures";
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
