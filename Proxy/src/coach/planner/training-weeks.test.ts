import assert from "node:assert/strict";
import test from "node:test";
import { addDays, dayOfInstant, dayOfMidnight, daysFrom, mondayOf, trainingWeekAt, trainingWeeksStart } from "./training-weeks";

const midnight = (day: string) => `${day}T00:00:00.000Z`;

test("training weeks count from the Monday nearest to the day the plan started", () => {
  const monday = (day: string) => dayOfMidnight(trainingWeeksStart({ planBlockStartedAt: midnight(day) })!);
  assert.deepEqual(["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"].map(monday), Array(4).fill("2026-12-21"), "Monday to Thursday: this week");
  assert.deepEqual(["2026-12-25", "2026-12-26", "2026-12-27"].map(monday), Array(3).fill("2026-12-28"), "Friday to Sunday: next week");
  assert.equal(trainingWeeksStart({}), null);
  assert.equal(trainingWeeksStart({ planBlockStartedAt: "soon" }), null);
});

test("the plan start is read in the athlete's own calendar, with or without a time zone", () => {
  // Thursday 24 December, midnight in Amsterdam.
  const planBlockStartedAt = "2026-12-23T23:00:00.000Z";
  assert.equal(new Date(trainingWeeksStart({ planBlockStartedAt, timeZone: "Europe/Amsterdam" })!).toISOString(), "2026-12-20T23:00:00.000Z");
  assert.equal(new Date(trainingWeeksStart({ planBlockStartedAt })!).toISOString(), "2026-12-20T23:00:00.000Z", "an old app sends no zone");
  // Monday 21 December in Auckland is still Sunday in UTC, also at noon.
  const auckland = { planBlockStartedAt: "2026-12-20T11:00:00.000Z", timeZone: "Pacific/Auckland" };
  assert.equal(trainingWeeksStart(auckland), Date.parse(auckland.planBlockStartedAt));
});

test("a day knows its training week, also across a clock change and before the first Monday", () => {
  const request = { planBlockStartedAt: "2026-12-23T23:00:00.000Z", timeZone: "Europe/Amsterdam" };
  assert.deepEqual(trainingWeekAt(request, "2026-12-23T23:00:00.000Z"), { week: 1, dayOfWeek: 3 });
  assert.deepEqual(trainingWeekAt(request, "2026-12-27T23:00:00.000Z"), { week: 2, dayOfWeek: 0 });
  assert.deepEqual(trainingWeekAt(request, "2027-03-28T22:00:00.000Z"), { week: 15, dayOfWeek: 0 }, "Monday 29 March, summer time");
  const saturday = { planBlockStartedAt: midnight("2026-12-26") };
  assert.deepEqual(trainingWeekAt(saturday, midnight("2026-12-26")), { week: 1, dayOfWeek: -2 }, "two days before its first Monday");
  assert.deepEqual(trainingWeekAt(saturday, midnight("2026-12-28")), { week: 1, dayOfWeek: 0 });
  assert.equal(trainingWeekAt({}, midnight("2026-12-26")), null);
});

test("calendar days add up across months, years and clock changes", () => {
  assert.equal(addDays("2026-12-28", 7), "2027-01-04");
  assert.equal(addDays("2027-03-22", 7), "2027-03-29");
  assert.equal(addDays("2027-03-01", -1), "2027-02-28");
  assert.equal(daysFrom("2026-12-28", "2027-06-21"), 175);
  assert.equal(daysFrom("2027-01-04", "2026-12-28"), -7);
  assert.deepEqual(["2026-12-28", "2026-12-30", "2027-01-03"].map(mondayOf), Array(3).fill("2026-12-28"));
});

test("a run late in the evening belongs to the athlete's day", () => {
  assert.equal(dayOfInstant("2026-12-30T23:30:00.000Z", "Europe/Amsterdam"), "2026-12-31");
  assert.equal(dayOfInstant("2026-12-30T22:30:00.000Z", "Europe/Amsterdam"), "2026-12-30");
  assert.equal(dayOfInstant("not a date", "Europe/Amsterdam"), null);
  assert.equal(dayOfMidnight("not a date"), null);
});
